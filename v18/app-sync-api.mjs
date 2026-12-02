// Development sync API. All writes are scoped to the authenticated owner.
const kinds=new Set(["record","site","word_page"]);
const validId=s=>typeof s==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(s);
const reply=(data,status=200)=>new Response(JSON.stringify(data),{status,headers:{"Content-Type":"application/json","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"}});
export async function appSync(req,db,user){
  if(!user)return reply({error:"unauthorized"},401);
  if(user.must_change_password)return reply({error:"password_change_required"},403);
  const url=new URL(req.url);
  const preview=url.pathname.startsWith("/preview-sync/");
  const route=preview?"/preview-sync":"/app-sync";
  // The colon is outside the legacy item-ID alphabet.
  const namespace="preview:";
  if(req.method==="GET"&&url.pathname===route+"/items"){
    const owner=url.searchParams.get("owner")||user.id;
    if(owner!==user.id&&user.role!=="admin")return reply({error:"forbidden"},403);
    const after=url.searchParams.get("after")||"";
    if(after.length>150)return reply({error:"bad_request"},400);
    const rows=await db.prepare("SELECT kind,item_id,payload,revision,deleted,updated_at FROM v18_app_items WHERE owner_id=? AND (substr(item_id,1,8)=?)=? AND (kind||':'||item_id)>? ORDER BY (kind||':'||item_id) LIMIT 101").bind(owner,namespace,preview?1:0,after).all();
    const items=rows.results.slice(0,100);
    return reply({items:items.map(x=>({...x,item_id:preview?x.item_id.slice(namespace.length):x.item_id,payload:JSON.parse(x.payload)})),next:rows.results.length>100?items.at(-1).kind+":"+items.at(-1).item_id:null});
  }
  if(req.method!=="POST"||url.pathname!==route+"/item")return reply({error:"not_found"},404);
  if(req.headers.get("Origin")!==url.origin)return reply({error:"forbidden"},403);
  if(!req.headers.get("Content-Type")?.startsWith("application/json"))return reply({error:"bad_request"},400);
  const reader=req.body?.getReader();if(!reader)return reply({error:"bad_request"},400);
  const chunks=[];let size=0;
  while(true){const {done,value}=await reader.read();if(done)break;size+=value.length;if(size>65536){await reader.cancel();return reply({error:"too_large"},413);}chunks.push(value);}
  const bytes=new Uint8Array(size);let pos=0;for(const c of chunks){bytes.set(c,pos);pos+=c.length;}
  let b;try{b=JSON.parse(new TextDecoder().decode(bytes));}catch{return reply({error:"bad_request"},400);}
  if(!b||typeof b!=="object"||!kinds.has(b.kind)||!validId(b.item_id)||!Number.isSafeInteger(b.revision)||b.revision<0||b.revision>=Number.MAX_SAFE_INTEGER||typeof b.deleted!=="boolean"||(!b.deleted&&(!b.payload||typeof b.payload!=="object"||Array.isArray(b.payload))))return reply({error:"bad_request"},400);
  if(b.owner_id!==undefined&&b.owner_id!==user.id)return reply({error:"forbidden"},403);
  if(preview){
    if(!validId(b.operation_id))return reply({error:"bad_request"},400);
    b.item_id=namespace+b.item_id;
    b.operation_id=namespace+b.operation_id;
  }
  const table="v18_app_items";
  const liveRow=b.kind==="word_page"&&!b.deleted?"":" AND deleted=0";
  const payload=JSON.stringify(b.deleted?{}:b.payload),now=Date.now();
  let result;
  if(b.operation_id!==undefined){
    if(!preview&&!validId(b.operation_id))return reply({error:"bad_request"},400);
    const hash=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify([b.kind,b.item_id,b.revision,b.deleted,payload]))))).map(x=>x.toString(16).padStart(2,"0")).join("");
    const prior=await db.prepare("SELECT request_hash,result_json FROM v18_app_operations WHERE owner_id=? AND operation_id=?").bind(user.id,b.operation_id).first();
    if(prior)return prior.request_hash===hash?reply(JSON.parse(prior.result_json)):reply({error:"operation_id_reused"},409);
    if(b.revision===0&&b.deleted)return reply({error:"bad_request"},400);
    const guard="NOT EXISTS(SELECT 1 FROM v18_app_operations WHERE owner_id=? AND operation_id=?)";
    const mutation=b.revision===0?db.prepare("INSERT INTO "+table+"(owner_id,kind,item_id,payload,revision,deleted,updated_at) SELECT ?,?,?,?,1,0,? WHERE "+guard+" ON CONFLICT(owner_id,kind,item_id) DO NOTHING").bind(user.id,b.kind,b.item_id,payload,now,user.id,b.operation_id):db.prepare("UPDATE "+table+" SET payload=?,revision=revision+1,deleted=?,updated_at=? WHERE owner_id=? AND kind=? AND item_id=? AND revision=?"+liveRow+" AND "+guard).bind(payload,b.deleted?1:0,now,user.id,b.kind,b.item_id,b.revision,user.id,b.operation_id);
    const saved=JSON.stringify({ok:true,revision:b.revision+1});
    await db.batch([mutation,db.prepare("INSERT INTO v18_app_operations(owner_id,operation_id,request_hash,result_json,created_at) SELECT ?,?,?,?,? WHERE changes()=1 ON CONFLICT(owner_id,operation_id) DO NOTHING").bind(user.id,b.operation_id,hash,saved,now)]);
    const op=await db.prepare("SELECT request_hash,result_json FROM v18_app_operations WHERE owner_id=? AND operation_id=?").bind(user.id,b.operation_id).first();
    if(!op)return reply({error:"conflict"},409);
    return op.request_hash===hash?reply(JSON.parse(op.result_json)):reply({error:"operation_id_reused"},409);
  }
  if(b.revision===0){
    if(b.deleted)return reply({error:"bad_request"},400);
    result=await db.prepare("INSERT INTO "+table+"(owner_id,kind,item_id,payload,revision,deleted,updated_at) VALUES(?,?,?,?,1,0,?) ON CONFLICT(owner_id,kind,item_id) DO NOTHING").bind(user.id,b.kind,b.item_id,payload,now).run();
  }else{
    result=await db.prepare("UPDATE "+table+" SET payload=?,revision=revision+1,deleted=?,updated_at=? WHERE owner_id=? AND kind=? AND item_id=? AND revision=?"+liveRow).bind(payload,b.deleted?1:0,now,user.id,b.kind,b.item_id,b.revision).run();
  }
  if(result.meta.changes!==1)return reply({error:"conflict"},409);
  return reply({ok:true,revision:b.revision+1});
}

// A completion refers to the exact set of live daily record revisions in the closing period.
const monthSnapshot=`(SELECT json_group_array(json_array(id,revision)) FROM (
 SELECT substr(item_id,9) AS id,revision FROM v18_app_items
 WHERE owner_id=u.id AND kind='record' AND deleted=0 AND substr(item_id,1,8)='preview:'
 AND json_extract(payload,'$.date') BETWEEN bounds.start_day AND bounds.end_day
 ORDER BY item_id
))`;
const monthBounds="WITH bounds AS (SELECT ? AS month, ? AS start_day, ? AS end_day)";
const monthRows=`SELECT u.id,u.display_name,c.completed_at,c.snapshot AS confirmed,${monthSnapshot} AS snapshot
 FROM bounds CROSS JOIN v18_users u
 LEFT JOIN v18_month_completions c ON c.owner_id=u.id AND c.month=bounds.month
 WHERE u.active=1`;
const monthState=row=>({
 id:row.id, name:row.display_name, completedAt:row.completed_at,
 state:row.confirmed===null?"waiting":row.confirmed===row.snapshot?"complete":"changed"
});
async function monthDigest(snapshot){
 const bytes=await crypto.subtle.digest("SHA-256",new TextEncoder().encode(snapshot));
 return Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,"0")).join("");
}

export async function monthCompletion(req,db,user,{json,body,now}){
 if(!user)return json({error:"unauthorized"},401);
 if(user.must_change_password)return json({error:"password_change_required"},403);
 const url=new URL(req.url),admin=url.pathname==="/admin/month-completion";
 if(admin?user.role!=="admin":user.role==="admin")return json({error:"forbidden"},403);
 if(req.method!=="GET"&&(admin||req.method!=="POST"))return json({error:"not_found"},404);
 const month=url.searchParams.get("month");
 if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month??"")||month<"2019-01")return json({error:"bad_request"},400);
 const [year,number]=month.split("-").map(Number);
 const previous=number===1?(year-1)+"-12":year+"-"+String(number-1).padStart(2,"0");
 const bounds=[month,previous+"-21",month+"-20"];
 if(admin){
  const {results}=await db.prepare(monthBounds+monthRows+" AND u.role<>'admin' ORDER BY u.login_id").bind(...bounds).all();
  return json({employees:results.map(monthState)});
 }
 const statement=db.prepare(monthBounds+monthRows+" AND u.id=?").bind(...bounds,user.id);
 const row=await statement.first();
 if(!row)return json({error:"forbidden"},403);
 if(req.method==="GET")return json(monthState(row));
 const input=await body(req);
 if(input?.action==="reopen"){
  if(!Number.isSafeInteger(input.completedAt))return json({error:"bad_request"},400);
  const result=await db.prepare("DELETE FROM v18_month_completions WHERE owner_id=? AND month=? AND completed_at=?")
   .bind(user.id,month,input.completedAt).run();
  return result.meta.changes===1?json({state:"waiting"}):json({error:"completion_changed"},409);
 }
 if(!/^[a-f0-9]{64}$/.test(input?.snapshot??""))return json({error:"bad_request"},400);
 if(input.snapshot!==await monthDigest(row.snapshot))return json({error:"snapshot_changed"},409);
 // Compare again in the write statement so a concurrent sync cannot confirm a different snapshot.
 const result=await db.prepare(monthBounds+`INSERT INTO v18_month_completions(owner_id,month,snapshot,completed_at)
 SELECT u.id,bounds.month,?,? FROM bounds CROSS JOIN v18_users u
 WHERE u.active=1 AND u.id=? AND ${monthSnapshot}=?
 ON CONFLICT(owner_id,month) DO UPDATE SET snapshot=excluded.snapshot,completed_at=excluded.completed_at`)
  .bind(...bounds,row.snapshot,now,user.id,row.snapshot).run();
 if(result.meta.changes!==1)return json({error:"snapshot_changed"},409);
 return json({state:"complete",completedAt:now});
}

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

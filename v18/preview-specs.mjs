// Shared development catalog. Authentication and Origin checks run in the Worker.
const schema = "nippo-shared-official-master-v1";
function validate(row) {
 const {no,name,person=""} = row??{};
 if (typeof no!=="string"||!/^[A-Z]{2}\d{8,12}$/.test(no)||
     typeof name!=="string"||!name||name!==name.trim()||name.length>300||
     typeof person!=="string"||person.length>80) throw Error("bad_request");
 return [no,name,person];
}

export async function previewSpecs(request,db,user,{json,body,now}) {
 if (!user) return json({error:"unauthorized"},401);
 if (user.must_change_password) return json({error:"password_change_required"},403);
 if (request.method==="GET") {
  const {results} = await db.prepare(
   "SELECT no,name,person,deleted,updated_at FROM v18_preview_specs ORDER BY no,name"
  ).all();
  const items=[],deleted=[];
  let updatedAt=0;
  for (const row of results) {
   (row.deleted?deleted:items).push({no:row.no,name:row.name,person:row.person});
   updatedAt=Math.max(updatedAt,row.updated_at);
  }
  const retired = await db.prepare("SELECT name FROM v18_retired_contacts ORDER BY name").all();
  return json({schema,items,deleted,retiredContacts:retired.results.map(row=>row.name),updatedAt:updatedAt?new Date(updatedAt).toISOString():null});
 }
 if (user.role!=="admin") return json({error:"forbidden"},403);
 if (request.method==="PATCH") {
  const {name} = (await body(request))??{};
  if(typeof name!=="string"||!name||name!==name.trim()||name.length>80)throw Error("bad_request");
  await db.prepare("INSERT INTO v18_retired_contacts(name) VALUES(?) ON CONFLICT(name) DO NOTHING").bind(name.normalize("NFKC")).run();
  return json({ok:true});
 }
 if (request.method==="POST") {
  const {items} = await body(request,65536);
  if (!Array.isArray(items)||items.length<1||items.length>50) throw Error("bad_request");
  const rows = items.map(validate);
  if (new Set(rows.map(([no,name])=>JSON.stringify([no,name]))).size!==rows.length) throw Error("bad_request");
  const results = await db.batch(rows.map(row=>db.prepare(
   "INSERT INTO v18_preview_specs(no,name,person,deleted,updated_at) VALUES(?,?,?,0,?) ON CONFLICT(no,name) DO NOTHING"
  ).bind(...row,now)));
  const added=results.reduce((sum,result)=>sum+result.meta.changes,0);
  return json({ok:true,added,skipped:rows.length-added});
 }
 if (request.method==="DELETE") {
  const payload=await body(request,65536);
  if (Array.isArray(payload?.items)) {
   if (!payload.items.length||payload.items.length>50) throw Error("bad_request");
   const keys=payload.items.map(row=>validate(row).slice(0,2));
   const result=await db.prepare(
    "UPDATE v18_preview_specs SET deleted=1,updated_at=? WHERE deleted=0 AND (no,name) IN "+
    "(SELECT json_extract(value,'$[0]'),json_extract(value,'$[1]') FROM json_each(?))"
   ).bind(now,JSON.stringify(keys)).run();
   return json({ok:true,deletedCount:result.meta.changes});
  }
  const [no,name] = validate(payload);
  const result = await db.prepare(
   "UPDATE v18_preview_specs SET deleted=1,updated_at=? WHERE no=? AND name=? AND deleted=0"
  ).bind(now,no,name).run();
  return json({ok:true,deleted:result.meta.changes===1});
 }
 return json({error:"method_not_allowed"},405);
}

export async function personalContacts(request,db,user,{json,body}) {
 if(!user)return json({error:"unauthorized"},401);
 if(user.must_change_password)return json({error:"password_change_required"},403);
 if(request.method==="PATCH"){
  const {owner,name,hidden}=(await body(request))??{};
  if(owner!==user.id)return json({error:"forbidden"},403);
  if(typeof name!=="string"||!name||name!==name.normalize("NFKC").trim()||
     name.length>80||typeof hidden!=="boolean")throw Error("bad_request");
  if(hidden){
   await db.prepare("INSERT INTO v18_hidden_contacts(owner_id,name) VALUES(?,?) ON CONFLICT(owner_id,name) DO NOTHING").bind(user.id,name).run();
  }else{
   await db.prepare("DELETE FROM v18_hidden_contacts WHERE owner_id=? AND name=?").bind(user.id,name).run();
  }
 }else if(request.method!=="GET")return json({error:"method_not_allowed"},405);
 const {results}=await db.prepare("SELECT name FROM v18_hidden_contacts WHERE owner_id=? ORDER BY name").bind(user.id).all();
 return json({owner:user.id,hidden:results.map(row=>row.name)});
}

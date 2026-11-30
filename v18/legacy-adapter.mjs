// Pure legacy snapshot adapter. No storage or network side effects.
const idOK=id=>typeof id==="string"&&/^[A-Za-z0-9_-]{1,128}$/.test(id);
const canonical=v=>Array.isArray(v)?v.map(canonical):v&&typeof v==="object"?Object.fromEntries(Object.keys(v).sort().map(k=>[k,canonical(v[k])])):v;
const encode=v=>JSON.stringify(canonical(v));
export function snapshotItems(data){
 if(!data||!Array.isArray(data.sites)||!Array.isArray(data.records))throw Error("Invalid snapshot");
 const items=new Map(),sites=new Set();
 for(const [kind,rows] of [["site",data.sites],["record",data.records]]){
  for(const row of rows){
   if(!row||!idOK(row.id))throw Error("Invalid "+kind+" ID");
   const key=kind+":"+row.id;
   if(items.has(key))throw Error("Duplicate "+kind+" ID");
   if(kind==="site")sites.add(row.id);
   else if(!sites.has(row.siteId))throw Error("Missing record site");
   items.set(key,{kind,item_id:row.id,payload:JSON.parse(JSON.stringify(row))});
  }
 }
 return items;
}
export function diffSnapshots(before,after){
 const old=snapshotItems(before),next=snapshotItems(after),changes=[];
 for(const [key,item] of next){const prior=old.get(key);if(!prior||encode(prior.payload)!==encode(item.payload))changes.push({...item,deleted:false});}
 for(const [key,item] of old)if(!next.has(key))changes.push({kind:item.kind,item_id:item.item_id,deleted:true});
 return changes;
}

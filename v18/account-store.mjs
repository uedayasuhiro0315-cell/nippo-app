// Development-only account-scoped storage. Never reads or changes legacy keys.
import {snapshotItems,diffSnapshots} from "./legacy-adapter.mjs";
const clone=x=>JSON.parse(JSON.stringify(x));
export function accountStore(storage,owner){
 if(typeof owner!=="string"||!/^[A-Za-z0-9_-]{1,128}$/.test(owner))throw Error("Invalid owner");
 const key="nippo.v18.dev.account:"+owner;
 function read(){
  const raw=storage.getItem(key);
  if(raw===null)return {owner,version:1,data:{sites:[],records:[]},base:[],pending:[]};
  const s=JSON.parse(raw);
  if(s.owner!==owner||s.version!==1||!Array.isArray(s.base)||!Array.isArray(s.pending))throw Error("Invalid account state");
  snapshotItems(s.data);return s;
 }
 function write(s){if(s.owner!==owner)throw Error("Owner mismatch");storage.setItem(key,JSON.stringify(s));}
 function save(data){
  const s=read(),changes=diffSnapshots(s.data,data);
  if(!changes.length)return clone(s);
  for(const change of changes){
   const same=x=>x.kind===change.kind&&x.item_id===change.item_id;
   const queued=s.pending.filter(same);const last=queued.at(-1);
   const prior=s.base.find(same);
   if(prior?.deleted)throw Error("Deleted ID cannot be reused");
   if(last&&!last.sent){
    if(change.deleted&&last.revision===0){s.pending=s.pending.filter(x=>x.operation_id!==last.operation_id);continue;}
    Object.assign(last,change,{operation_id:crypto.randomUUID()});if(change.deleted)delete last.payload;
   }else{s.pending.push({...change,owner_id:owner,revision:last?last.revision+1:prior?.revision??0,operation_id:crypto.randomUUID()});}
  }
  s.data=clone(data);write(s);return clone(s);
 }
 function next(){const s=read();const op=s.pending[0];if(!op)return null;if(!op.sent){op.sent=true;write(s);}const {sent,...request}=op;return clone(request);}
 function acknowledge(id,result){const s=read(),op=s.pending[0];if(!op||!op.sent||op.operation_id!==id||result?.ok!==true||result.revision!==op.revision+1)throw Error("Invalid acknowledgement");s.base=s.base.filter(x=>x.kind!==op.kind||x.item_id!==op.item_id);s.base.push({kind:op.kind,item_id:op.item_id,revision:result.revision,deleted:op.deleted,payload:op.deleted?{}:op.payload});s.pending.shift();write(s);}
 // Merge a complete paginated remote listing; never infer deletion from absence.
 function receive(items){
  if(!Array.isArray(items))throw Error("Invalid remote listing");
  const s=read(),local=snapshotItems(s.data),seen=new Set(),conflicts=[];
  for(const raw of items){
   const {kind,item_id,revision,payload}=raw;
   if(!["site","record"].includes(kind)||typeof item_id!=="string"||!/^[A-Za-z0-9_-]{1,128}$/.test(item_id)||!Number.isSafeInteger(revision)||revision<1||![0,1,true,false].includes(raw.deleted))throw Error("Invalid remote item");
   const deleted=Boolean(raw.deleted),key=kind+":"+item_id;
   if(seen.has(key))throw Error("Duplicate remote item");seen.add(key);
   if(!deleted&&(!payload||payload.id!==item_id))throw Error("Invalid remote payload");
   const same=x=>x.kind===kind&&x.item_id===item_id;
   const prior=s.base.find(same),pending=s.pending.filter(same);
   if(prior&&revision<=prior.revision)continue;
   if(pending.length){conflicts.push({kind,item_id,remote:clone(raw),local:clone(local.get(key)?.payload??null)});continue;}
   s.base=s.base.filter(x=>!same(x));s.base.push({kind,item_id,revision,deleted,payload:deleted?{}:clone(payload)});
   if(deleted)local.delete(key);else local.set(key,{kind,item_id,payload:clone(payload)});
  }
  const data={...s.data,sites:[],records:[]};
  for(const item of local.values())data[item.kind==="site"?"sites":"records"].push(item.payload);
  snapshotItems(data);s.data=data;write(s);return {conflicts,data:clone(data)};
 }
 return {read,save,next,acknowledge,receive};
}

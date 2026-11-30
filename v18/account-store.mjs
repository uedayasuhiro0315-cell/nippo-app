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
 return {read,save,next,acknowledge};
}

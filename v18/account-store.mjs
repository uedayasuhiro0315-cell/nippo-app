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
   if(s.pending.some(same))throw Error("Pending item must be synchronized before another edit");
   const prior=s.base.find(same);
   if(prior?.deleted)throw Error("Deleted ID cannot be reused");
   s.pending.push({...change,owner_id:owner,revision:prior?.revision??0,operation_id:crypto.randomUUID()});
  }
  s.data=clone(data);write(s);return clone(s);
 }
 return {read,save};
}

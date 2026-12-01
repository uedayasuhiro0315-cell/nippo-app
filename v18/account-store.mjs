// Development-only account-scoped storage. Never reads or changes legacy keys.
import {snapshotItems,diffSnapshots} from "./legacy-adapter.mjs";
import {pageItems,diffPages} from "./word-pages.mjs";
const allItems=data=>{const m=snapshotItems(data);for(const [id,item] of pageItems(data.wordPages??{}))m.set("word_page:"+id,item);return m;};
const validPayload=(kind,id,payload)=>kind==="word_page"?pageItems({[payload?.key]:payload}).has(id):payload?.id===id;
const clone=x=>JSON.parse(JSON.stringify(x));
export function accountStore(storage,owner){
 if(typeof owner!=="string"||!/^[A-Za-z0-9_-]{1,128}$/.test(owner))throw Error("Invalid owner");
 const key="nippo.v18.dev.account:"+owner;
 function read(){
  const raw=storage.getItem(key);
  if(raw===null)return {owner,version:1,data:{sites:[],records:[]},base:[],pending:[]};
  const s=JSON.parse(raw);
  if(s.owner!==owner||s.version!==1||!Array.isArray(s.base)||!Array.isArray(s.pending))throw Error("Invalid account state");
  allItems(s.data);return s;
 }
 function write(s){if(s.owner!==owner)throw Error("Owner mismatch");storage.setItem(key,JSON.stringify(s));}
 function save(data){
  const s=read(),changes=[...diffSnapshots(s.data,data),...diffPages(s.data.wordPages??{},data.wordPages??{})];
  if(!changes.length)return clone(s);
  for(const change of changes){
   const same=x=>x.kind===change.kind&&x.item_id===change.item_id;
   const queued=s.pending.filter(same);const last=queued.at(-1);
   const prior=s.base.find(same);
   if(change.kind!=="word_page"&&!change.deleted&&(prior?.deleted||queued.some(op=>op.sent&&op.deleted)))throw Error("Deleted ID cannot be reused");
   if(last&&!last.sent){
    if(change.deleted&&last.revision===0){s.pending=s.pending.filter(x=>x.operation_id!==last.operation_id);continue;}
    Object.assign(last,change,{operation_id:crypto.randomUUID()});if(change.deleted)delete last.payload;
   }else{s.pending.push({...change,owner_id:owner,revision:last?last.revision+1:prior?.revision??0,operation_id:crypto.randomUUID()});}
  }
  s.data=clone(data);write(s);return clone(s);
 }
 function next(){const s=read();const op=s.pending.find((x,i)=>!x.held&&!s.pending.slice(0,i).some(y=>y.kind===x.kind&&y.item_id===x.item_id));if(!op)return null;if(!op.sent){op.sent=true;write(s);}const {sent,held,...request}=op;return clone(request);}
 function acknowledge(id,result){const s=read(),op=s.pending.find(x=>x.operation_id===id);if(!op||!op.sent||op.operation_id!==id||result?.ok!==true||result.revision!==op.revision+1)throw Error("Invalid acknowledgement");s.base=s.base.filter(x=>x.kind!==op.kind||x.item_id!==op.item_id);s.base.push({kind:op.kind,item_id:op.item_id,revision:result.revision,deleted:op.deleted,payload:op.deleted?{}:op.payload});s.pending=s.pending.filter(x=>x.operation_id!==id);write(s);}
 // Merge a complete paginated remote listing; never infer deletion from absence.
 function receive(items){
  if(!Array.isArray(items))throw Error("Invalid remote listing");
  const s=read(),local=allItems(s.data),seen=new Set(),conflicts=[];
  for(const raw of items){
   const {kind,item_id,revision,payload}=raw;
   if(!["site","record","word_page"].includes(kind)||typeof item_id!=="string"||!/^[A-Za-z0-9_-]{1,128}$/.test(item_id)||!Number.isSafeInteger(revision)||revision<1||![0,1,true,false].includes(raw.deleted))throw Error("Invalid remote item");
   const deleted=Boolean(raw.deleted),key=kind+":"+item_id;
   if(seen.has(key))throw Error("Duplicate remote item");seen.add(key);
   if(!deleted&&(!payload||!validPayload(kind,item_id,payload)))throw Error("Invalid remote payload");
   const same=x=>x.kind===kind&&x.item_id===item_id;
   const prior=s.base.find(same),pending=s.pending.filter(same);
   if(prior&&revision<=prior.revision)continue;
   if(pending.length){conflicts.push({kind,item_id,remote:clone(raw),local:clone(local.get(key)?.payload??null)});continue;}
   s.base=s.base.filter(x=>!same(x));s.base.push({kind,item_id,revision,deleted,payload:deleted?{}:clone(payload)});
   if(deleted)local.delete(key);else local.set(key,{kind,item_id,payload:clone(payload)});
  }
  const data={...s.data,sites:[],records:[],wordPages:{}};
  for(const item of local.values()){if(item.kind==="word_page"){const {key,date,ids}=item.payload;data.wordPages[key]={date,ids};}else data[item.kind==="site"?"sites":"records"].push(item.payload);}
  allItems(data);s.data=data;write(s);return {conflicts,data:clone(data)};
 }
 // Only resolve a confirmed server rejection, never an ambiguous network failure.
 function resolveRejected(operationId,remote,choice){
  const s=read(),op=s.pending.find(x=>x.operation_id===operationId);
  if(!op||!op.sent||!remote||remote.kind!==op.kind||remote.item_id!==op.item_id||!Number.isSafeInteger(remote.revision)||remote.revision<op.revision||![0,1,true,false].includes(remote.deleted)||(remote.revision===op.revision&&!(remote.deleted&&!op.deleted)))throw Error("Invalid conflict");
  const same=x=>x.kind===op.kind&&x.item_id===op.item_id;
  const deleted=Boolean(remote.deleted);
  if(!deleted&&!validPayload(op.kind,op.item_id,remote.payload))throw Error("Invalid remote payload");
  if(choice==="hold"){op.held=true;write(s);return;}
  if(!["remote","local"].includes(choice))throw Error("Invalid choice");
  const pages=op.kind==="word_page";const rows=pages?null:s.data[op.kind==="site"?"sites":"records"],local=pages?allItems(s.data).get("word_page:"+op.item_id)?.payload:rows.find(x=>x.id===op.item_id);
  if(choice==="local"&&deleted&&local&&!pages)throw Error("Deleted remote item requires a new ID");
  s.pending=s.pending.filter(x=>!same(x));
  s.base=s.base.filter(x=>!same(x));s.base.push({kind:op.kind,item_id:op.item_id,revision:remote.revision,deleted,payload:deleted?{}:clone(remote.payload)});
  if(choice==="remote"&&pages){s.data.wordPages??={};if(local)delete s.data.wordPages[local.key];if(!deleted){const {key,date,ids}=remote.payload;s.data.wordPages[key]={date,ids};}}
  else if(choice==="remote"){const i=rows.findIndex(x=>x.id===op.item_id);if(i>=0)rows.splice(i,1);if(!deleted)rows.push(clone(remote.payload));}
  else if(!deleted||(pages&&local)){s.pending.push({kind:op.kind,item_id:op.item_id,owner_id:owner,revision:remote.revision,operation_id:crypto.randomUUID(),deleted:!local,...(local?{payload:clone(local)}:{})});}
  allItems(s.data);write(s);
 }
 return {read,save,next,acknowledge,receive,resolveRejected};
}

import assert from "node:assert/strict";
import {webcrypto} from "node:crypto";
import {accountStore} from "./account-store.mjs";
if(!globalThis.crypto)globalThis.crypto=webcrypto;
const m=new Map([["nippo.v2.data","legacy"]]);
const storage={getItem:k=>m.get(k)??null,setItem:(k,v)=>m.set(k,v)};
const a=accountStore(storage,"a"),b=accountStore(storage,"b");
const data={sites:[{id:"s1",name:"A"}],records:[{id:"r1",siteId:"s1",work:"A"}]};
assert.equal(a.save(data).pending.length,2);
assert.equal(b.read().pending.length,0);
assert.equal(accountStore(storage,"a").read().data.records.length,1);
assert.equal(a.save(data).pending.length,2);
assert.equal(a.save({...data,records:[{...data.records[0],work:"B"}]}).pending.length,2);
assert.equal(m.get("nippo.v2.data"),"legacy");
const old=m.get("nippo.v18.dev.account:a");
const failing=accountStore({...storage,setItem(){throw Error("quota")}},"a");
assert.throws(()=>failing.save({...data,sites:[...data.sites,{id:"s2",name:"B"}]}));
assert.equal(m.get("nippo.v18.dev.account:a"),old);
console.log("Account store tests passed");

const op=a.next();assert.equal(op.kind,"site");
assert.deepEqual(a.next(),op);
a.save({sites:[{...data.sites[0],name:"C"}],records:[{...data.records[0],work:"B"}]});
assert.deepEqual(a.next(),op);
assert.throws(()=>a.acknowledge(op.operation_id,{ok:true,revision:99}));
a.acknowledge(op.operation_id,{ok:true,revision:1});
assert.equal(a.read().pending.length,2);
const recordOp=a.next();assert.equal(recordOp.payload.work,"B");
a.acknowledge(recordOp.operation_id,{ok:true,revision:1});
const siteOp=a.next();assert.equal(siteOp.revision,1);assert.equal(siteOp.payload.name,"C");
a.acknowledge(siteOp.operation_id,{ok:true,revision:2});
assert.equal(a.read().pending.length,0);

const {pushPending}=await import("./push-sync.mjs");
a.save({sites:[{id:"s1",name:"D"}],records:[{...data.records[0],work:"B"}]});
let sent;
await assert.rejects(pushPending(a,async op=>{sent=op;throw Error("lost response");}));
assert.equal(a.read().pending.length,1);
assert.equal(await pushPending(a,async op=>{assert.deepEqual(op,sent);return {ok:true,revision:3};}),1);
assert.equal(a.read().pending.length,0);

const remoteSite={kind:"site",item_id:"s1",revision:4,deleted:0,payload:{id:"s1",name:"Remote"}};
assert.equal(a.receive([remoteSite]).data.sites[0].name,"Remote");
a.save({sites:[{id:"s1",name:"Local"}],records:[{...data.records[0],work:"B"}]});
const conflict=a.receive([{...remoteSite,revision:5,payload:{id:"s1",name:"Other PC"}}]);
assert.equal(conflict.conflicts.length,1);
assert.equal(conflict.data.sites[0].name,"Local");
assert.equal(a.read().pending.length,1);
assert.equal(a.receive([]).data.records.length,1);
const remoteRecord={kind:"record",item_id:"r1",revision:2,deleted:1,payload:{}};
assert.equal(a.receive([remoteRecord]).data.records.length,0);
assert.equal(a.receive([{...remoteRecord,revision:1,deleted:0,payload:data.records[0]}]).data.records.length,0);
assert.throws(()=>a.receive([remoteSite,remoteSite]));
assert.equal(b.read().data.sites.length,0);
console.log("Remote merge tests passed");

const rejected=a.next();
const remoteConflict={...remoteSite,revision:5,payload:{id:"s1",name:"Other PC"}};
a.resolveRejected(rejected.operation_id,remoteConflict,"hold");
assert.equal(a.next(),null);
a.save({sites:[{id:"s1",name:"Local"},{id:"s2",name:"Independent"}],records:[]});
const independent=a.next();assert.equal(independent.item_id,"s2");
a.acknowledge(independent.operation_id,{ok:true,revision:1});
a.resolveRejected(rejected.operation_id,remoteConflict,"local");
const retry=a.next();assert.equal(retry.revision,5);assert.notEqual(retry.operation_id,rejected.operation_id);
a.resolveRejected(retry.operation_id,{...remoteConflict,revision:6},"remote");
assert.equal(a.read().data.sites.find(x=>x.id==="s1").name,"Other PC");
assert.equal(a.next(),null);

const pageData={...a.read().data,wordPages:{"s1::1":{date:"2026-11-30",ids:["r1"]}}};
a.save(pageData);const pageOp=a.next();assert.equal(pageOp.kind,"word_page");
a.acknowledge(pageOp.operation_id,{ok:true,revision:1});
a.receive([{kind:"word_page",item_id:"s1_1",revision:2,deleted:0,payload:{key:"s1::1",date:"2026-12-01",ids:["r1"]}}]);
assert.equal(a.read().data.wordPages["s1::1"].date,"2026-12-01");

const deletedStore=accountStore(storage,"deleted");
deletedStore.save(data);
for(let op=deletedStore.next();op;op=deletedStore.next()){
 deletedStore.acknowledge(op.operation_id,{ok:true,revision:1});
}
const withoutRecord={sites:data.sites,records:[]};
deletedStore.save(withoutRecord);
deletedStore.save(data); // An unsent deletion can still be undone.
assert.deepEqual(deletedStore.read().data,data);
deletedStore.save(withoutRecord);
const deletion=deletedStore.next();
assert.equal(deletion.deleted,true);
const beforeRestore=deletedStore.read();
assert.throws(()=>deletedStore.save(data),/Deleted ID cannot be reused/);
assert.deepEqual(deletedStore.read(),beforeRestore);
assert.deepEqual(deletedStore.next(),deletion);

// Recover a stale queued restoration created by an earlier app build.
const stale={...beforeRestore,pending:[{kind:"record",item_id:"r1",owner_id:"deleted",
 revision:2,operation_id:"stale",sent:true,deleted:false,payload:data.records[0]}],data};
storage.setItem("nippo.v18.dev.account:deleted",JSON.stringify(stale));
const tombstone={kind:"record",item_id:"r1",revision:2,deleted:true,payload:{}};
deletedStore.resolveRejected("stale",tombstone,"hold");
assert.equal(deletedStore.read().pending[0].held,true);
assert.deepEqual(deletedStore.read().data,data);
deletedStore.resolveRejected("stale",tombstone,"remote");
assert.deepEqual(deletedStore.read().data.records,[]);
assert.equal(deletedStore.next(),null);
console.log("Confirmed deletion protects pending work and permits safe conflict hold");

const wordStore=accountStore(storage,"word-restore");
function ackWord(op){wordStore.acknowledge(op.operation_id,{ok:true,revision:op.revision+1});}
wordStore.save(pageData);
for(let op;(op=wordStore.next());)ackWord(op);
wordStore.save({...pageData,wordPages:{}});
const removePage=wordStore.next();
assert.equal(removePage.deleted,true);
wordStore.save(pageData);
ackWord(removePage);
const restorePage=wordStore.next();
assert.equal(restorePage.revision,2);
assert.equal(restorePage.deleted,false);
const newerDeletion={kind:"word_page",item_id:restorePage.item_id,revision:3,deleted:true,payload:{}};
wordStore.resolveRejected(restorePage.operation_id,newerDeletion,"hold");
wordStore.resolveRejected(restorePage.operation_id,newerDeletion,"local");
const retriedPage=wordStore.next();
assert.equal(retriedPage.revision,3);
assert.equal(retriedPage.deleted,false);
ackWord(retriedPage);
assert.deepEqual(wordStore.read().data.wordPages,pageData.wordPages);
assert.equal(wordStore.next(),null);

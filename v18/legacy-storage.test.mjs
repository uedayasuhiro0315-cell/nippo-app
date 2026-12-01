import assert from "node:assert/strict";
import {legacyStorage} from "./legacy-storage.mjs";
import {accountStore} from "./account-store.mjs";
const map=new Map();
const storage={getItem:k=>map.get(k)??null,setItem:(k,v)=>map.set(k,String(v)),removeItem:k=>map.delete(k)};
const main="nippo.v2.data",pages="nippo.v13.wordPageHeaders",emp="nippo.v15.myEmployee";
storage.setItem(main,"legacy untouched");
const a=legacyStorage({storage,owner:"a",employee:"植田"}),b=legacyStorage({storage,owner:"b",employee:"岡田"});
const data={sites:[{id:"s1",name:"test"}],records:[{id:"r1",siteId:"s1",work:"test"}]};
a.setItem(main,JSON.stringify(data));
a.setItem(pages,JSON.stringify({"s1::1":{date:"2026-11-30",ids:["r1"]}}));
data.records[0].work="updated";a.setItem(main,JSON.stringify(data));
assert.deepEqual(JSON.parse(a.getItem(main)),data);
assert.equal(JSON.parse(a.getItem(pages))["s1::1"].date,"2026-11-30");
assert.deepEqual(JSON.parse(b.getItem(main)),{sites:[],records:[]});
assert.equal(storage.getItem(main),"legacy untouched");
assert.equal(a.getItem(emp),"植田");
assert.throws(()=>a.setItem(emp,"岡田"));
assert.throws(()=>a.removeItem(main));
a.setItem("history","a");assert.equal(b.getItem("history"),null);
assert.ok(accountStore(storage,"a").read().pending.length>0);
const committed=accountStore(storage,"a").read();
assert.equal(a.pendingCount(),committed.pending.length);
assert.throws(()=>a.saveSnapshot({sites:[],records:data.records},{}));
assert.deepEqual(accountStore(storage,"a").read(),committed);
const nextPages={"s1::1":{date:"2026-12-01",ids:["r1"]}};
a.saveSnapshot(data,nextPages);
assert.deepEqual(JSON.parse(a.getItem(pages)),nextPages);
console.log("Legacy storage tests passed");

const {normalizeBackup,planMigration}=await import("./legacy-migration.mjs");
const {synchronize}=await import("./cloud-transport.mjs");
const {offlineKey,readOfflineAccess,rememberOfflineAccess,forgetOfflineAccess}=await import("./offline-access.mjs");

const report={id:"r12",siteId:"archive",site:"試験物件",date:"2026-12-20",
 start:1200,end:1800,breakMin:null,workers:["植田"],work:"試験記録"};
const fixture={version:7,employeeProfile:"植田",
 sites:[{id:"archive",name:report.site,status:"archived",memo:"試験メモ",specNo:"ZZ12345678"}],
 records:[report],wordPageHeaders:{"archive::1":{date:"令和 8年 12月21日",ids:[report.id]}}};
const normalize=(backup,employee)=>normalizeBackup(backup,employee,(data,meta)=>({data,meta}));
await assert.rejects(normalize(fixture,"岡田"),/一致/);
const incoming=await normalize(fixture,"植田");
const device=()=>{
 const memory=new Map();
 return {getItem:key=>memory.get(key)??null,setItem:(key,value)=>memory.set(key,value),
  removeItem:key=>memory.delete(key)};
};
const firstDevice=device(), secondDevice=device();
firstDevice.setItem(main,"旧版データ");
const phone=legacyStorage({storage:firstDevice,owner:"employee",employee:"植田"});
const empty={...JSON.parse(phone.getItem(main)),wordPages:JSON.parse(phone.getItem(pages))};
const migration=planMigration(empty,incoming);
assert.deepEqual(Object.values(migration.added).map(rows=>rows.length),[1,1,1]);
phone.saveSnapshot(migration.data,migration.data.wordPages);

const remote=new Map(), acknowledgements=new Map();
const transport={
 async verify(owner){assert.equal(owner,"employee");},
 async send(operation){
  if(acknowledgements.has(operation.operation_id))return acknowledgements.get(operation.operation_id);
  const key=operation.kind+":"+operation.item_id;
  const revision=(remote.get(key)?.revision??0)+1;
  assert.equal(operation.revision,revision-1);
  remote.set(key,{...operation,revision});
  const response={ok:true,revision};
  acknowledgements.set(operation.operation_id,response);
  return response;
 },
 async list(){return [...remote.values()];}
};
const phoneStore=accountStore(firstDevice,"employee");
await assert.rejects(synchronize(phoneStore,{...transport,async send(operation){
 await transport.send(operation);
 throw Error("通信断");
}},{receive:false}),/通信断/);
assert.equal(phone.pendingCount(),3);
await synchronize(phoneStore,transport,{receive:false});
assert.equal(phone.pendingCount(),0);
assert.equal(remote.size,3);
assert.equal(acknowledgements.size,3);
const tabletStore=accountStore(secondDevice,"employee");
await synchronize(tabletStore,transport);
assert.deepEqual(tabletStore.read().data,incoming);
assert.deepEqual(Object.values(planMigration(tabletStore.read().data,incoming).added).map(rows=>rows.length),[0,0,0]);
assert.equal(planMigration(tabletStore.read().data,{...incoming,records:[{...report,end:1799}]}).conflicts.length,1);
assert.equal(firstDevice.getItem(main),"旧版データ");
assert.deepEqual(accountStore(secondDevice,"different-employee").read().data.records,[]);

const leaseUser={id:"employee",display_name:"植田",role:"employee",login_id:"fixture"};
rememberOfflineAccess(secondDevice,leaseUser,1000);
assert.deepEqual(readOfflineAccess(secondDevice,1001),leaseUser);
assert.equal(readOfflineAccess(secondDevice,999),null);
assert.equal(readOfflineAccess(secondDevice,1000+24*60*60*1000),null);
forgetOfflineAccess(secondDevice);
assert.equal(secondDevice.getItem(offlineKey),null);
assert.deepEqual(tabletStore.read().data,incoming);
console.log("Combined migration, report and Word metadata sync, replay, isolation and offline-session regression passed");

const {appSync}=await import("./app-sync-api.mjs");
const {previewSpecs}=await import("./preview-specs.mjs");
const {cloudTransport}=await import("./cloud-transport.mjs");
const employee={id:"employee",role:"employee"};
const admin={id:"admin",role:"admin"};
const origin="https://preview.test";
const forbiddenDB={prepare(){assert.fail("Denied request reached storage");}};
const expectStatus=async(promise,status)=>{assert.equal((await promise).status,status);};
const foreignRead=new Request(origin+"/preview-sync/items?owner=another");
await expectStatus(appSync(foreignRead,forbiddenDB,null),401);
await expectStatus(appSync(foreignRead,forbiddenDB,employee),403);
await expectStatus(appSync(foreignRead,forbiddenDB,{...admin,must_change_password:1}),403);
for(const deleted of [false,true]){
 const foreignWrite=new Request(origin+"/preview-sync/item",{
  method:"POST",headers:{Origin:origin,"Content-Type":"application/json"},
  body:JSON.stringify({owner_id:"another",kind:"record",item_id:"r12",
   operation_id:"op12",revision:1,deleted,...(deleted?{}:{payload:report})})
 });
 await expectStatus(appSync(foreignWrite,forbiddenDB,admin),403);
}
for(const method of ["POST","DELETE"]){
 await expectStatus(previewSpecs(new Request(origin+"/preview-specifications",{method}),
  forbiddenDB,employee,{json:(data,status)=>Response.json(data,{status})}),403);
}
const adminListDB={prepare(query){
 assert.match(query,/owner_id=\?/);
 return {bind(owner,namespace,preview,cursor){
  assert.deepEqual([owner,namespace,preview,cursor],["another","preview:",1,""]);
  return {async all(){return {results:[{kind:"record",item_id:"preview:r12",
   revision:1,deleted:0,payload:JSON.stringify(report)}]};}};
 }};
}};
const adminList=await appSync(foreignRead,adminListDB,admin);
assert.equal(adminList.status,200);
const listed=await adminList.json();
assert.equal(listed.items[0].item_id,"r12");
assert.deepEqual(listed.items[0].payload,report);

phone.setItem(main,JSON.stringify({sites:incoming.sites,records:[{...report,work:"端末の編集"}]}));
const unchanged=phoneStore.read();
const wrongSession=cloudTransport(async path=>{
 assert.equal(path,"/auth/me");
 return Response.json({user:{id:"another"}});
},{prefix:"/preview-sync"});
await assert.rejects(synchronize(phoneStore,wrongSession),/Account mismatch/);
assert.deepEqual(phoneStore.read(),unchanged);

const cloudRecord={kind:"record",item_id:report.id,revision:2,deleted:false,
 payload:{...report,work:"別端末の編集"}};
const conflictTransport={...transport,
 async send(){throw Object.assign(Error("conflict"),{status:409,code:"conflict"});},
 async list(){return [cloudRecord];}
};
const held=await synchronize(phoneStore,conflictTransport);
assert.equal(held.rejected.length,1);
assert.equal(phoneStore.read().pending[0].held,true);
assert.equal(phoneStore.read().data.records[0].work,"端末の編集");
assert.equal(cloudRecord.payload.work,"別端末の編集");
assert.equal(phoneStore.next(),null);
console.log("Cross-account authorization, session switching and safe conflict hold passed");

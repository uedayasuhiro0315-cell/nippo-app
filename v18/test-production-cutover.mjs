import assert from "node:assert/strict";
import {createHash,randomUUID} from "node:crypto";
import {readFileSync} from "node:fs";
import {copyFile,mkdtemp,rm,writeFile} from "node:fs/promises";
import {tmpdir} from "node:os";
import {join} from "node:path";
import {performance} from "node:perf_hooks";
import {DatabaseSync} from "node:sqlite";
import {snapshotItems} from "./legacy-adapter.mjs";
import {pageItems} from "./word-pages.mjs";
import {cloudTransport} from "./cloud-transport.mjs";
import {hashPassword} from "./auth-core.mjs";
import worker from "./worker.mjs";
import {productionRoster} from "./production-roster.mjs";
import {prepareMigration} from "./rehearse-production-migration.mjs";

const namespace="preview:";
const origin="https://cutover-rehearsal.invalid";
const fakePassword="synthetic-"+randomUUID();
const changedPassword="synthetic-"+randomUUID();
const sqlSchema=name=>readFileSync(new URL("../.github/workflows/"+name,import.meta.url),"utf8")
 .match(/cat <<'SQL'\n([\s\S]*?)\n\s+SQL/)[1];
const allItems=data=>[...snapshotItems(data).values(),...pageItems(data.wordPages).values()];
function transactional(db,fn) {
 db.exec("BEGIN IMMEDIATE");
 try{const result=fn();db.exec("COMMIT");return result;}
 catch(error){db.exec("ROLLBACK");throw error;}
}
function writeAccounts(db,accounts) {
 return transactional(db,()=>{
  const findUser=db.prepare("SELECT id,display_name FROM v18_users WHERE login_id=? COLLATE NOCASE");
  const findItem=db.prepare("SELECT payload,deleted FROM v18_app_items WHERE owner_id=? AND kind=? AND item_id=?");
  const insert=db.prepare("INSERT INTO v18_app_items(owner_id,kind,item_id,payload,revision,deleted,updated_at) VALUES(?,?,?,?,1,0,?)");
  let added=0;
  for(const account of accounts){
   const owner=findUser.get(account.login);
   if(!owner||owner.display_name!==account.employee)throw Error("移行先の社員名が一致しません。");
   for(const item of allItems(account.data)){
    const key=[owner.id,item.kind,namespace+item.item_id];
    const existing=findItem.get(...key);
    if(existing){
     if(existing.deleted||existing.payload!==JSON.stringify(item.payload))throw Error("対象IDに異なるデータが存在します。");
     continue;
    }
    insert.run(...key,JSON.stringify(item.payload),Date.now());
    added++;
   }
  }
  return added;
 });
}
function workerDB(db) {
 return {prepare(sql){
  const stmt=db.prepare(sql);
  const bound=args=>({
   first:()=>stmt.get(...args),
   all:()=>({results:stmt.all(...args)}),
   run:()=>({meta:stmt.run(...args)})
  });
  return {...bound([]),bind:(...args)=>bound(args)};
 },batch:statements=>transactional(db,()=>statements.map(stmt=>stmt.run()))};
}
async function fixture(dir) {
 const manifest={};
 for(const {login,employee} of productionRoster){
  const site=login+" 架空現場",wordPageHeaders={};
  const records=Array.from({length:150},(_,i)=>({
   id:"r"+i,site,date:`2026-11-${String(i%30+1).padStart(2,"0")}`,
   person:"架空担当",work:login+" の架空日報 "+i,start:1200,end:1800,breakMin:i%2?60:null,workers:[employee]
  }));
  for(let i=0;i<15;i++)wordPageHeaders[site+"::"+(i+1)]={
   date:"令和 8年 12月21日",ids:records.slice(i*10,(i+1)*10).map(record=>record.id)
  };
  const file=login+".json";
  await writeFile(join(dir,file),JSON.stringify({employeeProfile:employee,
   sites:[{name:site,status:"active",memo:"架空の物件メモ "+login}],records,wordPageHeaders}));
  manifest[login]=[file];
 }
 manifest.Ueda.push("Ueda.json");
 const path=join(dir,"manifest.json");
 await writeFile(path,JSON.stringify(manifest));
 return path;
}
async function verifyAccounts(db,accounts) {
 const sessions=new Map();
 for(const account of accounts){
  let cookie="";
  const fetcher=async(path,options={})=>{
   const headers={...options.headers,Origin:origin,Cookie:cookie};
   const response=await worker.fetch(new Request(origin+path,{...options,headers}),{DB:workerDB(db)});
   const nextCookie=response.headers.get("Set-Cookie");
   if(nextCookie!==null)cookie=nextCookie.split(";")[0];
   return response;
  };
  const post=(path,data)=>fetcher(path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(data)});
  const first=await post("/auth/login",{login_id:account.login,password:fakePassword});
  assert.equal(first.status,200);
  assert.equal((await first.json()).user.must_change_password,1);
  assert.equal((await fetcher("/preview-sync/items")).status,403);
  assert.equal((await post("/auth/password",{current_password:fakePassword,new_password:changedPassword})).status,200);
  assert.equal((await post("/auth/login",{login_id:account.login,password:changedPassword})).status,200);
  sessions.set(account.login,fetcher);
  const rows=await cloudTransport(fetcher,{prefix:"/preview-sync"}).list();
  const actual=rows.map(({kind,item_id,payload})=>({kind,item_id,payload})).sort(byKey);
  assert.deepEqual(actual,allItems(account.data).sort(byKey));
 }
 await verifyMonthCompletion(db,sessions);
 const makino=db.prepare("SELECT id FROM v18_users WHERE login_id='Makino'").get().id;
 assert.equal((await sessions.get("Ueda")("/preview-sync/items?owner="+makino)).status,403);
 assert.equal((await sessions.get("Okada")("/preview-sync/items?owner="+makino)).status,200);
}
async function verifyMonthCompletion(db,sessions) {
 const ueda=sessions.get("Ueda"), admin=sessions.get("Okada");
 const own="/preview-sync/month-completion?month=2026-11";
 const all="/admin/month-completion?month=2026-11";
 const list=async()=> (await (await admin(all)).json()).employees;
 const state=async()=> (await list()).find(row=>row.name==="植田").state;
 const post=(path,snapshot)=>ueda(path,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({snapshot})});
 const digest=pairs=>createHash("sha256").update(JSON.stringify(pairs)).digest("hex");
 assert.equal((await ueda(all)).status,403);
 assert.equal((await ueda("/preview-sync/month-completion?month=2026-13")).status,400);
 assert.equal((await list()).length,4);
 assert.equal((await admin(own)).status,403);
 assert.equal(await state(),"waiting");

 const items=await cloudTransport(ueda,{prefix:"/preview-sync"}).list();
 const period=items.filter(row=>row.kind==="record"&&row.payload.date>="2026-10-21"&&row.payload.date<="2026-11-20");
 const pairs=period.map(row=>[row.item_id,row.revision]).sort(([a],[b])=>a<b?-1:a>b?1:0);
 assert.equal(period.length,100);
 const snapshot=digest(pairs);
 assert.equal((await post(own,"0".repeat(64))).status,409);
 assert.equal((await post(own,snapshot)).status,200);
 assert.equal((await (await ueda(own)).json()).state,"complete");
 assert.equal(await state(),"complete");

 const update=db.prepare("UPDATE v18_app_items SET revision=revision+1,deleted=? WHERE owner_id='owner-Ueda' AND kind='record' AND item_id=?");
 const outside=items.find(row=>row.kind==="record"&&row.payload.date==="2026-11-21");
 update.run(0,namespace+outside.item_id);
 assert.equal(await state(),"complete");
 const boundary=period.find(row=>row.payload.date==="2026-11-20");
 update.run(0,namespace+boundary.item_id);
 assert.equal(await state(),"changed");
 assert.equal((await post(own,snapshot)).status,409);
 pairs.find(([id])=>id===boundary.item_id)[1]++;
 assert.equal((await post(own,digest(pairs))).status,200);
 update.run(1,namespace+boundary.item_id);
 assert.equal(await state(),"changed");

 const empty="/preview-sync/month-completion?month=2027-01";
 assert.equal((await post(empty,digest([]))).status,200);
 const completed=await (await ueda(empty)).json();
 assert.equal(completed.state,"complete");
 const reopen=version=>ueda(empty,{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"reopen",completedAt:version})});
 assert.equal((await reopen(completed.completedAt-1)).status,409);
 assert.equal((await reopen(completed.completedAt)).status,200);
 assert.equal((await (await ueda(empty)).json()).state,"waiting");
 assert.equal((await post(empty,digest([]))).status,200);
}
const byKey=(a,b)=>(a.kind+":"+a.item_id).localeCompare(b.kind+":"+b.item_id);

const dir=await mkdtemp(join(tmpdir(),"nippo-cutover-"));
const current=join(dir,"rehearsal.sqlite"), baseline=join(dir,"before.sqlite");
let db;
const phases={};
async function timed(name,fn){
 const start=performance.now();
 const result=await fn();
 phases[name]=Math.round(performance.now()-start);
 return result;
}
try{
 const accounts=await timed("preview",async()=>prepareMigration(await fixture(dir)));
 assert.equal(accounts.length,5);
 db=new DatabaseSync(current);
 db.exec(sqlSchema("init-v18-auth.yml"));
 db.exec(sqlSchema("init-v18-app.yml"));
 db.exec(readFileSync(new URL("../.github/workflows/deploy-v18-auth.yml",import.meta.url),"utf8")
  .match(/sql:"(CREATE TABLE IF NOT EXISTS v18_preview_specs[^"]+)"/)[1]);
 const passwordHash=await hashPassword(fakePassword);
 const insert=db.prepare("INSERT INTO v18_users VALUES (?,?,?,?,?,1,1,0,0)");
 for(const {login,employee,role} of productionRoster)insert.run("owner-"+login,login,employee,passwordHash,role);
 const preexisting=db.prepare("INSERT INTO v18_app_items VALUES (?,?,?,?,1,0,0)");
 preexisting.run("owner-Okada","site",namespace+"before",JSON.stringify({id:"before",name:"移行前の試験データ"}));
 db.close();db=undefined;
 await copyFile(current,baseline);
 db=new DatabaseSync(current);
 const added=await timed("write",()=>writeAccounts(db,accounts));
 assert.equal(added,830);
 assert.equal(writeAccounts(db,accounts),0);
 const modified=structuredClone(accounts);
 modified[1].data.records[0].work="異なる同一ID";
 modified[0].data.records.push({...modified[0].data.records[0],id:"extra"});
 assert.throws(()=>writeAccounts(db,modified),/異なるデータ/);
 assert.equal(db.prepare("SELECT count(*) AS count FROM v18_app_items WHERE item_id=?").get(namespace+"extra").count,0);
 // Keep the baseline fixture alongside the imported rows and verify through login.
 accounts[1].data.sites.push({id:"before",name:"移行前の試験データ"});
 await timed("login_and_verify",()=>verifyAccounts(db,accounts));
 await timed("restore",async()=>{
  db.close();db=undefined;
  await copyFile(baseline,current);
  db=new DatabaseSync(current);
  assert.equal(db.prepare("SELECT count(*) AS count FROM v18_users").get().count,5);
  assert.equal(db.prepare("SELECT count(*) AS count FROM v18_users WHERE must_change_password=1").get().count,5);
  assert.deepEqual(db.prepare("SELECT item_id FROM v18_app_items ORDER BY item_id").all().map(row=>row.item_id),[namespace+"before"]);
  assert.equal(db.prepare("SELECT count(*) AS count FROM v18_sessions").get().count,0);
 });
 console.log(JSON.stringify({accounts:5,records:750,sites:5,wordPages:75,phasesMs:phases}));
}finally{
 db?.close();
 await rm(dir,{recursive:true,force:true});
}

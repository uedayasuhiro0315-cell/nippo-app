import {randomUUID} from "node:crypto";
import {prepareMigration} from "./rehearse-production-migration.mjs";
import {productionRoster} from "./production-roster.mjs";
import {snapshotItems} from "./legacy-adapter.mjs";
import {pageItems} from "./word-pages.mjs";
import {applyStagedImport,verifyImportTarget} from "./production-import.mjs";

const [, ,manifest,flag,approval]=process.argv;
const {CLOUDFLARE_ACCOUNT_ID:account,CLOUDFLARE_API_TOKEN:token,NIPPO_PRODUCTION_D1_ID:id}=process.env;
const quote=value=>"'"+String(value).replaceAll("'","''")+"'";
async function main() {
 if(!manifest||(!flag&&process.argv.length!==3)||(flag&&(flag!=="--apply"||approval!==id||process.argv.length!==5))) {
  throw Error("使用法: node v18/apply-production-import.mjs 対応表.json [--apply 本番D1のUUID]");
 }
 if(!/^[a-f0-9]{32}$/i.test(account??"")||!token||!/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(id??"")) {
  throw Error("本番D1の接続設定を確認してください。");
 }
 const root="https://api.cloudflare.com/client/v4/accounts/"+account+"/d1/database/"+id;
 const headers={Authorization:"Bearer "+token,"Content-Type":"application/json"};
 async function api(path="",body){
  const response=await fetch(root+path,{method:body?"POST":"GET",headers,
   ...(body?{body:JSON.stringify(body)}:{}),signal:AbortSignal.timeout(45000)});
  const result=await response.json();
  if(!response.ok||!result.success)throw Error("D1 API処理に失敗しました（HTTP "+response.status+"）。");
  return result.result;
 }
 async function query(sql){
  const [r]=await api("/query",{sql});
  if(!r?.success)throw Error("D1への照会に失敗しました。");
  return r.results;
 }
 const prepared=await prepareMigration(manifest);
 verifyImportTarget(await api(),id);
 const rows=await query("SELECT id,login_id,display_name,role,active,must_change_password FROM v18_users");
 const plans=prepared.map(({login,employee,data,summary},index)=>{
  const role=productionRoster[index].role;
  const user=rows.find(row=>row.login_id.toLowerCase()===login.toLowerCase());
  if(!user||user.display_name!==employee||user.role!==role||user.active!==0||user.must_change_password!==1) {
   throw Error(login+" の社員設定を確認してください。");
  }
  return {user,summary,items:[...snapshotItems(data).values(),...pageItems(data.wordPages).values()]};
 });
 console.log(JSON.stringify({mode:flag?"apply":"preview",accounts:plans.map(plan=>plan.summary)},null,2));
 if(!flag)return;
 verifyImportTarget(await api(),id);
 const {bookmark}=await api("/time_travel/bookmark");
 if(!bookmark)throw Error("移行前の復元ポイントを取得できません。");
 console.log("移行前の復元ポイント: "+bookmark);
 const table="v18_import_"+randomUUID().replaceAll("-","");
 await query("CREATE TABLE "+table+" (owner_id TEXT,login_id TEXT,display_name TEXT,role TEXT,kind TEXT,item_id TEXT,payload TEXT,updated_at INTEGER,PRIMARY KEY(owner_id,kind,item_id))");
 try{
  const prefix="INSERT INTO "+table+" VALUES ";
  let batch=[],bytes=0,expectedCount=0;
  async function flush(){
   if(!batch.length)return;
   await query(prefix+batch.join(","));
   batch=[];bytes=0;
  }
  const now=Date.now();
  for(const {user,items} of plans)for(const item of items){
   const tuple="("+[user.id,user.login_id,user.display_name,user.role,item.kind,
    "preview:"+item.item_id,JSON.stringify(item.payload),now].map(quote).join(",")+")";
   const size=Buffer.byteLength(tuple)+1;
   if(bytes+size>90000)await flush();
   batch.push(tuple);bytes+=size;expectedCount++;
  }
  await flush();
  await applyStagedImport(query,table,{expectedCount});
  const {matched}=await applyStagedImport(query,table,{apply:true,expectedCount});
  console.log("取り込み内容との一致件数: "+matched);
 }finally{
  await query("DROP TABLE "+table);
 }
}

main().catch(error=>{console.error(error.message);process.exitCode=1;});

import {createHash,webcrypto} from "node:crypto";
import {readFile,realpath,stat} from "node:fs/promises";
import {dirname,resolve} from "node:path";
import {pathToFileURL} from "node:url";
import {productionRoster} from "./production-roster.mjs";
import {legacySiteIdConverter} from "./build-legacy-app.mjs";
import {normalizeBackup,planMigration} from "./legacy-migration.mjs";

if(!globalThis.crypto) globalThis.crypto=webcrypto;
const validMain=data=>Array.isArray(data?.sites)&&Array.isArray(data.records);
// Only compile the checked-in converter. Employee JSON is parsed as data.
const convertSiteIds=new Function("validMain","return ("+legacySiteIdConverter()+")")(validMain);
const empty=()=>({sites:[],records:[],wordPages:{}});
const limit=5*1024*1024;

export async function prepareMigration(manifestPath) {
 const manifest=JSON.parse(await readFile(manifestPath,"utf8"));
 if(!manifest||typeof manifest!=="object"||Array.isArray(manifest))throw Error("対応表はJSONオブジェクトで指定してください。");
 const expected=new Set(productionRoster.map(person=>person.login));
 if(Object.keys(manifest).length!==expected.size||Object.keys(manifest).some(id=>!expected.has(id))) {
  throw Error("対応表に5人すべてのIDを指定してください。");
 }
 const ownersByFile=new Map();
 const accounts=[];
 for(const {login,employee} of productionRoster){
  const files=manifest[login];
  if(!Array.isArray(files))throw Error(login+" のJSON一覧が指定されていません。");
  let data=empty();
  for(const filename of files){
   if(typeof filename!=="string"||!filename.trim())throw Error(login+" のファイル指定を確認してください。");
   const path=await realpath(resolve(dirname(manifestPath),filename));
   const info=await stat(path);
   if(!info.isFile()||info.size>limit)throw Error(login+" のバックアップ形式またはサイズを確認してください。");
   const bytes=await readFile(path);
   const fingerprint=createHash("sha256").update(bytes).digest("hex");
   const backup=JSON.parse(bytes.toString("utf8"));
   const incoming=await normalizeBackup(backup,employee,convertSiteIds);
   const previousOwner=ownersByFile.get(fingerprint);
   if(previousOwner&&previousOwner!==login&&(incoming.records.length||incoming.sites.length||Object.keys(incoming.wordPages).length)) {
    throw Error("同じバックアップが "+previousOwner+" と "+login+" に割り当てられています。");
   }
   ownersByFile.set(fingerprint,login);
   const plan=planMigration(data,incoming);
   if(plan.conflicts.length)throw Error(login+" で同じIDの内容が異なります："+plan.conflicts.slice(0,5).join("、"));
   data=plan.data;
  }
  const dates=data.records.map(row=>row.date).sort();
  accounts.push({login,employee,data,summary:{login,employee,files:files.length,sites:data.sites.length,records:data.records.length,
   wordPages:Object.keys(data.wordPages).length,firstDate:dates[0]??null,lastDate:dates.at(-1)??null}});
 }
 return accounts;
}

export async function rehearseProductionMigration(manifestPath) {
 return (await prepareMigration(manifestPath)).map(account=>account.summary);
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href){
 try{
  if(process.argv.length!==3)throw Error("使い方: node v18/rehearse-production-migration.mjs 対応表.json");
  process.stdout.write(JSON.stringify(await rehearseProductionMigration(process.argv[2]),null,2)+"\n");
 }catch(error){
  process.stderr.write((error.code?"バックアップまたは対応表を読み込めませんでした。":error.message)+"\n");
  process.exitCode=1;
 }
}

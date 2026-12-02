import assert from "node:assert/strict";
import {createHash} from "node:crypto";
import {mkdirSync,readFileSync,writeFileSync} from "node:fs";
import {join,resolve} from "node:path";
import {legacyAppAssets} from "./build-legacy-app.mjs";

const read=name=>readFileSync(new URL(name,import.meta.url),"utf8");
const out=process.argv[2];
if(!out)throw Error("出力先を指定してください。");
const dir=resolve(out);
mkdirSync(dir,{mode:0o700});
const files=legacyAppAssets();
function patch(asset,pattern,text) {
 assert.match(files[asset][1],pattern);
 files[asset][1]=files[asset][1].replace(pattern,()=>text);
}
patch("",/Ver\.18\.0 開発版/,"Ver.18.0");
patch("",/開発用日報 · 端末保存/,"植田防災");
patch("",/開発環境ではテスト用のデータを使用してください。/,"");
patch("legacy-app.mjs",/testAccount:\["testadmin","testuser","testuser2"\]\.includes\(user\.login_id\)/,"testAccount:false");
patch("admin-reports.mjs",/const testLogins = new Set\(\[[^\]]+\]\);/,"const testLogins = new Set();");
patch("shared-spec.js",/この開発画面では、ここで追加した仕様書を削除できます。既存の共有仕様書は閲覧用です。/,"この画面で追加した仕様書を削除できます。旧版の共有仕様書は閲覧できます。");
files["shared-spec.js"][1]=files["shared-spec.js"][1]
 .replaceAll("テスト用","").replaceAll("開発用共有","共有一覧").replaceAll("開発用","登録済みの");
const releaseVersion=createHash("sha256").update(JSON.stringify(files)).digest("hex").slice(0,16);
const publicPaths=Object.entries(files).filter(([,data])=>!data[2]).map(([path])=>"/app-preview/"+path);
files["preview-sw.js"]=["text/javascript",
 "const CACHE="+JSON.stringify("nippo-preview-shell:prod-"+releaseVersion)+
 ";const ASSETS="+JSON.stringify(publicPaths)+";\n"+read("preview-sw.js")];
const login=read("production-login.html");
new Function(login.match(/<script>([\s\S]*)<\/script>/)[1]);
const modules=["auth-core.mjs","sync-api.mjs","app-sync-api.mjs","preview-specs.mjs"];
for(const file of modules)writeFileSync(join(dir,file),read(file));
const core=read("worker.mjs");
const guardLine='if(!validPassword(b.current_password)||!validPassword(b.new_password))return json({error:"invalid_password"},400);';
assert.ok(core.includes(guardLine));
writeFileSync(join(dir,"core.mjs"),core.replace(guardLine,guardLine+
 '\n      if(user.must_change_password&&b.current_password===b.new_password)return json({error:"choose_different_password"},400);'));
const source=`import core from "./core.mjs";
const files=${JSON.stringify(files)};
const login=${JSON.stringify(login)};
const common={"Cache-Control":"no-store","X-Content-Type-Options":"nosniff","X-Frame-Options":"DENY","Referrer-Policy":"no-referrer"};
export default {async fetch(req,env){
 if(env.NIPPO_RELEASE_READY!=="yes")return new Response("サービス公開前です。",{status:503,headers:common});
 const path=new URL(req.url).pathname;
 if(req.method==="GET"&&path==="/")return new Response(login,{headers:{...common,"Content-Type":"text/html; charset=utf-8"}});
 if(req.method==="GET"&&path.startsWith("/app-preview/")&&Object.hasOwn(files,path.slice(13))){
  const [type,body,binary]=files[path.slice(13)];
  return new Response(binary?Uint8Array.from(atob(body),c=>c.charCodeAt(0)):body,
   {headers:{...common,"Content-Type":type+(type.startsWith("text/")?"; charset=utf-8":"")}});
 }
 if(path.startsWith("/auth/")||path.startsWith("/admin/")||path.startsWith("/preview-sync/")||path==="/preview-specifications"||path==="/personal-contacts"){
  return core.fetch(req,env);
 }
 return new Response("Not found",{status:404,headers:common});
}};
`;
writeFileSync(join(dir,"worker.mjs"),source);
const schema=name=>read("../.github/workflows/"+name).match(/cat <<'SQL'\n([\s\S]*?)\n\s+SQL/)[1];
const specSchema=read("../.github/workflows/deploy-v18-auth.yml").match(/sql:"(CREATE TABLE IF NOT EXISTS v18_preview_specs[^"]+)"/)[1];
writeFileSync(join(dir,"schema.sql"),[schema("init-v18-auth.yml"),schema("init-v18-app.yml"),specSchema+";"].join("\n")+"\n");
writeFileSync(join(dir,"release-settings.json"),JSON.stringify({
 worker:"nippo-cloud-api-prod",database:"nippo-cloud-db-prod",initialReleaseReady:"no",
 requiredBinding:"DB",accessScope:"all_worker_traffic"
},null,2)+"\n");

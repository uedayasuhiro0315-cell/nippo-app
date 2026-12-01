import {randomBytes,randomUUID,webcrypto} from "node:crypto";
import {mkdir,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {productionRoster} from "./production-roster.mjs";
import {hashPassword} from "./auth-core.mjs";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const [, ,output,mode] = process.argv;
if (!output || (mode!==undefined&&mode!=="--rotate-inactive") || process.argv.length>4) {
 throw Error("使い方: node v18/prepare-production-roster.mjs 未作成の保存先 [--rotate-inactive]");
}
// Create a fresh private directory. Refuse to replace any previous handoff.
await mkdir(output,{mode:0o700});
const quote = value => "'" + String(value).replaceAll("'","''") + "'";
const now = Date.now();
const issued = await Promise.all(productionRoster.map(async ({login,employee,role}) => {
 const password=randomBytes(12).toString("base64url");
 const hash=await hashPassword(password);
 const values=[randomUUID(),login,employee,hash,role,0,1,now,now];
 return {login,employee,role,hash,credential:{employee,login,password,note:"社員IDの大文字・小文字は区別しません。パスワードの大文字・小文字は区別します。"},tuple:"("+values.map(quote).join(",")+")"};
}));
// A duplicate login aborts the whole statement. Do not hand off a code that
// was generated for an account the statement did not create.
const seed="INSERT INTO v18_users (id,login_id,display_name,password_hash,role,active,must_change_password,created_at,updated_at) VALUES "+issued.map(row=>row.tuple).join(",")+";";
const values=issued.map(({login,employee,role,hash})=>"("+[login,employee,role,hash].map(quote).join(",")+")");
const rotate=`WITH issued(login_id,display_name,role,password_hash) AS (VALUES ${values.join(",")}),
 eligible AS (SELECT u.id,i.password_hash FROM v18_users u JOIN issued i
  ON u.login_id=i.login_id AND u.display_name=i.display_name AND u.role=i.role
  WHERE u.active=0 AND u.must_change_password=1
  AND NOT EXISTS (SELECT 1 FROM v18_sessions WHERE user_id=u.id))
 UPDATE v18_users SET password_hash=(SELECT e.password_hash FROM eligible e WHERE e.id=v18_users.id),updated_at=${now}
 WHERE id IN (SELECT id FROM eligible) AND (SELECT count(*) FROM eligible)=${issued.length}
 RETURNING login_id;`;
const sql=mode==="--rotate-inactive"?rotate:seed;
for(const row of issued){
 await writeFile(join(output,row.login+".json"),JSON.stringify(row.credential,null,2)+"\n",{mode:0o600,flag:"wx"});
}
await writeFile(join(output,mode==="--rotate-inactive"?"rotate.json":"seed.json"),JSON.stringify({sql})+"\n",{mode:0o600,flag:"wx"});
console.log("5人分の初期登録用クエリと、本人に個別に渡すファイルを作成しました。");

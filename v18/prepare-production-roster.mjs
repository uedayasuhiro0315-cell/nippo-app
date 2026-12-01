import {randomBytes,randomUUID,webcrypto} from "node:crypto";
import {mkdir,writeFile} from "node:fs/promises";
import {join} from "node:path";
import {productionRoster} from "./production-roster.mjs";
import {hashPassword} from "./auth-core.mjs";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

const output = process.argv[2];
if (process.argv.length!==3 || !output) {
 throw Error("使い方: node v18/prepare-production-roster.mjs 未作成の保存先");
}
// Create a fresh private directory. Refuse to replace any previous handoff.
await mkdir(output,{mode:0o700});
const quote = value => "'" + String(value).replaceAll("'","''") + "'";
const now = Date.now();
const issued = await Promise.all(productionRoster.map(async ({login,employee,role}) => {
 const password=randomBytes(12).toString("base64url");
 const hash=await hashPassword(password);
 const values=[randomUUID(),login,employee,hash,role,0,1,now,now];
 return {login,credential:{employee,login,password,note:"社員IDの大文字・小文字は区別しません。パスワードの大文字・小文字は区別します。"},tuple:"("+values.map(quote).join(",")+")"};
}));
// A duplicate login aborts the whole statement. Do not hand off a code that
// was generated for an account the statement did not create.
const sql="INSERT INTO v18_users (id,login_id,display_name,password_hash,role,active,must_change_password,created_at,updated_at) VALUES "+issued.map(row=>row.tuple).join(",")+";";
for(const row of issued){
 await writeFile(join(output,row.login+".json"),JSON.stringify(row.credential,null,2)+"\n",{mode:0o600,flag:"wx"});
}
await writeFile(join(output,"seed.json"),JSON.stringify({sql})+"\n",{mode:0o600,flag:"wx"});
console.log("5人分の初期登録用クエリと、本人に個別に渡すファイルを作成しました。");

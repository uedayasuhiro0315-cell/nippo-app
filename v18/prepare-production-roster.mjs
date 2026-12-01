import {webcrypto} from "node:crypto";
import {hashPassword} from "./auth-core.mjs";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

// Prepare D1 input for review. This command does not connect to a database.
const employees = [
 ["Ueda","植田","employee"],
 ["Okada","岡田","admin"],
 ["Makino","牧野","employee"],
 ["Yogi","與儀","employee"],
 ["Tanigawa","谷川","employee"]
];
const quote = value => "'" + String(value).replaceAll("'","''") + "'";
const now = Date.now();
const statements = await Promise.all(employees.map(async ([login,name,role]) => {
 const hash = await hashPassword(login);
 const values = [crypto.randomUUID(),login,name,hash,role,0,1,now,now];
 return "INSERT INTO v18_users (id,login_id,display_name,password_hash,role,active,must_change_password,created_at,updated_at) VALUES ("+
  values.map(quote).join(",")+") ON CONFLICT(login_id) DO NOTHING;";
}));
process.stdout.write(JSON.stringify({sql:statements.join("\n")})+"\n");

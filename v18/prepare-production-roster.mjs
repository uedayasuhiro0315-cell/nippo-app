import {webcrypto} from "node:crypto";
import {productionRoster} from "./production-roster.mjs";
import {hashPassword} from "./auth-core.mjs";

if (!globalThis.crypto) globalThis.crypto = webcrypto;

// Prepare D1 input for review. This command does not connect to a database.
const quote = value => "'" + String(value).replaceAll("'","''") + "'";
const now = Date.now();
const statements = await Promise.all(productionRoster.map(async ({login,employee,role}) => {
 const hash = await hashPassword(login);
 const values = [crypto.randomUUID(),login,employee,hash,role,0,1,now,now];
 return "INSERT INTO v18_users (id,login_id,display_name,password_hash,role,active,must_change_password,created_at,updated_at) VALUES ("+
  values.map(quote).join(",")+") ON CONFLICT(login_id) DO NOTHING;";
}));
process.stdout.write(JSON.stringify({sql:statements.join("\n")})+"\n");

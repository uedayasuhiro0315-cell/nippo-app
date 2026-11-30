// Development authentication primitives; not yet deployed.
const encoder = new TextEncoder();
const hex = b => Array.from(new Uint8Array(b), x => x.toString(16).padStart(2,"0")).join("");
const unhex = s => Uint8Array.from(s.match(/../g), x => parseInt(x,16));
export const randomToken = () => hex(crypto.getRandomValues(new Uint8Array(32)));
export async function tokenHash(token) {
  return hex(await crypto.subtle.digest("SHA-256",encoder.encode(token)));
}
const ITERATIONS = 600000;
async function derive(password,salt) {
  const key = await crypto.subtle.importKey("raw",encoder.encode(password),"PBKDF2",false,["deriveBits"]);
  return hex(await crypto.subtle.deriveBits({name:"PBKDF2",hash:"SHA-256",salt:unhex(salt),iterations:ITERATIONS},key,256));
}
export async function hashPassword(password) {
  if(typeof password !== "string" || password.length < 1 || password.length > 128) throw new Error("invalid_password_length");
  const salt = randomToken();
  return "pbkdf2-sha256$"+ITERATIONS+"$"+salt+"$"+await derive(password,salt);
}
export async function verifyPassword(password,stored) {
  if(typeof password !== "string" || password.length < 1 || password.length > 128 || typeof stored !== "string") return false;
  const [algorithm,iterations,salt,expected,...rest] = stored.split("$");
  if(rest.length || algorithm !== "pbkdf2-sha256" || iterations !== String(ITERATIONS) || !/^[a-f0-9]{64}$/.test(salt) || !/^[a-f0-9]{64}$/.test(expected)) return false;
  const actual = await derive(password,salt);
  let diff = 0;
  for(let i=0;i<64;i++) diff |= actual.charCodeAt(i)^expected.charCodeAt(i);
  return diff === 0;
}
export async function readSession(db,token,now=Date.now()) {
  if(typeof token !== "string" || !/^[a-f0-9]{64}$/.test(token)) return null;
  return await db.prepare("SELECT u.id,u.login_id,u.display_name,u.role,u.must_change_password FROM v18_sessions s JOIN v18_users u ON u.id=s.user_id WHERE s.token_hash=? AND s.expires_at>? AND u.active=1").bind(await tokenHash(token),now).first();
}
export async function revokeSession(db,token) {
  if(typeof token === "string" && /^[a-f0-9]{64}$/.test(token)) await db.prepare("DELETE FROM v18_sessions WHERE token_hash=?").bind(await tokenHash(token)).run();
}

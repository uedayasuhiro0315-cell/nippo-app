import {personalContacts,previewSpecs} from "./preview-specs.mjs";
import {appSync,monthCompletion} from "./app-sync-api.mjs";
import {sync} from "./sync-api.mjs";
import {randomToken,tokenHash,hashPassword,verifyPassword,readSession,revokeSession} from "./auth-core.mjs";
const headers={"Content-Type":"application/json; charset=utf-8","Cache-Control":"no-store","X-Content-Type-Options":"nosniff"};
const json=(data,status=200,extra={})=>new Response(JSON.stringify(data),{status,headers:{...headers,...extra}});
const validPassword=p=>typeof p==="string"&&p.length>=1&&p.length<=128;
const cookie=(token,age)=>"__Host-nippo_session="+token+"; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age="+age;
const getToken=req=>req.headers.get("Cookie")?.match(/(?:^|;\s*)__Host-nippo_session=([a-f0-9]{64})(?:;|$)/)?.[1];
const dummy="pbkdf2-sha256$100000$"+"0".repeat(64)+"$"+"0".repeat(64);
const ttl=30*24*60*60;
async function body(req,limit=4096){
  if(!req.headers.get("Content-Type")?.startsWith("application/json")) throw new Error("bad_request");
  const reader=req.body?.getReader(); if(!reader) throw new Error("bad_request");
  const chunks=[];let length=0;
  while(true){const {done,value}=await reader.read();if(done)break;length+=value.length;if(length>limit){await reader.cancel();throw new Error("bad_request");}chunks.push(value);}
  const bytes=new Uint8Array(length);let offset=0;for(const chunk of chunks){bytes.set(chunk,offset);offset+=chunk.length;}
  return JSON.parse(new TextDecoder().decode(bytes));
}
async function reserve(db,bucket,now,limit){
  const window=15*60*1000;
  const row=await db.prepare("INSERT INTO v18_auth_limits(bucket,attempts,window_start,blocked_until) VALUES(?,1,?,0) ON CONFLICT(bucket) DO UPDATE SET attempts=CASE WHEN window_start<=? THEN 1 ELSE attempts+1 END,window_start=CASE WHEN window_start<=? THEN excluded.window_start ELSE window_start END RETURNING attempts").bind(bucket,now,now-window,now-window).first();
  return row.attempts<=limit;
}
async function newSession(db,userId,now){
  const token=randomToken();
  await db.prepare("INSERT INTO v18_sessions(token_hash,user_id,created_at,expires_at,last_seen_at) VALUES(?,?,?,?,?)").bind(await tokenHash(token),userId,now,now+ttl*1000,now).run();
  return token;
}
export default {async fetch(req,env){
  const url=new URL(req.url),path=url.pathname,db=env.DB,now=Date.now();
  try{
    if(req.method==="GET"&&path==="/health"){await db.prepare("SELECT 1 FROM v18_users LIMIT 1").all();return json({ok:true,environment:"development",stage:"auth"});}
    if(req.method==="POST"&&req.headers.get("Origin")!==url.origin)return json({error:"forbidden"},403);
    if(req.method==="POST"&&path==="/auth/login"){
      const b=await body(req);
      if(typeof b.login_id!=="string"||!/^[a-zA-Z0-9_-]{1,64}$/.test(b.login_id)||!validPassword(b.password))return json({error:"invalid_credentials"},401);
      const login=b.login_id.toLowerCase();
      const ip=req.headers.get("CF-Connecting-IP")||"unknown";
      if(!await reserve(db,"ip:"+await tokenHash(ip),now,30)||!await reserve(db,"login:"+await tokenHash(login),now,5))return json({error:"try_later"},429);
      const u=await db.prepare("SELECT * FROM v18_users WHERE login_id=? COLLATE NOCASE").bind(login).first();
      const verified=await verifyPassword(b.password,u?.password_hash||dummy);
      if(!verified||!u?.active)return json({error:"invalid_credentials"},401);
      await db.prepare("DELETE FROM v18_auth_limits WHERE bucket=?").bind("login:"+await tokenHash(login)).run();
      await revokeSession(db,getToken(req));
      const token=await newSession(db,u.id,now);
      return json({ok:true,user:{id:u.id,display_name:u.display_name,role:u.role,must_change_password:u.must_change_password}},200,{"Set-Cookie":cookie(token,ttl)});
    }
    const token=getToken(req);
    if(path==="/preview-specifications"||path==="/personal-contacts"){
      if(req.method!=="GET"&&req.headers.get("Origin")!==url.origin)return json({error:"forbidden"},403);
      const handler=path==="/personal-contacts"?personalContacts:previewSpecs;
      return await handler(req,db,await readSession(db,token,now),{json,body,now});
    }
    if(path==="/admin/set-active"&&req.method==="POST"){const actor=await readSession(db,token,now);if(!actor)return json({error:"unauthorized"},401);if(actor.role!=="admin"||actor.must_change_password)return json({error:"forbidden"},403);const b=await body(req);if(typeof b?.id!=="string"||typeof b.active!=="boolean")return json({error:"bad_request"},400);const target=await db.prepare("SELECT id FROM v18_users WHERE id=? AND role='employee'").bind(b.id).first();if(!target)return json({error:"not_found"},404);await db.batch([db.prepare("UPDATE v18_users SET active=?,updated_at=? WHERE id=? AND role='employee'").bind(b.active?1:0,now,target.id),db.prepare("DELETE FROM v18_sessions WHERE user_id=?").bind(target.id),db.prepare("INSERT INTO v18_auth_audit(id,actor_id,target_id,action,created_at) VALUES(?,?,?,?,?)").bind(crypto.randomUUID(),actor.id,target.id,b.active?"account_enabled":"account_disabled",now)]);return json({ok:true});}
    if(path==="/admin/reset-password"&&req.method==="POST"){const actor=await readSession(db,token,now);if(!actor)return json({error:"unauthorized"},401);if(actor.role!=="admin"||actor.must_change_password)return json({error:"forbidden"},403);const b=await body(req);if(typeof b?.id!=="string"||!validPassword(b.password))return json({error:"bad_request"},400);const target=await db.prepare("SELECT id FROM v18_users WHERE id=? AND role='employee'").bind(b.id).first();if(!target)return json({error:"not_found"},404);const hash=await hashPassword(b.password);await db.batch([db.prepare("UPDATE v18_users SET password_hash=?,must_change_password=1,updated_at=? WHERE id=? AND role='employee'").bind(hash,now,target.id),db.prepare("DELETE FROM v18_sessions WHERE user_id=?").bind(target.id),db.prepare("INSERT INTO v18_auth_audit(id,actor_id,target_id,action,created_at) VALUES(?,?,?,?,?)").bind(crypto.randomUUID(),actor.id,target.id,"password_reset",now)]);return json({ok:true});}
    if(path==="/admin/users"&&req.method==="POST"){const actor=await readSession(db,token,now);if(!actor)return json({error:"unauthorized"},401);if(actor.role!=="admin"||actor.must_change_password)return json({error:"forbidden"},403);const b=await body(req);if(typeof b?.login_id!=="string"||!/^[a-zA-Z0-9_-]{1,64}$/.test(b.login_id)||typeof b.display_name!=="string"||!b.display_name.trim()||b.display_name.trim().length>80||!validPassword(b.password))return json({error:"bad_request"},400);const id=crypto.randomUUID(),hash=await hashPassword(b.password);const result=await db.prepare("INSERT INTO v18_users(id,login_id,display_name,password_hash,role,active,must_change_password,created_at,updated_at) VALUES(?,?,?,?,'employee',1,1,?,?) ON CONFLICT(login_id) DO NOTHING").bind(id,b.login_id.toLowerCase(),b.display_name.trim(),hash,now,now).run();if(result.meta.changes!==1)return json({error:"duplicate_login"},409);return json({ok:true,id},201);}
    if(path==="/admin/users"&&req.method==="GET"){const actor=await readSession(db,token,now);if(!actor)return json({error:"unauthorized"},401);if(actor.role!=="admin"||actor.must_change_password)return json({error:"forbidden"},403);const rows=await db.prepare("SELECT id,login_id,display_name,role,active,must_change_password FROM v18_users ORDER BY login_id").all();return json({users:rows.results});}
    if(path==="/preview-sync/month-completion"||path==="/admin/month-completion")return await monthCompletion(req,db,await readSession(db,token,now),{json,body,now});
    if(path.startsWith("/app-sync/")||path.startsWith("/preview-sync/"))return await appSync(req,db,await readSession(db,token,now));
  if(path.startsWith("/sync/"))return await sync(req,db,await readSession(db,token,now));
    if(req.method==="POST"&&path==="/auth/logout"){await revokeSession(db,token);return json({ok:true},200,{"Set-Cookie":cookie("",0)});}
    if(!["/auth/me","/auth/password"].includes(path))return json({error:"not_found"},404);
    const user=await readSession(db,token,now);
    if(!user)return json({error:"unauthorized"},401);
    if(req.method==="GET"&&path==="/auth/me")return json({user});
    if(req.method==="POST"&&path==="/auth/password"){
      const b=await body(req);
      if(!validPassword(b.current_password)||!validPassword(b.new_password))return json({error:"invalid_password"},400);
      if(!await reserve(db,"change:"+user.id,now,5))return json({error:"try_later"},429);
      const old=await db.prepare("SELECT password_hash FROM v18_users WHERE id=? AND active=1").bind(user.id).first();
      if(!old||!await verifyPassword(b.current_password,old.password_hash))return json({error:"invalid_credentials"},401);
      const next=await hashPassword(b.new_password);
      const result=await db.prepare("UPDATE v18_users SET password_hash=?,must_change_password=0,updated_at=? WHERE id=? AND active=1 AND password_hash=?").bind(next,now,user.id,old.password_hash).run();
      if(result.meta.changes!==1)return json({error:"conflict"},409);
      await db.prepare("DELETE FROM v18_sessions WHERE user_id=?").bind(user.id).run();
      return json({ok:true,login_required:true},200,{"Set-Cookie":cookie("",0)});
    }
    return json({error:"not_found"},404);
  }catch(e){return json({error:e instanceof SyntaxError||e.message==="bad_request"?"bad_request":"service_unavailable"},e instanceof SyntaxError||e.message==="bad_request"?400:503);}
}};

export const offlineKey = "nippo.v18.preview.offline";
const validity = 24 * 60 * 60 * 1000;

export function readOfflineAccess(storage,now=Date.now()) {
 try {
  const entry=JSON.parse(storage.getItem(offlineKey));
  if(!entry?.user||!Number.isSafeInteger(entry.checkedAt)||entry.checkedAt>now||now-entry.checkedAt>=validity) return null;
  const {id,display_name,role,login_id}=entry.user;
  if(!/^[A-Za-z0-9_-]{1,128}$/.test(id)||typeof id!=="string"||typeof display_name!=="string"||
     typeof login_id!=="string"||!["admin","employee"].includes(role))return null;
  return {id,display_name,role,login_id};
 }catch{return null;}
}

export function rememberOfflineAccess(storage,user,now=Date.now()) {
 const {id,display_name,role,login_id}=user;
 storage.setItem(offlineKey,JSON.stringify({user:{id,display_name,role,login_id},checkedAt:now}));
}

export function forgetOfflineAccess(storage) {
 try { storage.removeItem(offlineKey); } catch {}
}

export async function prepareOfflineShell(serviceWorker=navigator.serviceWorker) {
 if(!serviceWorker)throw Error("このブラウザーではオフライン起動を準備できません。");
 const registration=await serviceWorker.register("/app-preview/preview-sw.js",{scope:"/app-preview/"});
 const worker=registration.installing||registration.waiting||registration.active;
 if(!worker)throw Error("オフライン画面を準備できませんでした。");
 if(worker.state==="activated")return;
 await new Promise((resolve,reject)=>{
  const timer=setTimeout(()=>finish(Error("準備が完了しませんでした。通信を確認して再試行してください。")),12000);
  function finish(error) {
   clearTimeout(timer);
   worker.removeEventListener("statechange",check);
   if(error)reject(error);else resolve();
  }
  function check() {
   if(worker.state==="activated")finish();
   else if(worker.state==="redundant")finish(Error("オフライン画面を準備できませんでした。"));
  }
  worker.addEventListener("statechange",check);
  check();
 });
}

import {legacyStorage} from "./legacy-storage.mjs";

const status = document.getElementById("v18-storage-status");
const app = document.querySelector("main");
const navigation = document.querySelector(".appTop");

async function session() {
 const response = await fetch("/auth/me", {cache:"no-store"});
 if (response.status === 401 || response.status === 403) return null;
 if (!response.ok) throw Error("認証サービスに接続できません。");
 return (await response.json()).user;
}

function loadScript(src) {
 return new Promise((resolve, reject) => {
  const script = document.createElement("script");
  script.src = src;
  script.onload = resolve;
  script.onerror = () => reject(Error("画面の読み込みに失敗しました。"));
  document.head.append(script);
 });
}

async function start() {
 const user = await session();
 if (!user || user.must_change_password) {
  status.textContent = "ログインと初期パスワードの変更を完了してください。";
  return;
 }
 if (!navigator.locks) throw Error("このブラウザーでは安全に保存するためのロックを利用できません。");
 await navigator.locks.request("nippo-v18-legacy-app:" + user.id, {ifAvailable:true}, async lock => {
  if (!lock) throw Error("同じ社員の日報が別のタブで開いています。閉じてから再読み込みしてください。");
  const current = await session();
  if (current?.id !== user.id || current.must_change_password) throw Error("再ログインしてください。");

  // Isolate the real UI trial from the existing integration fixture data.
  const storage = {
   getItem: key => window.localStorage.getItem("nippo.v18.app-preview:" + key),
   setItem: (key, value) => window.localStorage.setItem("nippo.v18.app-preview:" + key, value),
   removeItem: key => window.localStorage.removeItem("nippo.v18.app-preview:" + key)
  };
  let active = true;
  let release;
  const lifetime = new Promise(resolve => { release = resolve; });
  const guard = () => {
   if (!active) throw Error("画面を再読み込みしてログインしてください。");
  };
  const close = () => {
   active = false;
   app.hidden = true;
   navigation.hidden = true;
   release();
  };
  window.addEventListener("pagehide", close, {once:true});
  window.addEventListener("pageshow", event => { if (event.persisted) location.reload(); });
  const revalidate = async () => {
   try {
    const current = await session();
    if (current?.id !== user.id || current.must_change_password) {
     close();
     status.textContent = "ログイン状態が変更されました。再ログインしてください。";
    }
   } catch {
    // A temporary connection failure does not discard local edits.
   }
  };
  document.addEventListener("visibilitychange", revalidate);
  const interval = setInterval(revalidate, 15000);
  try {
   const facade = legacyStorage({storage, owner:user.id, employee:user.display_name, onSaved:updateStatus});
   function updateStatus() {
    status.textContent = user.display_name + " ／ 端末保存・送信待ち " + facade.pendingCount() + "件";
   }
   const guarded = Object.fromEntries(Object.entries(facade).map(([name, action]) => [
    name, (...args) => { guard(); return action(...args); }
   ]));
   Object.defineProperty(window, "nippoPreview", {
    value:Object.freeze({storage:Object.freeze(guarded), owner:user.id})
   });
   await loadScript("./legacy-ui.js");
   guard();
   if (!window.nippoSaveBlob) throw Error("日報画面を初期化できませんでした。");
   await loadScript("./shared-spec.js");
   await loadScript("./export-v16.js");
   await loadScript("./import-v9.js");
   await loadScript("./rich-work.js");
   guard();
   updateStatus();
   navigation.hidden = false;
   app.hidden = false;
   await lifetime;
  } finally {
   close();
   clearInterval(interval);
   document.removeEventListener("visibilitychange", revalidate);
  }
 });
}

start().catch(error => { status.textContent = error.message; });

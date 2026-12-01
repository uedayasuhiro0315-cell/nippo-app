import {accountStore} from "./account-store.mjs";
import {cloudTransport,synchronize} from "./cloud-transport.mjs";
import {legacyStorage} from "./legacy-storage.mjs";

import {setupAdminUsers} from "./admin-users.mjs";
import {setupAdminReports} from "./admin-reports.mjs";
import {setupLegacyMigration} from "./legacy-migration-ui.mjs";

const status = document.getElementById("v18-storage-status");
const app = document.querySelector("main");
const navigation = document.querySelector(".appTop");
const refresh = document.getElementById("v18-login");
const logout = document.getElementById("v18-logout");

async function session(fetcher=fetch) {
 const response = await fetcher("/auth/me", {cache:"no-store",signal:AbortSignal.timeout(8000)});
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
 if (!navigator.onLine) {
  status.textContent = "オフラインです。日報画面を開くには、通信を復旧してから再読み込みしてください。";
  return;
 }
 const user = await session();
 if (!user || user.must_change_password) {
  location.replace("/?next=/app-preview/");
  return;
 }
 if (!navigator.locks) throw Error("このブラウザーでは安全に保存するためのロックを利用できません。");
 await navigator.locks.request("nippo-v18-legacy-app:" + user.id, {ifAvailable:true}, async lock => {
  if (!lock) throw Error("同じ社員の日報が別のタブで開いています。閉じてから再読み込みしてください。");
  const current = await session();
  if (current?.id !== user.id || current.must_change_password) throw Error("再ログインしてください。");

  let active = true;
  const controller = new AbortController();
  const guard = () => {
   if (!active) throw Error("画面を再読み込みしてログインしてください。");
  };
  // Isolate the real UI trial from the existing integration fixture data.
  const storage = {
   getItem: key => window.localStorage.getItem("nippo.v18.app-preview:" + key),
   setItem: (key, value) => window.localStorage.setItem("nippo.v18.app-preview:" + key, value),
   removeItem: key => window.localStorage.removeItem("nippo.v18.app-preview:" + key)
  };
  const accountStorage = Object.fromEntries(Object.entries(storage).map(([name, action]) => [
   name, (...args) => { guard(); return action(...args); }
  ]));
  let release;
  const lifetime = new Promise(resolve => { release = resolve; });
  let clearReports, clearUsers;
  const close = () => {
   clearReports?.();
   clearUsers?.();
   active = false;
   controller.abort();
   logout.hidden = true;
   app.hidden = true;
   navigation.hidden = true;
   release();
  };
  window.addEventListener("pagehide", close, {once:true});
  window.addEventListener("pageshow", event => { if (event.persisted) location.reload(); });
  const store = accountStore(accountStorage,user.id);
  const fetcher = (url,options) => fetch(url,{
   ...options, signal:AbortSignal.any([controller.signal,AbortSignal.timeout(8000)])
  });
  const transport = cloudTransport(fetcher,{prefix:"/preview-sync"});
  let connected = navigator.onLine, syncing = false, problem = "";
  let verifying = false;
  function rejectSession() {
   close();
   status.textContent = "ログイン状態が変更されました。日報画面を開き直してください。";
  }
  function updateStatus() {
   if (!active) return;
   const {pending} = store.read();
   const held = pending.filter(op => op.held).length;
   status.textContent = user.display_name + " ／ " + (!connected?"オフライン・端末保存":syncing?"同期中":problem||"端末保存") +
    "・送信待ち " + pending.length + "件" + (held?"（競合保留 "+held+"件）":"");
  }
  async function sync(receive = false) {
   if (!active || !connected || !navigator.onLine || syncing || (!receive && !store.read().pending.some(op => !op.held))) return;
   syncing = true;
   problem = "";
   try {
    updateStatus();
    await synchronize(store,transport,{receive});
   } catch (error) {
    if (!active) return;
    if (error.status===401 || error.status===403 || error.code==="account_mismatch") {
     rejectSession();
     return;
    }
    if (error instanceof TypeError || error.name==="TimeoutError") connected = false;
    else problem = "同期を完了できませんでした";
   } finally {
    syncing = false;
    updateStatus();
   }
  }
  const sendPending = () => { void sync(); };
  function onOffline() {
   connected = false;
   updateStatus();
  }
  async function revalidate() {
   if (!active||verifying||!navigator.onLine) return;
   verifying = true;
   try {
    const current = await session(fetcher);
    if (!active) return;
    if (current?.id!==user.id||current.role!==user.role||current.must_change_password) {
     rejectSession();
     return;
    }
    connected = navigator.onLine;
    updateStatus();
    sendPending();
   } catch {
    onOffline();
   } finally {
    verifying = false;
   }
  }
  refresh.addEventListener("click",event => {
   if (active && !connected) {
    event.preventDefault();
    alert("通信が復旧するまで、開いている画面で日報を保存できます。");
    return;
   }
   if (active && !app.hidden && !confirm("最新データを読み込みます。入力途中の内容は保存されません。続けますか？")) {
    event.preventDefault();
   }
  });
  window.addEventListener("offline",onOffline);
  window.addEventListener("online",revalidate);
  document.addEventListener("visibilitychange",revalidate);
  const retry = setInterval(revalidate,15000);
  try {
   // Receive only before the legacy UI loads its in-memory snapshot.
   await sync(true);
   guard();
   const facade = legacyStorage({storage:accountStorage, owner:user.id, employee:user.display_name,
    onSaved:() => { updateStatus(); sendPending(); }});
   const guarded = Object.fromEntries(Object.entries(facade).map(([name, action]) => [
    name, (...args) => { guard(); return action(...args); }
   ]));
   Object.defineProperty(window, "nippoPreview", {
    value:Object.freeze({storage:Object.freeze(guarded), owner:user.id, isAdmin:user.role==="admin", specFetch:fetcher, setupMigration:setupLegacyMigration, testAccount:["testadmin","testuser","testuser2"].includes(user.login_id)})
   });
   await loadScript("./legacy-ui.js");
   guard();
   if (!window.nippoSaveBlob) throw Error("日報画面を初期化できませんでした。");
   await loadScript("./shared-spec.js");
   await loadScript("./export-v16.js");
   await loadScript("./import-v9.js");
   await loadScript("./rich-work.js");
   guard();
   if (user.role==="admin") {
    clearUsers = setupAdminUsers(fetcher);
    clearReports = setupAdminReports({
     actor:user.id,fetcher,exports:window.nippoReportExports,saveBlob:window.nippoSaveBlob,
     async requireAdmin() {
      guard();
      const latest = await session();
      guard();
      if (latest?.id!==user.id || latest.role!=="admin" || latest.must_change_password) {
       close();
       status.textContent = "管理者として再ログインしてください。";
       throw Error("管理者の認証を確認できませんでした。");
      }
     }
    });
   }
   logout.onclick = async () => {
    if (!connected) {
     alert("ログアウトには通信接続が必要です。");
     return;
    }
    const waiting = store.read().pending.length;
    const pendingNote = waiting ? "送信待ちの"+waiting+"件はこの端末に残ります。\n" : "";
    if (!confirm(pendingNote+"入力途中の内容は保存されません。ログアウトしますか？")) return;
    logout.disabled = true;
    try {
     guard();
     const current = await session();
     guard();
     if (current?.id===user.id) {
      const response = await fetcher("/auth/logout",{method:"POST",cache:"no-store",credentials:"same-origin"});
      if (!response.ok||(await response.json()).ok!==true) throw Error("ログアウトできませんでした。");
     }
     // Keep the account envelope and its durable sync queue for the next login.
     try { window.localStorage.removeItem("nippo-v18-test-offline-user"); } catch {}
     close();
     location.replace("/?next=/app-preview/");
    } catch {
     if (active) alert("ログアウトを確認できませんでした。通信を確認し、もう一度お試しください。");
    } finally {
     logout.disabled = false;
    }
   };
   logout.hidden = false;
   updateStatus();
   navigation.hidden = false;
   app.hidden = false;
   await lifetime;
  } finally {
   close();
   clearInterval(retry);
   window.removeEventListener("offline",onOffline);
   window.removeEventListener("online",revalidate);
   document.removeEventListener("visibilitychange", revalidate);
  }
 });
}

start().catch(error => { status.textContent = error.message; });

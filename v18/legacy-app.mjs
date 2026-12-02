import {offlineKey,readOfflineAccess,rememberOfflineAccess,forgetOfflineAccess,prepareOfflineShell} from "./offline-access.mjs";
import {accountStore} from "./account-store.mjs";
import {cloudTransport,synchronize} from "./cloud-transport.mjs";
import {legacyStorage} from "./legacy-storage.mjs";

import {setupAdminUsers} from "./admin-users.mjs";
import {confirmReportPackage,exportReportPackage,reportMonthValid,reportPackageMessage} from "./report-package.mjs";
import {setupAdminReports} from "./admin-reports.mjs";
import {setupLegacyMigration} from "./legacy-migration-ui.mjs";

const status = document.getElementById("v18-storage-status");
const boot = document.getElementById("v18-boot");
const reopen = document.getElementById("v18-reopen");
const accountStatus = document.getElementById("v18-account-status");
const settingsControls = document.getElementById("v18-settings-controls");
const adminCSV = document.getElementById("v18-admin-csv");
const app = document.querySelector("main");
const navigation = document.querySelector(".appTop");
const refresh = document.getElementById("v18-login");
const logout = document.getElementById("v18-logout");
const offlineButton = document.getElementById("v18-offline");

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
 const local = window.localStorage;
 const offlineStart = !navigator.onLine;
 const user = offlineStart ? readOfflineAccess(local) : await session();
 if (!user || user.must_change_password) {
  if (offlineStart) {
   status.textContent = "オフライン起動の準備期限が切れています。通信を復旧して開き直してください。";
   return;
  }
  forgetOfflineAccess(local);
  location.replace("/?next=/app-preview/");
  return;
 }
 const previous = readOfflineAccess(local);
 if (previous && previous.id!==user.id) forgetOfflineAccess(local);
 if (!navigator.locks) throw Error("このブラウザーでは安全に保存するためのロックを利用できません。");
 await navigator.locks.request("nippo-v18-legacy-app:" + user.id, {ifAvailable:true}, async lock => {
  if (!lock) throw Error("同じ社員の日報が別のタブで開いています。閉じてから再読み込みしてください。");
  const current = offlineStart ? readOfflineAccess(local) : await session();
  if (current?.id !== user.id || current.role!==user.role || current.must_change_password) {
   forgetOfflineAccess(local);
   throw Error("再ログインしてください。");
  }
  let offlineOnly = offlineStart;
  const canOpenOffline = () => {
   const access=readOfflineAccess(local);
   return access?.id===user.id&&access.role===user.role;
  };
  function forgetOwnOfflineAccess() {
   if (canOpenOffline()) forgetOfflineAccess(local);
  }
  function renewOfflineAccess() {
   if (canOpenOffline()) {
    try{rememberOfflineAccess(local,user);}catch{}
   }
  }
  if (!offlineOnly) renewOfflineAccess();

  let active = true;
  const controller = new AbortController();
  const guard = () => {
   if (!active||(offlineOnly&&!canOpenOffline())) throw Error("通信を復旧して再ログインしてください。");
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
  const review = document.createElement("button");
  review.type = "button";
  review.className = "btn alt";
  review.textContent = "同期の競合を確認";
  review.hidden = true;
  settingsControls.append(review);
  const conflictDialog = document.createElement("dialog");
  document.body.append(conflictDialog);
  const close = () => {
   if (conflictDialog.open) conflictDialog.close();
   review.hidden = true;
   boot.hidden = false;
   reopen.hidden = false;
   clearReports?.();
   clearUsers?.();
   active = false;
   controller.abort();
   logout.hidden = true;
   offlineButton.hidden = true;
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
  let connected = !offlineStart&&navigator.onLine, syncing = false, problem = "";
  let verifying = false, refreshCompletion;
  function rejectSession() {
   forgetOwnOfflineAccess();
   close();
   status.textContent = "ログイン状態が変更されました。日報画面を開き直してください。";
  }
  function updateStatus() {
   if (!active) return;
   offlineButton.textContent = canOpenOffline()?"オフライン起動を解除":"オフライン起動を準備";
   const {pending} = store.read();
   const held = pending.filter(op => op.held).length;
   review.hidden = !held || app.hidden;
   review.disabled = !connected || syncing;
   adminCSV.hidden = !(connected&&!offlineOnly&&user.role==="admin");
   accountStatus.textContent = user.display_name + " ／ " + (!connected?"オフライン・端末保存":syncing?"同期中":problem||"端末保存") +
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
    if (error instanceof TypeError || error.name==="TimeoutError") onOffline();
    else problem = "同期を完了できませんでした";
   } finally {
    syncing = false;
    updateStatus();
    void refreshCompletion?.();
   }
  }
  const sendPending = () => { void sync(); };
  function conflictPayload(data, op) {
   if (op.kind==="word_page") {
    return Object.entries(data.wordPages??{}).find(([key])=>key.replace("::","_")===op.item_id)?.[1];
   }
   return data[op.kind==="site"?"sites":"records"].find(item=>item.id===op.item_id);
  }
  function conflictButton(label,action) {
   const button=document.createElement("button");
   button.type="button";
   button.className="btn alt";
   button.textContent=label;
   button.onclick=action;
   return button;
  }
  async function inspectConflict(selection) {
   if (!active || syncing || !connected || !navigator.onLine) return;
   const state=store.read();
   const op=state.pending.find(item=>item.held&&(!selection||item.operation_id===selection.id));
   if (!op) return;
   let replay=false;
   syncing=true;
   updateStatus();
   try {
    await transport.verify(user.id);
    const rows=await transport.list();
    await transport.verify(user.id);
    guard();
    if (selection&&!conflictDialog.open) return;
    const latest=store.read();
    const remote=rows.find(item=>item.kind===op.kind&&item.item_id===op.item_id);
    if (!remote) throw Error("クラウド側の記録を確認できませんでした。");
    const local=conflictPayload(latest.data,op);
    const stamp=JSON.stringify({remote,local});
    if (selection&&selection.stamp===stamp) {
     store.resolveRejected(op.operation_id,remote,selection.choice);
     conflictDialog.close();
     if (selection.choice==="remote") {
      close();
      location.reload();
      return;
     }
     replay=true;
    } else {
     const heading=document.createElement("h2");
     heading.textContent="同期の競合";
     const note=document.createElement("p");
     note.textContent=selection?"内容が変わりました。もう一度確認してください。":
      "端末とクラウドの内容を確認してください。クラウド版を使うと画面を再読み込みします。入力途中の内容は先に保存してください。";
     const label={site:"物件",record:"日報",word_page:"Wordページ"}[op.kind];
     const compare=document.createElement("pre");
     compare.style.whiteSpace="pre-wrap";
     compare.textContent=label+"（"+op.item_id+"）\n\n端末\n"+(local?JSON.stringify(local,null,2):"削除済み")+
      "\n\nクラウド\n"+(!remote.deleted?JSON.stringify(remote.payload,null,2):"削除済み");
     const choose=choice=>()=>inspectConflict({id:op.operation_id,stamp,choice});
     const keep=conflictButton("端末版を送信",choose("local"));
     keep.disabled=Boolean(remote.deleted&&local&&op.kind!=="word_page");
     conflictDialog.replaceChildren(heading,note,compare,keep,
      conflictButton("クラウド版を使う",choose("remote")),
      conflictButton("保留のまま閉じる",()=>conflictDialog.close()));
     if (!conflictDialog.open) conflictDialog.showModal();
    }
   } catch(error) {
    if (active) {
     if (error.status===401||error.status===403||error.code==="account_mismatch") rejectSession();
     else alert("競合を処理できませんでした。端末の保存済みデータは保持されています。\n"+error.message);
    }
   } finally {
    syncing=false;
    updateStatus();
   }
   if (replay) sendPending();
  }
  review.onclick=()=>inspectConflict();
  function notifySpecAccess() {
   if (window.nippoPreview) window.dispatchEvent(new Event("nippo-spec-access"));
  }
  function onOffline() {
   const changed = connected;
   connected = false;
   if (changed) notifySpecAccess();
   updateStatus();
  }
  async function revalidate() {
   if (!active||verifying) return;
   if (!navigator.onLine) {
    if (offlineOnly&&!canOpenOffline()) rejectSession();
    return;
   }
   verifying = true;
   try {
    const current = await session(fetcher);
    if (!active) return;
    if (current?.id!==user.id||current.role!==user.role||current.must_change_password) {
     rejectSession();
     return;
    }
    const reconnected = !connected;
    offlineOnly = false;
    renewOfflineAccess();
    offlineButton.hidden = false;
    connected = navigator.onLine;
    if (reconnected&&connected) notifySpecAccess();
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
  const offAccessChanged = event => {
   if ((event.key===offlineKey||event.key===null)&&offlineOnly&&!canOpenOffline()) rejectSession();
  };
  window.addEventListener("storage",offAccessChanged);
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
    value:Object.freeze({storage:Object.freeze(guarded), owner:user.id, get isAdmin(){return active&&connected&&!offlineOnly&&user.role==="admin";}, specFetch:fetcher, setupMigration:setupLegacyMigration})
   });
   await loadScript("./legacy-ui.js");
   guard();
   if (!window.nippoSaveBlob) throw Error("日報画面を初期化できませんでした。");
   await loadScript("./shared-spec.js");
   await loadScript("./export-v16.js");
   await loadScript("./import-v9.js");
   await loadScript("./rich-work.js");
   guard();
   const packageButton = document.getElementById("ownReportPackage");
   const packageStatus = document.getElementById("ownReportPackageStatus");
   packageButton.onclick = async () => {
    const month = document.getElementById("cutoff").value;
    if (!reportMonthValid(month)) {
     packageStatus.textContent = "締め月を選択してください。";
     return;
    }
    if (!confirmReportPackage(month)) return;
    packageButton.disabled = true;
    packageStatus.textContent = "帳票を作成しています。";
    try {
     const {data} = store.read();
     const account = {data,wordPages:data.wordPages??{},employee:user.display_name};
     const result = await exportReportPackage({
      exports:window.nippoReportExports,month,accounts:[account],Zip:window.JSZip,
      saveBlob(blob,name) { guard(); return window.nippoSaveBlob(blob,name); }
     });
     if (active) packageStatus.textContent = reportPackageMessage(result);
    } catch(error) {
     if (active) packageStatus.textContent = "帳票を出力できませんでした。"+error.message;
    } finally {
     packageButton.disabled = false;
    }
   };
   if (user.role!=="admin") {
    const completionPanel = document.getElementById("monthCompletion");
    const completionStatus = document.getElementById("monthCompletionStatus");
    const completeButton = document.getElementById("monthComplete");
    const cutoff = document.getElementById("cutoff");
    let completionRequest = 0, submittingCompletion = false;
    const exportTab = document.getElementById("export");
    const banner = document.getElementById("monthCompletionLink");
    const reopenMonth = document.getElementById("reopenMonth");
    const decision = document.getElementById("monthDecision");
    const entry = document.getElementById("entry");
    const japanDate = new Intl.DateTimeFormat("sv-SE",{timeZone:"Asia/Tokyo",year:"numeric",month:"2-digit",day:"2-digit"});
    let reminderRequest = 0, completedAt = null;
    async function refreshReminder() {
     const request = ++reminderRequest;
     const today = japanDate.format(new Date());
     if (!active||!connected||offlineOnly||entry.classList.contains("hidden")||!today.endsWith("-20")) {
      banner.hidden = true;
      return;
     }
     try {
      const response = await fetcher("/preview-sync/month-completion?month="+today.slice(0,7),{cache:"no-store"});
      if (!response.ok) throw Error();
      const {state} = await response.json();
      if (request===reminderRequest&&active) banner.hidden = !["waiting","changed"].includes(state)||today!==japanDate.format(new Date());
     } catch {
      if (request===reminderRequest) banner.hidden = true;
     }
    }
    function ask(text) {
     document.getElementById("monthQuestion").textContent = text;
     decision.returnValue = "no";
     return new Promise(resolve=>{
      decision.addEventListener("close",()=>resolve(decision.returnValue==="yes"),{once:true});
      decision.showModal();
     });
    }
    refreshCompletion = async () => {
     void refreshReminder();
     const request = ++completionRequest;
     if (!active||exportTab.classList.contains("hidden")||submittingCompletion) return;
     reopenMonth.hidden = true;
     completedAt = null;
     completeButton.disabled = true;
     completeButton.textContent = "入力完了を報告する";
     if (!connected||offlineOnly) {
      completionStatus.textContent = "入力完了の確認には通信接続が必要です。";
      return;
     }
     if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(cutoff.value)||cutoff.value<"2019-01") {
      completionStatus.textContent = "締め月を選択してください。";
      return;
     }
     const month = cutoff.value;
     const [year,number] = month.split("-");
     const label = year+"年"+Number(number)+"月分";
     completeButton.textContent = label+"の入力完了を報告する";
     completionStatus.textContent = "報告状況を確認しています。";
     try {
      const response = await fetcher("/preview-sync/month-completion?month="+month,{cache:"no-store"});
      if (!response.ok) throw Error();
      const result = await response.json();
      if (request!==completionRequest||!active||month!==cutoff.value) return;
      completedAt = result.completedAt;
      reopenMonth.hidden = completedAt==null;
      const pending = store.read().pending.length;
      const reported = result.state==="complete"&&!pending;
      if (reported) completeButton.textContent = label+"は報告済み";
      else if (result.state==="changed") completeButton.textContent = label+"の入力完了を再報告する";
      completionStatus.textContent = pending?"未同期の変更があります。":
       result.state==="changed"?"前回の報告後に日報が変更されています。":
       reported?"管理者の一覧に入力完了と表示されています。":"管理者への報告はまだです。";
      completeButton.disabled = reported;
     } catch {
      if (request===completionRequest&&active) completionStatus.textContent = "入力状況を取得できませんでした。開き直して再試行してください。";
     }
    };
    const tabObserver = new MutationObserver(refreshCompletion);
    tabObserver.observe(exportTab,{attributes:true,attributeFilter:["class"]});
    const reminderTimer = setInterval(refreshReminder,60000);
    document.addEventListener("visibilitychange",refreshReminder,{signal:controller.signal});
    controller.signal.addEventListener("abort",()=>{
     tabObserver.disconnect();
     clearInterval(reminderTimer);
     if (decision.open) decision.close("no");
    },{once:true});
    document.getElementById("openMonthCompletion").onclick = () => {
     const today = japanDate.format(new Date());
     if (!today.endsWith("-20")) { banner.hidden = true; return; }
     cutoff.value = today.slice(0,7);
     cutoff.dispatchEvent(new Event("change",{bubbles:true}));
     document.querySelector('nav button[data-tab="export"]').click();
     cutoff.scrollIntoView({block:"center"});
    };
    cutoff.addEventListener("change",refreshCompletion);
    window.addEventListener("nippo-spec-access",refreshCompletion,{signal:controller.signal});
    async function changeCompletion(reopen) {
     if (!active||!connected||offlineOnly||submittingCompletion) return;
     const month = cutoff.value;
     const [from,to] = window.nippoReportExports.period(month);
     const version = completedAt;
     const label = month.slice(0,4)+"年"+Number(month.slice(5))+"月分";
     if (!await ask(reopen?label+"の完了報告を取り消して、確認待ちに戻しますか？":
      label+"（"+from+"〜"+to+"）の日報の入力は完了しましたか？")) return;
     if (!active||month!==cutoff.value||!connected||submittingCompletion) return;
     submittingCompletion = true;
     completionRequest++;
     completeButton.disabled = true;
     reopenMonth.disabled = true;
     completionStatus.textContent = reopen?"報告を取り消しています。":"同期を確認しています。";
     let errorMessage;
     try {
      if (reopen) {
       const response = await fetcher("/preview-sync/month-completion?month="+month,{
        method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({action:"reopen",completedAt:version})
       });
       if (!response.ok) throw Error("完了報告を取り消せませんでした。現在の報告状況を確認してください。");
       return;
      }
      if (!syncing) await sync();
      guard();
      const {pending,base} = store.read();
      if (syncing||pending.length) throw Error("送信待ちや競合を解消してから、もう一度押してください。");
      const revisions = base.filter(row=>row.kind==="record"&&!row.deleted&&row.payload?.date>=from&&row.payload?.date<=to)
       .map(row=>[row.item_id,row.revision])
       .sort(([a],[b])=>a<b?-1:a>b?1:0);
      const bytes = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(JSON.stringify(revisions)));
      guard();
      if (month!==cutoff.value||store.read().pending.length) throw Error("選択月または同期状況が変わりました。もう一度確認してください。");
      const snapshot = Array.from(new Uint8Array(bytes),byte=>byte.toString(16).padStart(2,"0")).join("");
      const response = await fetcher("/preview-sync/month-completion?month="+month,{
       method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify({snapshot})
      });
      if (response.status===409) throw Error("別の端末で日報が変更されています。設定の「最新データを取得」から読み込み直してください。");
      if (!response.ok) throw Error("入力完了を登録できませんでした。通信を確認して再試行してください。");
     } catch(error) {
      errorMessage = error.message;
     } finally {
      submittingCompletion = false;
      reopenMonth.disabled = false;
      await refreshCompletion();
      if (errorMessage&&active&&month===cutoff.value&&!exportTab.classList.contains("hidden")) completionStatus.textContent = errorMessage;
     }
    }
    completeButton.onclick = ()=>changeCompletion(false);
    reopenMonth.onclick = ()=>changeCompletion(true);
    completionPanel.hidden = false;
    void refreshCompletion();
   }
   if (!offlineStart&&user.role==="admin") {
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
     forgetOwnOfflineAccess();
     try { window.localStorage.removeItem("nippo-v18-test-offline-user"); } catch {}
     close();
     location.replace("/?next=/app-preview/");
    } catch {
     if (active) alert("ログアウトを確認できませんでした。通信を確認し、もう一度お試しください。");
    } finally {
     logout.disabled = false;
    }
   };
   offlineButton.hidden = offlineOnly;
   offlineButton.onclick = async () => {
    if (canOpenOffline()) {
     forgetOfflineAccess(local);
     updateStatus();
     return;
    }
    if (!connected) { alert("準備には通信接続が必要です。"); return; }
    if (!confirm("この端末で、最後のオンライン認証から24時間以内はオフライン起動できます。共用端末では有効にしないでください。準備しますか？")) return;
    offlineButton.disabled = true;
    try {
     await prepareOfflineShell();
     guard();
     const latest=await session(fetcher);
     guard();
     if (latest?.id!==user.id||latest.role!==user.role||latest.must_change_password) { rejectSession(); return; }
     rememberOfflineAccess(local,user);
     updateStatus();
     alert("オフライン起動を準備しました。");
    } catch(error) {
     if (active) alert(error.message);
    } finally {
     offlineButton.disabled = false;
    }
   };
   logout.hidden = false;
   navigation.hidden = false;
   app.hidden = false;
   boot.hidden = true;
   updateStatus();
   await lifetime;
  } finally {
   close();
   clearInterval(retry);
   window.removeEventListener("storage",offAccessChanged);
   window.removeEventListener("offline",onOffline);
   window.removeEventListener("online",revalidate);
   document.removeEventListener("visibilitychange", revalidate);
  }
 });
}

start().catch(error => { status.textContent = error.message; reopen.hidden = false; });

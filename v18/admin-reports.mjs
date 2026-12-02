import {cloudTransport} from "./cloud-transport.mjs";
import {confirmReportPackage,exportReport,exportReportPackage,reportMonthValid,reportPackageMessage} from "./report-package.mjs";

const testLogins = new Set(["testadmin","testuser","testuser2"]);

export function setupAdminReports({actor, fetcher, requireAdmin, exports, saveBlob}) {
 const element = id => document.getElementById(id);
 const panel = element("adminReports"), picker = element("reportEmployee");
 const month = element("reportMonth"), status = element("reportStatus");
 const completionLoad = element("reportCompletionLoad"), completionStatus = element("reportCompletionStatus");
 const completionRows = element("reportCompletionRows");
 const outputs = {
  reportPackage:"package", reportAll:"all",
  reportExcel:"excel", reportActive:"active", reportClosed:"closed"
 };
 let users = [], generation = 0, completionGeneration = 0, exporting = false;
 month.value = element("cutoff").value;

 function updateControls() {
  const disabled = !users.length||exporting;
  picker.disabled = month.disabled = disabled;
  for (const id of Object.keys(outputs)) element(id).disabled = disabled;
 }

 function clearCompletion() {
  completionGeneration++;
  completionStatus.textContent = "";
  completionRows.replaceChildren();
 }

 async function loadCompletion() {
  clearCompletion();
  const request = completionGeneration;
  if (!panel.open) return;
  if (!reportMonthValid(month.value)) {
   completionStatus.textContent = "締め月を選択してください。";
   return;
  }
  completionStatus.textContent = "入力状況を読み込んでいます。";
  try {
   const response = await fetcher("/admin/month-completion?month="+month.value,{cache:"no-store"});
   if (!response.ok) throw Error("入力状況を取得できませんでした。");
   const {employees} = await response.json();
   await requireAdmin();
   if (request!==completionGeneration||!panel.open) return;
   const labels = {waiting:"確認待ち", complete:"入力完了", changed:"変更あり・再確認待ち"};
   completionStatus.textContent = employees.length
    ? "入力完了 "+employees.filter(person=>person.state==="complete").length+" / "+employees.length+"人"
    : "入力確認の対象となる社員がいません。";
   completionRows.replaceChildren(...employees.map(person=>{
    const row = document.createElement("li");
    row.textContent = person.name+" ／ "+labels[person.state];
    return row;
   }));
  } catch(error) {
   if (request===completionGeneration&&panel.open) completionStatus.textContent = error.message;
  }
 }

 function clear() {
  generation++;
  users = [];
  picker.replaceChildren();
  status.textContent = "";
  updateControls();
  clearCompletion();
 }

 completionLoad.onclick = loadCompletion;
 month.addEventListener("change",()=>{ status.textContent=""; void loadCompletion(); });
 picker.onchange = () => { status.textContent=""; };
 panel.ontoggle = async () => {
  clear();
  if (!panel.open) return;
  void loadCompletion();
  const request = generation;
  status.textContent = "社員一覧を読み込んでいます。";
  try {
   const response = await fetcher("/admin/users",{cache:"no-store"});
   if (!response.ok) throw Error("社員一覧を取得できませんでした。");
   const result = await response.json();
   await requireAdmin();
   if (request!==generation||!panel.open) return;
   users = result.users;
   picker.replaceChildren(...users.map(user=>{
    const option = document.createElement("option");
    option.value = user.id;
    option.textContent = user.display_name+"（"+user.login_id+"）"+(user.id===actor?"・本人":user.active?"":"・停止中");
    return option;
   }));
   updateControls();
   status.textContent = users.length?"":"出力対象の社員がいません。";
  } catch(error) {
   if (request===generation) status.textContent = error.message;
  }
 };

 async function loadAccount(user) {
  const items = (await cloudTransport(fetcher,{prefix:"/preview-sync",owner:user.id}).list()).filter(item=>!item.deleted);
  return {
   employee:user.display_name, login:user.login_id, testAccount:testLogins.has(user.login_id),
   data:{
    sites:items.filter(item=>item.kind==="site").map(item=>item.payload),
    records:items.filter(item=>item.kind==="record").map(item=>item.payload)
   },
   wordPages:Object.fromEntries(items.filter(item=>item.kind==="word_page").map(({payload:{key,date,ids}})=>[key,{date,ids}]))
  };
 }

 async function run(kind) {
  if (exporting||!panel.open) return;
  const cutoffMonth = month.value;
  const user = users.find(entry=>entry.id===picker.value);
  if (!user||!reportMonthValid(cutoffMonth)) {
   status.textContent = "社員と締め月を選択してください。";
   return;
  }
  // Historical data remains available for disabled accounts through individual export.
  const targets = kind==="all"?users.filter(entry=>entry.active):[user];
  const packageMode = kind==="all"||kind==="package";
  if (packageMode&&!confirmReportPackage(cutoffMonth)) return;
  const request = generation;
  const current = () => request===generation&&panel.open;
  const authorizedSave = async (blob,name) => {
   await requireAdmin();
   return current()&&saveBlob(blob,name);
  };
  exporting = true;
  updateControls();
  status.textContent = "帳票を作成しています。";
  try {
   await requireAdmin();
   if (!current()) return;
   const accounts = await Promise.all(targets.map(async target=>{
    try { return await loadAccount(target); }
    catch (error) { throw Error(target.display_name+"の同期データを取得できませんでした。"+error.message); }
   }));
   if (!current()) return;
   if (packageMode) {
    const result = await exportReportPackage({exports,month:cutoffMonth,accounts,Zip:window.JSZip,saveBlob:authorizedSave});
    if (current()) status.textContent = reportPackageMessage(result);
   } else {
    const hasData = await exportReport({exports,month:cutoffMonth,account:accounts[0],kind,saveBlob:authorizedSave});
    if (current()) status.textContent = hasData?"":"選択月に出力できる帳票がありません。";
   }
  } catch(error) {
   if (current()) status.textContent = "帳票を出力できませんでした。"+error.message;
  } finally {
   exporting = false;
   updateControls();
  }
 }

 for (const [id,kind] of Object.entries(outputs)) element(id).onclick = ()=>run(kind);
 panel.hidden = false;
 return clear;
}

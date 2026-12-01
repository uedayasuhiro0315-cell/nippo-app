import {cloudTransport} from "./cloud-transport.mjs";

const testLogins = new Set(["testadmin","testuser","testuser2"]);

export function setupAdminReports({actor, fetcher, requireAdmin, exports, saveBlob}) {
 const element = id => document.getElementById(id);
 const panel = element("adminReports"), picker = element("reportEmployee");
 const month = element("reportMonth"), load = element("reportLoad");
 const word = element("reportWord"), excel = element("reportExcel");
 const rows = element("reportRows"), status = element("reportStatus");
 let selected, users = [], generation = 0, exporting = false;
 month.value = element("cutoff").value;

 function clear() {
  generation++;
  selected = undefined;
  rows.replaceChildren();
  word.disabled = excel.disabled = true;
 }
 function render(data) {
  for (const row of data.records) {
   const node = document.createElement("article");
   node.className = "item";
   const heading = document.createElement("strong");
   heading.textContent = row.date+" ／ "+row.site;
   const details = document.createElement("p");
   const time = n => String(Math.floor(n/60)).padStart(2,"0")+":"+String(n%60).padStart(2,"0");
   details.textContent = time(row.start)+"〜"+time(row.end)+" ／ 休憩 "+
    (row.breakMin==null?"不明":row.breakMin+"分")+" ／ "+(row.workers??[]).join("・");
   const work = document.createElement("p");
   work.textContent = row.work??"";
   work.style.whiteSpace = "pre-wrap";
   node.append(heading,details,work);
   rows.append(node);
  }
 }
 picker.onchange = month.onchange = () => {
  clear();
  status.textContent = "社員と締め月を選び、日報を表示してください。";
 };
 panel.ontoggle = async () => {
  clear();
  if (!panel.open) return;
  const request = generation;
  picker.disabled = month.disabled = load.disabled = true;
  status.textContent = "社員一覧を読み込んでいます。";
  try {
   const response = await fetcher("/admin/users",{cache:"no-store"});
   if (!response.ok) throw Error("社員一覧を取得できませんでした。");
   const result = await response.json();
   await requireAdmin();
   if (request!==generation) return;
   users = result.users.filter(user=>user.id!==actor);
   picker.replaceChildren(...users.map(user => {
    const option = document.createElement("option");
    option.value = user.id;
    option.textContent = user.display_name+"（"+user.login_id+"）"+(user.active?"":"・停止中");
    return option;
   }));
   picker.disabled = month.disabled = load.disabled = users.length===0;
   status.textContent = users.length?"社員と締め月を選び、日報を表示してください。":"閲覧対象の社員がいません。";
  } catch(error) {
   if (request===generation) status.textContent = error.message;
  }
 };
 load.onclick = async () => {
  clear();
  const request = generation;
  const user = users.find(entry=>entry.id===picker.value);
  const cutoffMonth = month.value;
  if (!user||!/^\d{4}-(0[1-9]|1[0-2])$/.test(cutoffMonth)||Number(cutoffMonth.slice(0,4))<2019) {
   status.textContent = "社員と締め月を指定してください。";
   return;
  }
  status.textContent = "クラウドから日報を読み込んでいます。";
  try {
   const transport = cloudTransport(fetcher,{prefix:"/preview-sync",owner:user.id});
   const items = (await transport.list()).filter(item=>!item.deleted);
   await requireAdmin();
   if (request!==generation || !panel.open) return;
   const [from,to] = exports.period(cutoffMonth);
   const records = items.filter(item=>item.kind==="record").map(item=>item.payload)
    .filter(row=>row.date>=from&&row.date<=to)
    .sort((a,b)=>a.date.localeCompare(b.date)||a.start-b.start);
   const siteIds = new Set(records.map(row=>row.siteId));
   const sites = items.filter(item=>item.kind==="site"&&siteIds.has(item.item_id)).map(item=>item.payload);
   if (sites.length!==siteIds.size) throw Error("物件情報が同期中です。時間をおいて再読み込みしてください。");
   const data = {sites,records};
   selected = {user,cutoffMonth,data};
   render(data);
   const monthlyCount = records.filter(row=>row.workers?.includes(user.display_name)).length;
   status.textContent = user.display_name+" ／ "+from+"〜"+to+" ／ 日報 "+records.length+
    "件（Excel集計対象 "+monthlyCount+"件）";
   word.disabled = !records.length;
   excel.disabled = !monthlyCount;
  } catch(error) {
   if (request===generation) status.textContent = error.message;
  }
 };
 async function exportSelected(format) {
  if (!selected||exporting) return;
  const snapshot = selected;
  const values = {
   "nippo.v2.data":JSON.stringify(snapshot.data),
   "nippo.v15.myEmployee":snapshot.user.display_name,
   "nippo.v13.wordPageHeaders":"{}"
  };
  exporting = true;
  try {
   await requireAdmin();
   if (selected!==snapshot || !panel.open) return;
   const report = exports.createExporter({
    storage:{getItem:key=>values[key]??null},
    getMonth:()=>snapshot.cutoffMonth,
    testAccount:testLogins.has(snapshot.user.login_id),
    readOnly:true,
    async saveBlob(blob,name) {
     await requireAdmin();
     if (selected!==snapshot || !panel.open) return false;
     return saveBlob(blob,name);
    }
   });
   if (format==="word") await report.word(null);
   else await report.excel();
  } catch(error) {
   alert("帳票を出力できません："+error.message);
  } finally {
   exporting = false;
  }
 }
 word.onclick = () => exportSelected("word");
 excel.onclick = () => exportSelected("excel");
 panel.hidden = false;
 return clear;
}

import {cloudTransport} from "./cloud-transport.mjs";

const testLogins = new Set(["testadmin","testuser","testuser2"]);

export function setupAdminReports({actor, fetcher, requireAdmin, exports, saveBlob}) {
 const element = id => document.getElementById(id);
 const panel = element("adminReports"), picker = element("reportEmployee");
 const mode = element("reportMode"), hint = element("reportWordHint");
 const month = element("reportMonth"), load = element("reportLoad");
 const word = element("reportWord"), excel = element("reportExcel");
 const rows = element("reportRows"), status = element("reportStatus");
 const completionLoad = element("reportCompletionLoad"), completionStatus = element("reportCompletionStatus");
 const completionRows = element("reportCompletionRows");
 let selected, users = [], generation = 0, exporting = false, completionGeneration = 0;
 month.value = element("cutoff").value;

 function clear() {
  generation++;
  selected = undefined;
  rows.replaceChildren();
  word.disabled = excel.disabled = true;
 }
 function render(data,host=rows) {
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
   host.append(node);
  }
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
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month.value)||month.value<"2019-01") {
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
   completionStatus.textContent = "入力完了 "+employees.filter(person=>person.state==="complete").length+" / "+employees.length+"人";
   completionRows.replaceChildren(...employees.map(person=>{
    const row = document.createElement("li");
    row.textContent = person.name+" ／ "+labels[person.state];
    return row;
   }));
  } catch(error) {
   if (request===completionGeneration&&panel.open) completionStatus.textContent = error.message;
  }
 }
 completionLoad.onclick = loadCompletion;
 month.addEventListener("change",loadCompletion);
 picker.onchange = month.onchange = mode.onchange = () => {
  const submitted=mode.value==="submitted";
  excel.hidden=mode.value!=="monthly";
  word.textContent=submitted?"提出月分をまとめてWord出力":"選択月のWord日報";
  hint.textContent=submitted?"提出月に含まれる物件の全履歴を出力します。":"Wordのページ番号と日付は選択月の記録から作成します。";
  clear();
  status.textContent = "社員と締め月を選び、日報を表示してください。";
 };
 panel.ontoggle = async () => {
  clear();
  clearCompletion();
  if (!panel.open) return;
  void loadCompletion();
  const request = generation;
  picker.disabled = month.disabled = load.disabled = true;
  status.textContent = "社員一覧を読み込んでいます。";
  try {
   const response = await fetcher("/admin/users",{cache:"no-store"});
   if (!response.ok) throw Error("社員一覧を取得できませんでした。");
   const result = await response.json();
   await requireAdmin();
   if (request!==generation) return;
   users = result.users;
   picker.replaceChildren(...users.map(user => {
    const option = document.createElement("option");
    option.value = user.id;
    option.textContent = user.display_name+"（"+user.login_id+"）"+(user.id===actor?"・本人":user.active?"":"・停止中");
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
  const submitted = mode.value==="submitted";
  const activeOnly = mode.value==="active";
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
   const submittedIds = new Set(items.filter(({kind,payload})=>kind==="site"&&payload.status==="archived"&&payload.archivedMonth===cutoffMonth).map(item=>item.item_id));
   const activeIds=new Set(items.filter(item=>item.kind==="site"&&item.payload.status==="active").map(item=>item.item_id));
   const records = items.filter(item=>item.kind==="record").map(item=>item.payload)
    .filter(row=>submitted?submittedIds.has(row.siteId):row.date>=from&&row.date<=to&&(!activeOnly||activeIds.has(row.siteId)))
    .sort((a,b)=>a.date.localeCompare(b.date)||a.start-b.start);
   const siteIds = new Set(records.map(row=>row.siteId));
   const sites = items.filter(item=>item.kind==="site"&&(submitted?submittedIds:siteIds).has(item.item_id)).map(item=>item.payload);
   if (!submitted&&sites.length!==siteIds.size) throw Error("物件情報が同期中です。時間をおいて再読み込みしてください。");
   const data = {sites,records};
   const wordPages=Object.fromEntries(items.filter(item=>item.kind==="word_page")
    .filter(({payload})=>submittedIds.has(payload.key.split("::")[0]))
    .map(({payload:{key,date,ids}})=>[key,{date,ids}]));
   selected = {user,cutoffMonth,data,submitted,wordPages};
   if(submitted){
    for(const site of sites){
     const group=document.createElement("details");
     group.className="item";
     const title=document.createElement("summary");
     const history=records.filter(row=>row.siteId===site.id);
     title.textContent=site.name+" ／ 日報 "+history.length+"件";
     const exportOne=document.createElement("button");
     exportOne.type="button";
     exportOne.className="btn alt";
     exportOne.textContent="この物件をWord出力";
     exportOne.disabled=!history.length;
     exportOne.onclick=()=>exportSelected("word",site.id);
     group.append(title,exportOne);
     render({records:history},group);
     rows.append(group);
    }
    status.textContent=user.display_name+" ／ 提出月 "+cutoffMonth+" ／ "+sites.length+"物件・日報 "+records.length+"件";
    word.disabled=!records.length;
    return;
   }
   render(data);
   const monthlyCount = records.filter(row=>row.workers?.includes(user.display_name)).length;
   status.textContent = user.display_name+" ／ "+from+"〜"+to+" ／ 日報 "+records.length+
    "件（Excel集計対象 "+monthlyCount+"件）";
   word.disabled = !records.length;
   excel.disabled = activeOnly||!monthlyCount;
  } catch(error) {
   if (request===generation) status.textContent = error.message;
  }
 };
 async function exportSelected(format,siteId) {
  if (!selected||exporting) return;
  const snapshot = selected;
  const values = {
   "nippo.v2.data":JSON.stringify(snapshot.data),
   "nippo.v15.myEmployee":snapshot.user.display_name,
   "nippo.v13.wordPageHeaders":JSON.stringify(snapshot.submitted?snapshot.wordPages:{})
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
   if (format==="word") await report.word(snapshot.submitted?"archived":null,siteId);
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
 return () => { clear(); clearCompletion(); };
}

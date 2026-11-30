import {normalizeBackup,planMigration} from "./legacy-migration.mjs";

export function setupLegacyMigration({storage, employee, migrateSiteIds, beforeSave, onSaved}) {
 const fileInput = document.getElementById("legacyBackupFile");
 const summary = document.getElementById("legacyBackupSummary");
 const commit = document.getElementById("legacyBackupCommit");
 let prepared;
 const pageKey = "nippo.v13.wordPageHeaders";
 function plan(incoming) {
  const data = JSON.parse(storage.getItem("nippo.v2.data"));
  return planMigration({...data,wordPages:JSON.parse(storage.getItem(pageKey))},incoming);
 }
 function line(text) {
  const row = document.createElement("p");
  row.textContent = text;
  summary.append(row);
 }
 function preview(incoming,result) {
  summary.replaceChildren();
  const {added,conflicts} = result;
  line("移行先の社員："+employee);
  line("バックアップ内：物件 "+incoming.sites.length+"件、日報 "+incoming.records.length+
    "件、Wordページ "+Object.keys(incoming.wordPages).length+"件");
  line("追加予定：物件 "+added.sites.length+"件、日報 "+added.records.length+
    "件、Wordページ "+added.wordPages.length+"件");
  for (const issue of conflicts.slice(0,10)) line("既存データと内容が異なります："+issue);
  if (conflicts.length>10) line("ほか "+(conflicts.length-10)+"件の差分があります。");
  for (const site of added.sites.slice(0,10)) line("物件："+site.name);
  if (added.sites.length>10) line("ほか "+(added.sites.length-10)+"物件があります。");
  const time = n => String(Math.floor(n/60)).padStart(2,"0")+":"+String(n%60).padStart(2,"0");
  for (const row of added.records.slice(0,20)) line(row.date+" ／ "+row.site+" ／ "+time(row.start)+
   "〜"+time(row.end)+" ／ 休憩 "+(row.breakMin==null?"不明":row.breakMin+"分"));
  if (added.records.length>20) line("ほか "+(added.records.length-20)+"件の日報があります。");
  for (const [key,page] of added.wordPages.slice(0,10)) line("Wordページ "+key+" ／ "+page.date+" ／ 日報 "+page.ids.length+"件");
  if (added.wordPages.length>10) line("ほか "+(added.wordPages.length-10)+"件のWordページがあります。");
  const hasAdditions = Object.values(added).some(rows=>rows.length);
  if (!hasAdditions&&!conflicts.length) line("追加できる新しい項目はありません。");
  commit.disabled = conflicts.length>0||!hasAdditions;
 }
 fileInput.onchange = async () => {
  prepared = undefined;
  commit.disabled = true;
  const file = fileInput.files[0];
  summary.replaceChildren();
  if (!file) return;
  try {
   if (file.size>5*1024*1024) throw Error("バックアップが5MBを超えています。");
   const incoming = await normalizeBackup(JSON.parse(await file.text()),employee,migrateSiteIds);
   if (fileInput.files[0]!==file) return;
   const result = plan(incoming);
   preview(incoming,result);
   prepared = {incoming,added:JSON.stringify(result.added)};
  } catch(error) {
   if (fileInput.files[0]===file) line("読み込みに失敗しました："+error.message);
  }
 };
 commit.onclick = () => {
  if (!prepared||commit.disabled) return;
  if (prompt("移行先の社員名「"+employee+"」を入力すると、このアカウントに追加して同期します。")!==employee) return;
  try {
   const result = plan(prepared.incoming);
   if (result.conflicts.length||JSON.stringify(result.added)!==prepared.added) {
    preview(prepared.incoming,result);
    prepared.added = JSON.stringify(result.added);
    line("保存内容が変わりました。追加予定を再確認してください。");
    return;
   }
   beforeSave();
   const data = result.data;
   storage.saveSnapshot(data,data.wordPages);
   commit.disabled = true;
   prepared = undefined;
   fileInput.value = "";
   summary.replaceChildren();
   line("端末保存が完了しました。クラウドへの送信状況は画面上部で確認できます。");
   onSaved(data);
  } catch(error) {
   line("処理に失敗しました："+error.message);
  }
 };
}

import {readFileSync} from "node:fs";

const read = name => readFileSync(new URL("../" + name, import.meta.url), "utf8");
function replace(source, pattern, replacement) {
 if (!source.match(pattern)) throw Error("Legacy integration anchor missing: " + pattern);
 return source.replace(pattern, () => replacement);
}

const siteIdMigration = /function migrateSiteIds\(data,oldPageMeta\)\{[\s\S]*?(?=\nfunction migrateStoredIds)/;
export function legacySiteIdConverter() {
 const original=read("index.html").match(siteIdMigration)?.[0];
 if(!original)throw Error("Legacy site ID converter is missing");
 return original
   .replace("data,oldPageMeta","data,oldPageMeta,idForName=newSiteId")
   .replaceAll("site.id=newSiteId()","site.id=idForName(site.name)")
   .replaceAll("id:newSiteId(),name:r.site","id:idForName(r.site),name:r.site")
   .replaceAll("added.id=newSiteId()","added.id=idForName(r.site)");
}

export function legacyAppAssets() {
 const html = read("index.html");
 const parts = html.match(/^([\s\S]+)<script>([\s\S]+?)<\/script>(?:<script src="[^"]+"><\/script>)+<\/body><\/html>\s*$/);
 if (!parts) throw Error("Legacy app script layout changed");
 let [, markup, ui] = parts;
 markup = replace(markup, /<main\b([^>]*)>/, markup.match(/<main\b[^>]*>/)[0].replace("<main", "<main hidden"));
 markup = replace(markup, /<div class="appTop">/, '<div class="appTop" hidden>');
 markup = replace(markup, /<body>/, '<body><div id="v18-boot" class="note"><span id="v18-storage-status" role="status">ログイン状態を確認中…</span><a id="v18-reopen" href="/app-preview/" hidden>日報画面を開き直す</a></div>');
 const specCard=markup.match(/<div class="card"><details id="masterImportDetails">[\s\S]*?<\/details><\/div>/)?.[0];
 if(!specCard)throw Error("Legacy specification panel missing");
 markup=markup.replace(specCard,"");
 markup = replace(markup, /<button[^>]+id="registerNewSite"[^>]*>[^<]*<\/button>/, "");
 markup = replace(markup, /<h3>バックアップデータの取り込み<\/h3>[\s\S]*?<hr>/, "");
 markup = replace(markup, /<h3>CSV出力<\/h3>([\s\S]*?)<hr>/,
  '<details id="v18-admin-csv" class="note" hidden><summary>管理者・CSV出力</summary>'+
  markup.match(/<h3>CSV出力<\/h3>([\s\S]*?)<hr>/)[1]+'</details><hr>');
 markup = replace(markup, /<h3>Word日報・Excel月報[^<]*<\/h3>/, "<h3>Word日報・Excel月報</h3>");
 markup = replace(markup, /<p class="muted">端末の記録だけを使用。[^<]*<\/p>/, "");
 markup = replace(markup, /<p class="muted">Excel月報は登録済みの固定雛形[^<]*<\/p>/,
  '<p class="muted">Excel月報は、ログイン中の社員が作業員に含まれる記録を集計します。</p>');
 markup = replace(markup, /<p class="muted">Excelは固定した元雛形[^<]*<\/p>/, "");
 markup = replace(markup, /<p class="muted">社員設定・CSV出力・バックアップ・過去のWord取込はこちらで管理します。<\/p>/, "");
 markup = replace(markup, /<p class="muted" id="employeeInfo">[^<]*<\/p>/, "");
 markup = markup.replace("作業日報を書かずに現場だけ先に登録できます。仕様書に載っていなくても登録可能。","新規現場は日報の保存と一緒に登録します。")
  .replace(/Ver\.17\.3\.29 ／ 更新：[^<]+/,"Ver.18.0 開発版")
  .replace("バックアップ（JSON）を保存","バックアップを保存")
  .replace("過去のWord日報を初回取り込み（Ver.16）","過去のWord日報を取り込む");
 markup = replace(markup, /<link[^>]*href="manifest\.webmanifest"[^>]*>/, "");
 markup = replace(markup, /日報は端末内保存 · 仕様書情報のみクラウド共有/, "開発用日報 · 端末保存");
 markup = replace(markup, /<h3>社員ごとの設定<\/h3><div class="note">[^]*?<\/div><hr>/, "");
 markup = replace(markup, /<h3>バックアップを復元<\/h3>/, `<details class="note"><summary>旧版バックアップから移行</summary>
 <p>開発環境ではテスト用のデータを使用してください。読み込み結果を確認してから、ログイン中の社員に追加します。</p>
 <label for="legacyBackupFile">旧版で保存したバックアップ</label>
 <input type="file" id="legacyBackupFile" accept=".json,application/json">
 <div id="legacyBackupSummary" role="status"></div>
 <button type="button" class="btn alt" id="legacyBackupCommit" disabled>確認したデータを追加する</button></details>
 <h3>バックアップを復元</h3>`);

 markup=replace(markup, /(?=<button[^>]* id="archiveSelected")/,
  '<button type="button" class="btn alt" id="selectAllClosed" disabled>全選択</button>');
 markup=markup.replace("提出済み物件を保管","選択した物件を提出済みにする")
  .replace("保管先の締め月（20日締め）","提出月（20日締め）")
  .replace("保管した締め月","提出月").replace("保管済み物件</h2>","提出済み物件</h2>")
  .replace("提出が済んだ物件に「提出済み」を付けると、まとめて月別保管できます。保管しても作業記録は削除されません。","提出月を選び、対象物件にチェックを入れて提出してください。")
  .replace("この月は保管した月の分類です。作業日やExcel月報の集計期間は変わりません。","提出月に、選択した物件の全作業履歴をまとめます。Excel月報は作業日で集計します。");
 markup = replace(markup, /<h2>出力<\/h2>/, `<h2>出力</h2>
 <details id="adminReports" class="note" hidden>
  <summary>管理者・社員別日報</summary>
  <label for="reportEmployee">社員</label><select id="reportEmployee" disabled></select>
  <label for="reportMode">表示対象</label><select id="reportMode"><option value="monthly">月別日報・月報</option><option value="submitted">提出済み終了物件</option></select>
  <label for="reportMonth">20日締めの月</label><input type="month" id="reportMonth">
  <button class="btn alt" type="button" id="reportLoad" disabled>日報を表示</button>
  <p id="reportStatus" role="status">社員一覧を読み込みます。</p>
  <div class="actions">
   <button class="btn alt" type="button" id="reportWord" disabled>選択月のWord日報</button>
   <button class="btn alt" type="button" id="reportExcel" disabled>選択月のExcel月報</button>
  </div>
  <p class="muted" id="reportWordHint">Wordのページ番号と日付は選択月の記録から作成します。</p>
  <div id="reportRows"></div>
 </details>`);

 markup = replace(markup, /<section id="settings" class="tab hidden"><div class="card"><h2>設定<\/h2>/,
  `<section id="settings" class="tab hidden"><div class="card"><h2>設定</h2>
   <div id="v18-settings-controls" class="note">
    <h3>同期・ログイン</h3><p id="v18-account-status"></p>
    <a id="v18-login" class="btn alt" href="/app-preview/">最新データを取得</a>
    <button class="btn alt" type="button" id="v18-logout" hidden>ログアウト</button>
    <button class="btn alt" type="button" id="v18-offline" hidden>オフライン起動を準備</button>
   </div>
   <div id="v18-spec-settings"></div>
   <details id="adminUsers" class="note" hidden>
    <summary>管理者・社員管理</summary>
    <form id="adminUserCreate">
     <h3>一般社員を登録</h3>
     <label for="adminUserName">社員名</label><input id="adminUserName" maxlength="80" required>
     <label for="adminUserId">社員ID（半角英数字・_・-）</label><input id="adminUserId" maxlength="64" autocapitalize="none" spellcheck="false" required>
     <label for="adminUserPassword">初期パスワード</label><input id="adminUserPassword" type="password" autocomplete="new-password" maxlength="128" required>
     <button type="submit" class="btn">一般社員を登録</button>
    </form>
    <button type="button" class="btn alt" id="adminUserRefresh">社員一覧を再読み込み</button>
    <p id="adminUserStatus" role="status"></p>
    <div id="adminUserList"></div>
   </details>`);
 const specPanel=specCard.replace('<div class="card"><details id="masterImportDetails">','<details id="masterImportDetails" class="note hidden">')
  .replace('</details></div>','</details>')
  .replace('仕様書一覧PDFを追加・更新','管理者・共有仕様書')
  .replace(/<p class="muted">新しいPDFを読み込んで[^<]*<\/p>/,
   '<p class="muted">PDFから番号と物件名を確認し、共有仕様書に追加できます。</p>')
  .replace(/<p class="muted">仕様書を1件ずつ削除できます。[^<]*<\/p>/,"");
 const settings=markup.match(/<section id="settings"[^>]*>[\s\S]*?<\/section>/)?.[0];
 if(!settings)throw Error("Legacy settings panel missing");
 const adminUsers=settings.match(/<details id="adminUsers"[^>]*>[\s\S]*?<\/details>/)?.[0];
 const csv=settings.match(/<details id="v18-admin-csv"[^>]*>[\s\S]*?<\/details><hr>/)?.[0];
 if(!adminUsers||!csv)throw Error("Admin settings panels missing");
 let sortedSettings=settings.replace('<div id="v18-spec-settings"></div>',"").replace(adminUsers,"").replace(csv,"");
 sortedSettings=replace(sortedSettings, /<\/div><\/section>$/,specPanel+adminUsers+csv.slice(0,-4)+'</div></section>');
 const restoreBody=sortedSettings.match(/<h3>バックアップを復元<\/h3>([\s\S]*?)<hr><h3>内部自動バックアップ/)?.[1];
 if(!restoreBody)throw Error("Legacy restore panel missing");
 sortedSettings=replace(sortedSettings, /<h3>バックアップを復元<\/h3>[\s\S]*?<hr>(?=<h3>内部自動バックアップ)/,
  '<details class="note"><summary>バックアップを復元</summary>'+restoreBody+'</details>');
 const historyIntro=sortedSettings.match(/<h3>内部自動バックアップ（直近5世代）<\/h3>(<p[^>]*>[^<]*<\/p>)/)?.[1];
 sortedSettings=replace(sortedSettings, /<h3>内部自動バックアップ（直近5世代）<\/h3>(<p[^>]*>[^<]*<\/p>)<details id="internalHistoryDisclosure" class="historyDisclosure"><summary>直近5世代の履歴を見る<\/summary>/,
  '<details id="internalHistoryDisclosure" class="historyDisclosure note"><summary>内部自動バックアップ（直近5世代）</summary>'+historyIntro);
 sortedSettings=replace(sortedSettings, /<h3>過去のWord日報を取り込む<\/h3>/,
  '<div id="v18-shared-spec-status"></div><h3>過去のWord日報を取り込む</h3>');
 markup=markup.replace(settings,sortedSettings);
 const scoped = source => replace(source.replace(/window\.localStorage/g, "localStorage"), /'use strict';/, "'use strict';const localStorage=window.nippoPreview.storage;");
 ui = scoped(ui);
 ui=replace(ui, /\$\('archiveSelected'\)\.onclick=archiveSelected;/,
  `$('archiveSelected').onclick=archiveSelected;
 $('selectAllClosed').onclick=()=>{
  const closed=db.sites.filter(site=>site.status==='closed');
  const selected=closed.filter(site=>!site.submitted);
  if(!selected.length)return;
  for(const site of selected)site.submitted=true;
  persist();renderLists();
 };`);
 ui=replace(ui, /function renderArchive\(\)\{/, "function renderArchive(){$('selectAllClosed').disabled=!db.sites.some(site=>site.status==='closed'&&!site.submitted);");

 ui = ui.replace("提出済み（チェックすると上の保管ボタンが有効）","提出する")
  .replace("提出済みにしました':'未提出に戻しました","提出対象に選びました':'選択を解除しました")
  .replace("この物件だけ復元","提出を取り消す")
  .replace("保管月を選択","提出月を選択")
  .replace("物件を保管しました","物件を提出済みにしました");

 ui = replace(ui, /const employeeSelect=\$\('myEmployee'\);for[^\n]+?;\$\('registerNewSite'\)\.addEventListener\('click',\(\)=>\{[\s\S]*?\n\}\);/,
  `if(!employees.includes(myEmployee()))employees.push(myEmployee());`);
 ui = replace(ui, /\$\('registerNewSite'\)\.classList\.toggle\('hidden',v!=='__new'\);/, "");
 ui = replace(ui, /\$\('importPast'\)\.onclick=[\s\S]*?(?=function showTab)/, "");
 ui = ui.replaceAll("JSONバックアップ","バックアップ");
 ui = replace(ui, /\$\('csv'\)\.onclick=\(\)=>\{/, "$('csv').onclick=()=>{if(!window.nippoPreview.isAdmin)return;");
 ui = replace(ui, /\$\('allcsv'\)\.onclick=\(\)=>download\(/, "$('allcsv').onclick=()=>window.nippoPreview.isAdmin&&download(");
 ui = replace(ui, /function entrySpecNorm/, `function existingEntrySite(name){
 const names=OFFICIAL_MASTER.filter(row=>row.name===name);
 const knownNos=new Set(names.map(row=>row.no));
 const chosen=entrySpecFields().specNo;
 const linked=db.sites.filter(site=>site.specNo&&(chosen?site.specNo===chosen:
  site.name===name||(knownNos.size===1&&knownNos.has(site.specNo))));
 if(linked.length>1){alert('同じ仕様書の物件が複数あります。既存の物件を選択してください。');return false;}
 const site=linked[0];
 if(site&&site.status!=='active'){alert('この仕様書は終了・保管済みの物件に登録されています。必要に応じて既存物件を復元してください。');return false;}
 return site||null;
}
function entrySpecNorm`);
 ui = replace(ui, /e\.preventDefault\(\);const siteChoice=\$\('site'\)\.value;/,
  `e.preventDefault();let siteChoice=$('site').value;
 if(siteChoice==='__new'){
  const existing=existingEntrySite($('newSite').value.trim());
  if(existing===false)return;
  if(existing)siteChoice=existing.id;
 }`);
 ui = replace(ui, /  item=\{id:newSiteId\(\),name,person,status:'active',suppressOverlap:false,\.\.\.entrySpecFields\(\)\};next\.sites\.push\(item\);/,
  `  const existing=existingEntrySite(name);
  if(existing===false)return;
  if(existing){item=next.sites.find(site=>site.id===existing.id);item.person=person;}
  else{item={id:newSiteId(),name,person,status:'active',suppressOverlap:false,...entrySpecFields()};next.sites.push(item);}
 `);
 ui = replace(ui, / const oldDb=db;[\s\S]*?\n}\n/, ` snapshotBeforeWrite();
 localStorage.saveSnapshot(out.data,out.meta);
 db=out.data;
 snapshotAfterWrite();
}
`);
 ui = replace(ui, / try\{const original=localStorage\.getItem\(KEY\)[\s\S]*?\n DATA_LOAD_ERROR=false;/, ` try{
 if(!DATA_LOAD_ERROR)snapshotBeforeWrite();
 localStorage.saveSnapshot(item.data,item.wordPageHeaders||{});
 DATA_LOAD_ERROR=false;`);
 ui = replace(ui, /version:7,exportedAt:/, "version:7,accountOwner:window.nippoPreview.owner,exportedAt:");
 ui = replace(ui, /if\(!confirm\('現在のデータをバックアップの内容で置き換える？'\)\)[\s\S]*?toast\('復元できました'\)/, `if(data.accountOwner!==window.nippoPreview.owner)throw Error('このアカウントで保存したバックアップを選択してください');
 if(!confirm('現在のデータをバックアップの内容で置き換えますか？'))return;
 const restored=migrateSiteIds({sites:data.sites,records:data.records},data.wordPageHeaders||{});
 if(!DATA_LOAD_ERROR)snapshotBeforeWrite();
 localStorage.saveSnapshot(restored.data,restored.meta);
 db=restored.data;DATA_LOAD_ERROR=false;
 snapshotAfterWrite();historyAfterRestore();renderSelect();renderLists();updateMonth();toast('復元できました')`);

 ui = replace(ui, siteIdMigration, legacySiteIdConverter());
 ui += `\nwindow.nippoPreview.setupMigration({
  storage:localStorage,employee:myEmployee(),migrateSiteIds,beforeSave:snapshotBeforeWrite,
  onSaved:data=>{db={sites:data.sites,records:data.records};snapshotAfterWrite();historyAfterRestore();
   renderSelect();renderLists();updateMonth();renderCalendar();renderPcPanel();}
 });`;

 ui = replace(ui, /for\(const item of found\)\{const card=el\('div',undefined,'item'\);card\.append\(el\('strong',item.name\),el\('div','仕様書No.：'\+item.no,'muted'\)\);[\s\S]*?card\.append\(del\);panel\.append\(card\)/,
  "for(const item of found){const card=el('div',undefined,'item');card.append(el('strong',item.name),el('div','仕様書No.：'+item.no,'muted'));panel.append(card)");
 ui = replace(ui, /const save=button\('チェックした内容を登録',\(\)=>/, "const save=button('チェックした内容を登録',async()=>");
 ui = replace(ui, /const next=\[\.\.\.map\.values\(\)\];const removed=new Set\(REMOVED_MASTER\);for\(const r of selected\)removed\.delete\(masterKey\(r.no,r.name\)\);if\(!saveOfficialMaster\(next,removed\)\)return;/,
  `try{
   const result=await window.nippoPreviewAddSpecs(selected.filter(r=>!OFFICIAL_MASTER.some(x=>masterKey(x.no,x.name)===masterKey(r.no,r.name))));
   adds=result.added;
  }catch(error){alert(error.message);return;}`);

 let exporter = replace(read("export-v16.js"), /window\.localStorage/, "localStorage");
 exporter = replace(exporter, /if\(!Object\.hasOwn\(STAFF_PROFILES,me\)\)throw Error\([^\n]+/,
  "if(!Object.hasOwn(STAFF_PROFILES,me))return {employee:me,fullName:me,company:'植田防災'};");
 exporter = replace(exporter, /const employee=selectedStaffProfile\(\)\.employee;\n  const conf=MONTHLY_SHEETS\.find\(s=>s.employee===employee\);/,
  `const profile=selectedStaffProfile(), employee=profile.employee;
  const templateEmployee=testAccount?'植田':employee;
  const conf=MONTHLY_SHEETS.find(s=>s.employee===templateEmployee);`);
 exporter = replace(exporter, /includes\(employee\)\)throw Error\('選択した社員のタブを確認できません'\)/,
  "includes(templateEmployee))throw Error('選択した社員のタブを確認できません')");
 exporter = replace(exporter, /STAFF_PROFILES\[employee\]\.fullName:STAFF_PROFILES\[employee\]\.company/,
  "profile.fullName:profile.company");
 exporter = replace(exporter, /async function word\(status,onlySite=null\)/, `let exportingWord=false;
 async function word(status,onlySite=null){
  if(exportingWord)return;
  exportingWord=true;
  try{await buildWord(status,onlySite);}finally{exportingWord=false;}
 }
 async function buildWord(status,onlySite)`);
 exporter = replace(exporter, /function save\(blob,name\)\{return window\.nippoSaveBlob\(blob,name\)\}/,
  "function save(blob,name){return saveBlob(blob,name)}");
 exporter = exporter.replaceAll("document.getElementById('cutoff').value","getMonth()");
 exporter = replace(exporter, /s\.status===status&&\(!onlySite/, "(status===null||s.status===status)&&(!onlySite");
 exporter = replace(exporter, /pageMetaSave\(pendingMeta\);/, "if(!readOnly)pageMetaSave(pendingMeta);");
 exporter = replace(exporter, /status==='active'\?'継続日報':'消防検査・作業終了日報'/,
  "status===null?selectedStaffProfile().employee+' 日報':status==='active'?'継続日報':'消防検査・作業終了日報'");
 exporter = replace(exporter, /  showMonthlyBackupReminder\(\);/, "  if(!readOnly)showMonthlyBackupReminder();");
 exporter = replace(exporter, /document\.getElementById\('wordActive'\)\.onclick=[^\n]+/, "return {word,excel,period};");
 exporter = replace(exporter, /^\(function\(\)\{'use strict';/,
  "function createExporter({storage:localStorage,getMonth,saveBlob,testAccount,readOnly=false}){");
 exporter = replace(exporter, /\}\)\(\);\s*window\.exportArchivedWord=\(siteName\)=>word\('archived',siteName\);/,
  `}`);
 exporter = `(() => {
 'use strict';
 ${exporter}
 const exporter=createExporter({
  storage:window.nippoPreview.storage,
  getMonth:()=>document.getElementById('cutoff').value,
  saveBlob:(blob,name)=>window.nippoSaveBlob(blob,name),
  testAccount:window.nippoPreview.testAccount
 });
 document.getElementById('wordActive').onclick=()=>exporter.word('active').catch(e=>alert('Word出力エラー：'+e.message));
 document.getElementById('wordClosed').onclick=()=>exporter.word('closed').catch(e=>alert('Word出力エラー：'+e.message));
 document.getElementById('excelExport').onclick=exporter.excel;
 window.exportArchivedWord=siteId=>exporter.word('archived',siteId);
 window.nippoReportExports=Object.freeze({createExporter,period:exporter.period});
 })();`;

 let shared = read("shared-spec.js");
 shared = replace(shared, / const employee=document.getElementById\('myEmployee'\);\n/, "");
 shared = replace(shared, /const active=document.getElementById\('activeList'\);/, "const host=document.getElementById('v18-shared-spec-status');");
 shared = replace(shared, /if\(!employee\|\|!box\|\|!active\)/, "if(!box||!host)");
 shared = replace(shared, /const note=document.createElement\('div'\);/, "const note=document.createElement('details');");
 shared = replace(shared, /note.innerHTML='<strong>🌐 共有仕様書マスター<\/strong>';/,
  "const title=document.createElement('summary');title.textContent='共有仕様書マスター';note.append(title);");
 shared = replace(shared, /active.parentNode.insertBefore\(note,active\);/, "host.append(note);");
 shared = replace(shared, / let busy=false;/, ` const devAPI="/preview-specifications";
 let busy=false;
 async function devRequest(method="GET",payload){
  const response=await window.nippoPreview.specFetch(devAPI,{method,
   ...(payload?{headers:{"Content-Type":"application/json"},body:JSON.stringify(payload)}:{})});
  if(!response.ok)throw Error("開発用仕様書の処理に失敗しました（"+response.status+"）。");
  return response.json();
 }`);
 shared = shared.replaceAll("employee.value==='岡田'","window.nippoPreview.isAdmin")
  .replaceAll("employee.value!=='岡田'","!window.nippoPreview.isAdmin");
 shared = replace(shared, / const guidance=[^]*? let busy=false;/,
  ` const guidance=document.createElement('p');
 guidance.textContent='この開発画面では、ここで追加した仕様書を削除できます。既存の共有仕様書は閲覧用です。';
 const exportBtn=document.createElement('button');
 exportBtn.type='button';exportBtn.className='btn alt';exportBtn.textContent='テスト用仕様書を追加';
 const cloud=document.createElement('details');
 const heading=document.createElement('summary');heading.textContent='開発用仕様書の削除';
 const cloudList=document.createElement('div');cloud.append(heading,cloudList);
 const devControls=document.createElement('div');
 devControls.append(guidance,exportBtn,cloud);
 box.prepend(devControls);
 const devAPI="/preview-specifications";
 let busy=false;`);
 shared = replace(shared, /    const token=prompt\('管理者用の秘密キーを入力してください'\);if\(!token\)return;\n/, "");
 shared = replace(shared, /     const response=await fetch\(API,\{method:'DELETE'[^]*?     alert\('クラウドから削除しました。'\);await syncMaster\(\);/,
  `     const result=await devRequest("DELETE",{no:item.no,name:item.name});
     alert(result.deleted?'開発用の共有一覧から削除しました。':'すでに削除されています。');
     await syncMaster();`);
 shared = replace(shared, /  box\.classList\.toggle\('hidden',!ok\);/,
  "  box.classList.toggle('hidden',!ok);devControls.hidden=!ok;");
 shared = replace(shared, / employee\.addEventListener\('change',syncAccess\);syncAccess\(\);/,
  ` window.addEventListener("nippo-spec-access",()=>{
  syncAccess();
  if(window.nippoPreview.isAdmin)void syncMaster();
 });
 syncAccess();`);
 shared = replace(shared, /del.textContent='クラウドから削除'/, "del.textContent='開発用共有から削除'");
 shared = replace(shared, / exportBtn.onclick=async\(\)=>\{[^]*?(?= let lastTimestamp)/,
  ` async function addSpecs(items){
  if(!window.nippoPreview.isAdmin||busy)throw Error("現在は登録できません。");
  busy=true;syncAccess();
  try{
   const result=await devRequest("POST",{items:items.map(({no,name,person})=>({no,name,person:person||""}))});
   await syncMaster();
   return result;
  }finally{busy=false;syncAccess();}
 }
 window.nippoPreviewAddSpecs=addSpecs;
 exportBtn.onclick=async()=>{
  const rawNo=prompt("テスト用仕様書の番号（例 ZZ12345678）");
  if(!rawNo)return;
  const no=rawNo.replace(/\\s/g,"").toUpperCase();
  if(!/^[A-Z]{2}\\d{8,12}$/.test(no)){alert("仕様書番号を確認してください。");return;}
  const name=prompt("テスト用の物件名")?.trim();
  if(!name)return;
  if(OFFICIAL_MASTER.some(item=>masterKey(item.no,item.name)===masterKey(no,name))){
   alert("同じ番号・名称の仕様書が登録済みです。");return;
  }
  try{const result=await addSpecs([{no,name}]);alert(result.added?"開発用の共有一覧に追加しました。":"この番号・名称は追加済みか、削除済みです。");}
  catch(error){alert(error.message);}
 };
`);
 shared = replace(shared, /   const response=await fetch\(API,\{cache:'no-store'\}\);[^]*?(?=   const beforeKeys)/,
  `   const development=await devRequest();
   let cleaned=[],deleted=[],baselineAvailable=true;
   try{
    const response=await fetch(API,{cache:'no-store',signal:AbortSignal.timeout(8000)});
    if(!response.ok)throw Error("HTTP "+response.status);
    const raw=await response.text();
    if(raw.length>1500000)throw Error("共有ファイルが大きすぎます。");
    const payload=JSON.parse(raw);
    if(payload?.schema!=='nippo-shared-official-master-v1'||!Array.isArray(payload.items)||!Array.isArray(payload.deleted))
     throw Error("共有データの形式が違います。");
    const activeRows=masterNormalize(payload.items),deletedRows=masterNormalize(payload.deleted);
    const removedKeys=new Set(deletedRows.map(x=>masterKey(x.no,x.name)));
    if(activeRows.length!==payload.items.length||deletedRows.length!==payload.deleted.length||
       activeRows.some(x=>removedKeys.has(masterKey(x.no,x.name))))throw Error("共有データが不正です。");
    cleaned=activeRows;deleted=deletedRows;
   }catch{baselineAvailable=false;}
   const keys=new Set([...deleted,...development.deleted].map(x=>masterKey(x.no,x.name)));
`);
 shared = replace(shared,/lastTimestamp=String\(payload.updatedAt\|\|''\);/,"lastTimestamp=String(development.updatedAt||'');");
 shared = replace(shared, /\.\.\.OFFICIAL_MASTER,\.\.\.cleaned\]/, "...OFFICIAL_MASTER,...cleaned,...development.items]");
 shared = replace(shared, /renderCloud\(cleaned\)/, "renderCloud(development.items)");
 shared = replace(shared, /message.textContent='共有 '\+cleaned.length/,
  "message.textContent=(baselineAvailable?'既存共有 '+cleaned.length+'件':'既存共有は端末内のデータを使用')+'、開発用 '+development.items.length");
 const assets = {
  "": ["text/html", markup + '<script defer src="https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js" integrity="sha384-+mbV2IY1Zk/X1p/nWllGySJSUN8uMs+gUAN10Or95UBH0fpj6GfKgPmgC5EXieXG" crossorigin="anonymous"></script><script type="module" src="./legacy-app.mjs"></script></body></html>'],
  "legacy-ui.js": ["text/javascript", ui],
  "export-v16.js": ["text/javascript", exporter],
  "shared-spec.js": ["text/javascript", shared]
 };
 for (const name of ["legacy-app.mjs","offline-access.mjs","admin-reports.mjs","admin-users.mjs","legacy-storage.mjs","legacy-migration.mjs","legacy-migration-ui.mjs","cloud-transport.mjs","account-store.mjs","legacy-adapter.mjs","word-pages.mjs"]) {
  assets[name] = ["text/javascript", read("v18/"+name)];
 }
 for (const name of ["import-v9.js","rich-work.js"]) assets[name] = ["text/javascript", read(name)];
 for (const [name, [type, source]] of Object.entries(assets)) {
  if (type === "text/javascript" && name.endsWith(".js")) new Function(source);
 }
 for (const [name, type] of Object.entries({
  "word-template.docx":"application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "monthly-template.xlsx":"application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "icon-192.png":"image/png"
 })) {
  assets[name] = [type, readFileSync(new URL("../" + name, import.meta.url)).toString("base64"), true];
 }
 return assets;
}

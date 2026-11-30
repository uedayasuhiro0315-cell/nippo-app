import {readFileSync} from "node:fs";

const read = name => readFileSync(new URL("../" + name, import.meta.url), "utf8");
function replace(source, pattern, replacement) {
 if (!source.match(pattern)) throw Error("Legacy integration anchor missing: " + pattern);
 return source.replace(pattern, () => replacement);
}

export function legacyAppAssets() {
 const html = read("index.html");
 const parts = html.match(/^([\s\S]+)<script>([\s\S]+?)<\/script>(?:<script src="[^"]+"><\/script>)+<\/body><\/html>\s*$/);
 if (!parts) throw Error("Legacy app script layout changed");
 let [, markup, ui] = parts;
 markup = replace(markup, /<main\b([^>]*)>/, markup.match(/<main\b[^>]*>/)[0].replace("<main", "<main hidden"));
 markup = replace(markup, /<div class="appTop">/, '<div class="appTop" hidden>');
 markup = replace(markup, /<body>/, '<body><div class="note"><span id="v18-storage-status" role="status">ログイン状態を確認中…</span> <a id="v18-login" href="/app-preview/">クラウドの最新データを読み込む</a></div>');
 markup = replace(markup, /<link[^>]*href="manifest\.webmanifest"[^>]*>/, "");
 markup = replace(markup, /日報は端末内保存 · 仕様書情報のみクラウド共有/, "開発用日報 · 端末保存");
 markup = replace(markup, /<strong>社員ごとの設定（このiPhone専用）<\/strong><label for="myEmployee">この端末を使う社員<\/label>/, '<strong>ログイン中の社員</strong><label for="myEmployee">社員名</label>');
 markup = replace(markup, /<select id="myEmployee">/, '<select id="myEmployee" disabled>');

 const scoped = source => replace(source.replace(/window\.localStorage/g, "localStorage"), /'use strict';/, "'use strict';const localStorage=window.nippoPreview.storage;");
 ui = scoped(ui);
 ui = replace(ui, /const employeeSelect=\$\('myEmployee'\);for[^\n]+?;\$\('registerNewSite'\)/, `const employeeSelect=$('myEmployee');
 if(!employees.includes(myEmployee()))employees.push(myEmployee());
 employeeSelect.replaceChildren(option(myEmployee(),myEmployee()));
 $('registerNewSite')`);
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

 let exporter = replace(read("export-v16.js"), /window\.localStorage/, "localStorage");
 exporter = replace(exporter, /if\(!Object\.hasOwn\(STAFF_PROFILES,me\)\)throw Error\([^\n]+/,
  "if(!Object.hasOwn(STAFF_PROFILES,me))return {employee:me,fullName:me,company:'植田防災'};");
 exporter = replace(exporter, /const employee=selectedStaffProfile\(\)\.employee;\n  const conf=MONTHLY_SHEETS\.find\(s=>s.employee===employee\);/,
  `const profile=selectedStaffProfile(), employee=profile.employee;
  const templateEmployee=window.nippoPreview.testAccount?'植田':employee;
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
 exporter = replace(exporter, /\}\)\(\);\s*window\.exportArchivedWord=\(siteName\)=>word\('archived',siteName\);/,
  "window.exportArchivedWord=siteId=>word('archived',siteId);\n})();");
 exporter = "(() => {const localStorage=window.nippoPreview.storage;\n" + exporter + "\n})();";

 let shared = read("shared-spec.js");
 shared = replace(shared, / const guidance=[\s\S]*?(?= let lastTimestamp)/, " box.classList.add('hidden');\n");
 shared = replace(shared, /   renderCloud\(cleaned\);\n/, "");
 const assets = {
  "": ["text/html", markup + '<script defer src="https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js" integrity="sha384-+mbV2IY1Zk/X1p/nWllGySJSUN8uMs+gUAN10Or95UBH0fpj6GfKgPmgC5EXieXG" crossorigin="anonymous"></script><script type="module" src="./legacy-app.mjs"></script></body></html>'],
  "legacy-ui.js": ["text/javascript", ui],
  "export-v16.js": ["text/javascript", exporter],
  "shared-spec.js": ["text/javascript", shared]
 };
 for (const name of ["legacy-app.mjs","legacy-storage.mjs","cloud-transport.mjs","account-store.mjs","legacy-adapter.mjs","word-pages.mjs"]) {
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

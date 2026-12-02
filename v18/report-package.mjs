export function reportMonthValid(month) {
 return /^\d{4}-(0[1-9]|1[0-2])$/.test(month) && month >= "2019-01";
}

function reportData({data,wordPages}, month, period, kind) {
 const [from,to] = period(month);
 const sites = data.sites.filter(site=>kind==="closed"
  ? site.status==="archived"&&site.archivedMonth===month
  : kind!=="active"||site.status==="active");
 const knownIds = new Set(data.sites.map(site=>site.id));
 const ids = new Set(sites.map(site=>site.id));
 const records = data.records.filter(row=>kind==="closed"
  ? ids.has(row.siteId) : row.date>=from&&row.date<=to);
 if (kind==="active"&&records.some(row=>!knownIds.has(row.siteId))) {
  throw Error("物件情報が同期中です。時間をおいて再試行してください。");
 }
 return {
  records:kind==="active"?records.filter(row=>ids.has(row.siteId)):records,
  sites, wordPages:kind==="closed"?wordPages:{}
 };
}

export async function exportReport({exports,month,account,kind,saveBlob,packageMode=false}) {
 const {sites,records,wordPages} = reportData(account,month,exports.period,kind);
 const {employee} = account;
 if (kind==="excel"? !records.some(row=>row.workers?.includes(employee)) : !records.length) return false;
 const values = {
  "nippo.v2.data":JSON.stringify({sites,records}),
  "nippo.v15.myEmployee":employee,
  "nippo.v13.wordPageHeaders":JSON.stringify(wordPages)
 };
 const exporter = exports.createExporter({
  storage:{getItem:key=>values[key]??null},
  getMonth:()=>month, saveBlob, testAccount:account.testAccount, readOnly:true, packageMode
 });
 if (kind==="excel") await exporter.excel();
 else await exporter.word(kind==="closed"?"archived":"active");
 return true;
}

const safePathPart = value=>value.replace(/[\\/:*?"<>|]/g,"_").replace(/^\.+$/,"_");

export async function exportReportPackage({exports,month,accounts,Zip,saveBlob}) {
 if (!Zip) throw Error("出力ライブラリを読み込めませんでした。画面を開き直してください。");
 const zip = new Zip();
 const [year,monthNumber] = month.split("-");
 const folderMonth = year+"年"+Number(monthNumber)+"月";
 const skipped = [], failed = [];
 let count = 0;
 for (const account of accounts) {
  const folderName = folderMonth+" "+safePathPart(account.employee) +
   (account.login ? " ("+safePathPart(account.login)+")" : "");
  for (const [kind,label] of [["active","継続日報"],["excel","月報"],["closed","終了物件"]]) {
   const title = account.employee+"の"+label;
   try {
    const included = await exportReport({exports,month,account,kind,packageMode:true,
     async saveBlob(blob,name) {
      zip.file(folderName+"/"+safePathPart(name),await blob.arrayBuffer());
      count++;
      return true;
     }
    });
    if (!included) skipped.push(title);
   } catch (error) {
    failed.push(title+"（"+error.message+"）");
   }
  }
 }
 if (!count) return {count,skipped,failed,saved:false};
 const blob = await zip.generateAsync({type:"blob"});
 const name = month+" 日報・月報・終了物件"+(failed.length?"（一部未出力）":"")+".zip";
 return {count,skipped,failed,saved:await saveBlob(blob,name)};
}

export function confirmReportPackage(month) {
 return confirm(month+" の日報・月報・終了物件をZIPで出力します。\n月報では日報のない日を休み、休憩未確認を休憩0分として仮計算します。提出前に確認してください。");
}

export function reportPackageMessage({count,skipped,failed,saved}) {
 const missing = failed.length?" 出力できなかった帳票："+failed.join("、"):"";
 if (!count&&failed.length) return "帳票を出力できませんでした。"+missing;
 if (!count) return "選択月に出力できる帳票がありません。";
 if (!saved) return "保存を中止しました。"+missing;
 return count+"件の帳票をまとめました。"+(skipped.length?" 対象データなし："+skipped.join("、"):"")+missing;
}

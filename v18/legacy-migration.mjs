import {snapshotItems} from "./legacy-adapter.mjs";
import {pageItems} from "./word-pages.mjs";

export async function normalizeBackup(backup, employee, migrateSiteIds) {
 if (!Array.isArray(backup?.sites)||!Array.isArray(backup.records)||backup.accountOwner!==undefined) {
  throw Error("旧版の設定画面で保存したバックアップJSONを選択してください。");
 }
 if (backup.employeeProfile && backup.employeeProfile!==employee) {
  throw Error("バックアップの社員設定とログイン中の社員が一致しません。");
 }
 const pages = backup.wordPageHeaders??{};
 if (typeof pages!=="object"||Array.isArray(pages)) throw Error("Wordページ情報の形式が不正です。");
 for (const row of backup.records) {
  if (!row || typeof row.site!=="string" || !row.site.trim() ||
      !/^\d{4}-\d{2}-\d{2}$/.test(row.date) || !Number.isFinite(Date.parse(row.date)) ||
      new Date(row.date).toISOString().slice(0,10)!==row.date ||
      !Number.isInteger(row.start)||!Number.isInteger(row.end)||row.start<0||row.end>1800||row.end<=row.start ||
      (row.breakMin!=null&&(!Number.isInteger(row.breakMin)||row.breakMin<0||row.breakMin>=row.end-row.start)) ||
      !Array.isArray(row.workers)||row.workers.some(name=>typeof name!=="string")) {
   throw Error("日報の日付、勤務時間、作業員を確認してください。");
  }
 }
 const names = new Set([
  ...backup.sites.filter(site=>!site?.id).map(site=>site?.name),
  ...backup.records.filter(row=>!row.siteId).map(row=>row.site)
 ]);
 const ids = new Map(await Promise.all([...names].map(async name => {
  const bytes = await crypto.subtle.digest("SHA-256",new TextEncoder().encode(name));
  return [name,"legacy_"+Array.from(new Uint8Array(bytes),n=>n.toString(16).padStart(2,"0")).join("")];
 })));
 // The existing converter can ask for another ID on collision. An ambiguous
 // legacy name must stop migration instead of picking a different ID on retry.
 const generated = new Set();
 const idForName = name => {
  const id = ids.get(name);
  if (!id||generated.has(id)||backup.sites.some(site=>site?.id===id)) {
   throw Error("古い物件のIDを一意に確定できません："+name);
  }
  generated.add(id);
  return id;
 };
 const {data,meta} = migrateSiteIds({sites:backup.sites,records:backup.records},pages,idForName);
 const items = [...snapshotItems(data).values(),...pageItems(meta).values()];
 const encoder = new TextEncoder();
 if (items.some(item=>encoder.encode(JSON.stringify(item)).length>60000)) {
  throw Error("クラウドへの送信上限を超える項目があります。");
 }
 return {...data,wordPages:meta};
}

function canonical(value) {
 if (Array.isArray(value)) return value.map(canonical);
 if (!value||typeof value!=="object") return value;
 return Object.fromEntries(Object.keys(value).sort().map(key=>[key,canonical(value[key])]));
}

export function planMigration(current, incoming) {
 const conflicts=[],added={};
 function merge(existing, imported, id, label, kind) {
  const rows = new Map(existing.map(row=>[id(row),row]));
  added[kind] = [];
  for (const row of imported) {
   const key = id(row);
   if (!rows.has(key)) {
    rows.set(key,row);
    added[kind].push(row);
   } else if (JSON.stringify(canonical(rows.get(key)))!==JSON.stringify(canonical(row))) {
    conflicts.push(label+" "+key);
   }
  }
  return [...rows.values()];
 }
 const sites = merge(current.sites,incoming.sites,row=>row.id,"物件","sites");
 const records = merge(current.records,incoming.records,row=>row.id,"日報","records");
 const pages = merge(Object.entries(current.wordPages),Object.entries(incoming.wordPages),row=>row[0],"Wordページ","wordPages");
 return {data:{sites,records,wordPages:Object.fromEntries(pages)},added,conflicts};
}

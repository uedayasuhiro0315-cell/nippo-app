import assert from "node:assert/strict";
import test from "node:test";
import {exportReportPackage} from "./report-package.mjs";

test("ZIP keeps ended properties out of ongoing Word while Excel counts their in-period work", async()=>{
 const data = {
  sites:[
   {id:"active",status:"active"},
   {id:"ended",status:"archived",archivedMonth:"2026-12"},
   {id:"other",status:"archived",archivedMonth:"2026-11"},
   {id:"legacy",status:"closed"}
  ],
  records:[
   ["active","2026-12-10"],["ended","2026-12-12"],["ended","2026-10-12"],
   ["other","2026-11-22"],["legacy","2026-12-13"]
  ].map(([siteId,date])=>({siteId,date,workers:["植田"]}))
 };
 const reports = [];
 const exports = {
  period:()=>["2026-11-21","2026-12-20"],
  createExporter({storage,saveBlob}){
   const {records} = JSON.parse(storage.getItem("nippo.v2.data"));
   const capture = kind=>{
    reports.push([kind,records.map(row=>row.siteId)]);
    return saveBlob(new Blob(["fixture"]),kind);
   };
   return {word:capture,excel:()=>capture("excel")};
  }
 };
 const paths = [];
 class Zip {
  file(path){paths.push(path);}
  async generateAsync(){return new Blob();}
 }
 const result = await exportReportPackage({exports,month:"2026-12",accounts:[{employee:"植田",data,wordPages:{}}],Zip,saveBlob:()=>true});
 assert.deepEqual(result,{count:3,skipped:[],failed:[],saved:true});
 assert.deepEqual(paths,["2026年12月 植田/active","2026年12月 植田/excel","2026年12月 植田/archived"]);
 assert.deepEqual(reports,[["active",["active"]],["excel",["active","ended","other","legacy"]],["archived",["ended","ended"]]]);
});

test("a failed monthly workbook leaves other reports available and marks the ZIP as incomplete", async()=>{
 const account = {employee:"植田",wordPages:{},data:{
  sites:[{id:"site",status:"active"}],
  records:[{siteId:"site",date:"2026-12-12",workers:["植田"]}]
 }};
 const exports = {
  period:()=>["2026-11-21","2026-12-20"],
  createExporter({saveBlob}) {
   return {
    word:()=>saveBlob(new Blob(["fixture"]),"word.docx"),
    excel:()=>{throw Error("勤務記録が雛形の行数を超えています");}
   };
  }
 };
 class Zip {
  file(){}
  async generateAsync(){return new Blob();}
 }
 const result = await exportReportPackage({
  exports,month:"2026-12",accounts:[account],Zip,
  saveBlob(blob,name) {
   assert.match(name,/一部未出力/);
   return true;
  }
 });
 assert.deepEqual(result,{
  count:1,skipped:["植田の終了物件"],failed:["植田の月報（勤務記録が雛形の行数を超えています）"],saved:true
 });
});

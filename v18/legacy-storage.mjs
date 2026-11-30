import {accountStore} from "./account-store.mjs";
const MAIN="nippo.v2.data", PAGES="nippo.v13.wordPageHeaders", EMP="nippo.v15.myEmployee";
// Caller must hold the account Web Lock for the entire legacy UI lifetime.
export function legacyStorage({storage,owner,employee,onSaved=()=>{}}){
 const store=accountStore(storage,owner);
 const prefix="nippo.v18.dev.legacy:"+owner+":";
 function getItem(key){
  const data=store.read().data;
  if(key===MAIN)return JSON.stringify({sites:data.sites,records:data.records});
  if(key===PAGES)return JSON.stringify(data.wordPages??{});
  if(key===EMP)return employee;
  return storage.getItem(prefix+key);
 }
 function setItem(key,value){
  if(key===EMP){if(value!==employee)throw Error("Employee identity is fixed");return;}
  if(key===MAIN||key===PAGES){
   const current=store.read().data,parsed=JSON.parse(value);
   if(key===MAIN)store.save({sites:parsed.sites,records:parsed.records,wordPages:current.wordPages??{}});
   else store.save({...current,wordPages:parsed});
   onSaved();return;
  }
  storage.setItem(prefix+key,String(value));
 }
 function removeItem(key){
  if([MAIN,PAGES,EMP].includes(key))throw Error("Protected account data");
  storage.removeItem(prefix+key);
 }
 return {getItem,setItem,removeItem};
}

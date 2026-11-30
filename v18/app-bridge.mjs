import {accountStore} from "./account-store.mjs";
import {cloudTransport,synchronize} from "./cloud-transport.mjs";
export function appBridge({owner,storage=localStorage,locks=navigator.locks,transport=cloudTransport()}){
 if(!locks?.request)throw Error("Account locking unavailable");
 const store=accountStore(storage,owner);
 const locked=fn=>locks.request("nippo-v18-dev-account:"+owner,fn);
 return {
  load:()=>locked(()=>store.read().data),
  saveData:data=>locked(()=>{const current=store.read().data;return store.save({...data,wordPages:current.wordPages??{}}).data;}),
  saveWordPages:wordPages=>locked(()=>store.save({...store.read().data,wordPages}).data),
  sync:()=>locked(()=>synchronize(store,transport)),
  status:()=>locked(()=>{const s=store.read();return {pending:s.pending.length,held:s.pending.filter(x=>x.held).length};})
 };
}

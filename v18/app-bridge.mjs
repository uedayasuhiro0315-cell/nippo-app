import {accountStore} from "./account-store.mjs";
import {cloudTransport,synchronize} from "./cloud-transport.mjs";
export function appBridge({owner,storage=localStorage,locks=navigator.locks,transport=cloudTransport(fetch,{prefix:'/app-sync',owner})}){
 if(!locks?.request)throw Error("Account locking unavailable");
 const store=accountStore(storage,owner);
 const locked=fn=>locks.request("nippo-v18-dev-account:"+owner,fn);
 let loaded=null;
 const stamp=data=>JSON.stringify(data);
 const check=()=>{const current=store.read().data;if(loaded===null||stamp(current)!==loaded)throw Error("stale_view");return current;};
 const remember=data=>{loaded=stamp(data);return data;};
 return {
  load:()=>locked(()=>remember(store.read().data)),
  saveData:data=>locked(()=>{const current=check();return remember(store.save({...data,wordPages:current.wordPages??{}}).data);}),
  saveWordPages:wordPages=>locked(()=>remember(store.save({...check(),wordPages}).data)),
  sync:()=>locked(()=>synchronize(store,transport)),
  status:()=>locked(()=>{const s=store.read();return {pending:s.pending.length,held:s.pending.filter(x=>x.held).length};})
 };
}

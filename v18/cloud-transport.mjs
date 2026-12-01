// Same-origin authenticated transport; caller supplies the account lock.
export function cloudTransport(fetcher=fetch,{prefix='/sync',owner=null}={}){
 async function request(path,options={}){
  const response=await fetcher(path,{...options,credentials:"same-origin",cache:"no-store"});
  const data=await response.json();
  if(!response.ok){const e=new Error(data.error||"request_failed");e.code=data.error;e.status=response.status;throw e;}
  return data;
 }
 return {
  async verify(owner){const data=await request("/auth/me");const user=data.user;if(!user||user.id!==owner||user.must_change_password)throw Object.assign(Error("Account mismatch"),{code:"account_mismatch"});},
  send(op){return request(prefix+"/item",{method:"POST",headers:{"Content-Type":"application/json"},body:JSON.stringify(op)});},
  async list(){
   const items=[],seen=new Set();let cursor=null;
   do{const query=new URLSearchParams({...(owner?{owner}:{}),...(cursor?{after:cursor}:{})}).toString();const page=await request(prefix+"/items"+(query?"?"+query:""));
    if(!Array.isArray(page.items)||!(page.next===null||typeof page.next==="string"&&page.next))throw Error("Invalid page");
    items.push(...page.items);cursor=page.next;
    if(cursor&&seen.has(cursor))throw Error("Repeated cursor");seen.add(cursor);
   }while(cursor);
   return items;
  }
 };
}
export async function synchronize(store,transport,{receive=true}={}){
 const owner=store.read().owner;await transport.verify(owner);
 const rejected=[];
 for(;;){
  const op=store.next();if(!op)break;
  try{const result=await transport.send(op);store.acknowledge(op.operation_id,result);}
  catch(e){
   if(e.status!==409||e.code!=="conflict")throw e;
   const items=await transport.list();await transport.verify(owner);const remote=items.find(x=>x.kind===op.kind&&x.item_id===op.item_id);
   if(!remote)throw e;
   store.resolveRejected(op.operation_id,remote,"hold");rejected.push(op.operation_id);
  }
 }
 if(!receive)return {rejected};
 const items=await transport.list();await transport.verify(owner);
 return {...store.receive(items),rejected};
}

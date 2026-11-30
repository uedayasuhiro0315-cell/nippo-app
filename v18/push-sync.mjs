// Push-only transport. Caller must serialize save and sync across tabs.
export async function pushPending(store,send){
 let count=0;
 for(;;){const op=store.next();if(!op)return count;const result=await send(op);store.acknowledge(op.operation_id,result);count++;}
}

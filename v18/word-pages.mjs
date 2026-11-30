// Word page history adapter. Independent of the legacy export implementation.
export function pageItems(meta){
 if(!meta||typeof meta!=="object"||Array.isArray(meta))throw Error("Invalid page history");
 const items=new Map();
 for(const [key,value] of Object.entries(meta)){
  const match=/^([A-Za-z0-9_-]+)::([1-9][0-9]*)$/.exec(key);
  if(!match||!value||typeof value.date!=="string"||!Array.isArray(value.ids)||value.ids.some(x=>typeof x!=="string"))throw Error("Invalid page entry");
  const id=match[1]+"_"+match[2];if(id.length>128)throw Error("Page ID too long");
  items.set(id,{kind:"word_page",item_id:id,payload:{key,date:value.date,ids:[...value.ids]}});
 }
 return items;
}
export function diffPages(before,after){
 const old=pageItems(before),next=pageItems(after),out=[];
 for(const [id,item] of next)if(JSON.stringify(old.get(id)?.payload)!==JSON.stringify(item.payload))out.push({...item,deleted:false});
 for(const [id,item] of old)if(!next.has(id))out.push({kind:item.kind,item_id:id,deleted:true});
 return out;
}

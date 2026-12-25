import {createHash} from 'node:crypto';
import {parse} from 'parse5';

export const feedback='https://audatex.ru/address/feedback';
const keys=new Map([['dialog_agreement','privacy'],['dialog_rules','rules'],['dialog-message','info']]);
function extract(node){
 if(node.nodeName==='#text')return node.value;
 if(['style','script','noscript','template'].includes(node.nodeName))return '';
 const block=['p','li','br','div','h1','h2','h3'].includes(node.nodeName);
 return (node.childNodes||[]).map(extract).join('')+(block?'\n':'');
}
export function readTerms(html){
 const result={};
 function scan(node){
   const key=keys.get(node.attrs?.find(a=>a.name==='id')?.value);
   if(key){
     if(Object.hasOwn(result,key))throw Error('Ambiguous terms');
     const value=extract(node).split('\n').map(l=>l.trim().replace(/\s+/g,' ')).filter(Boolean).join('\n\n');
     if(value.length<100 || value.length>40000)throw Error('Terms size');
     result[key]=value;
   }
   for(const child of node.childNodes||[])scan(child);
 }
 scan(parse(html));
 if(!result.privacy?.includes('персональных данных')||!result.rules?.includes('собственник')||!result.info?.includes('Аудатэкс'))throw Error('Terms unavailable');
 const version=createHash('sha256').update(JSON.stringify([result.privacy,result.rules,result.info])).digest('hex');
 return {...result,version};
}
let cached,loading;
export async function currentTerms(){
 if(cached?.expires>Date.now())return cached.value;
 if(!loading)loading=(async()=>{
   const r=await fetch(feedback,{redirect:'error',signal:AbortSignal.timeout(12000),headers:{accept:'text/html'}});
   if(!r.ok||!r.headers.get('content-type')?.includes('text/html'))throw Error('Terms unavailable');
   const value=readTerms(await r.text());
   cached={value,expires:Date.now()+120000};
   return value;
 })().finally(()=>{loading=null});
 return loading;
}

import {randomBytes,createHmac} from 'node:crypto';
import {openBrowser} from './browser.mjs';
import {currentTerms} from './terms.mjs';
import {validateApplication} from './validate.mjs';

export class Problem extends Error {
 constructor(status,message){super(message);this.status=status}
}
const deny=()=>{throw new Problem(403,'Ссылка недействительна или срок доступа истёк.')};
const conflict=()=>{throw new Problem(409,'Действие недоступно для текущего статуса.')};
const busy=()=>{throw new Problem(429,'Сервер занят. Данные не отправлены. Попробуйте позже.')};
const active=new Set(['preparing','verification','submitting']);
const visible=j=>({id:j.id,state:j.state,...(j.reference?{reference:j.reference}:{})});
const minute=60000;
export function createJobs({browser=openBrowser,terms=currentTerms,clock=Date.now,maxActive=1,timeout=10*minute}={}){
 const byToken=new Map(),entries=new Map(),secret=randomBytes(32);
 let closing=false;
 const digest=s=>createHmac('sha256',secret).update(s).digest('hex');
 function mint(){
   if(closing||byToken.size>=500)busy();
   const token=randomBytes(32).toString('base64url');
   const j={id:randomBytes(12).toString('hex'),key:digest(token),state:'idle',expiresAt:clock()+60*minute};
   byToken.set(j.key,j);
   return {token,expiresAt:j.expiresAt};
 }
 function authorized(token){
   const j=byToken.get(digest(token));
   if(!j||j.expiresAt<=clock())deny();
   return j;
 }
 function operatorJob(id){
   const j=entries.get(id);
   if(!j||!j.browser||j.state!=='verification'||j.expiresAt<=clock())conflict();
   return j;
 }
 async function finish(j,state,reference){
   if(!active.has(j.state))return;
   j.state=state;
   j.expiresAt=clock()+60*minute;
   if(state==='accepted'&&/^[0-9]{1,10}$/.test(reference||''))j.reference=String(reference);
   if(!j.posted&&['failed','expired','rejected'].includes(state))delete j.fingerprint;
   const instance=j.browser;j.browser=null;
   if(instance)await instance.close().catch(()=>{});
 }
 function markPost(j){
   if(!['verification','submitting'].includes(j.state)||j.posted||j.expiresAt<=clock())return false;
   j.posted=true;j.state='submitting';j.expiresAt=clock()+45000;
   return true;
 }
 async function deliver(j){
   j.state='submitting';j.expiresAt=clock()+45000;j.automatic=true;
   try{
     const receipt=await j.browser.submit();
     const final=!j.posted?'failed':['accepted','rejected'].includes(receipt.state)?receipt.state:'unknown';
     await finish(j,final,receipt.reference);
   }catch{await finish(j,'unknown')}
 }
 async function prepare(j,data){
   try{
     const instance=await browser({onPost:()=>markPost(j)});
     if(j.state!=='preparing')return await instance.close();
     j.browser=instance;
     const result=await instance.prepare(data,j.version);
     if(j.state!=='preparing')return;
     if(result.state==='verification'){j.state='verification';j.expiresAt=clock()+timeout}
     else if(result.state==='ready')await deliver(j);
     else await finish(j,'failed');
   }catch{await finish(j,j.posted?'unknown':'failed')}
   finally{for(const f of data.attachments)f.buffer.fill(0)}
 }
 async function start(token,version,read){
   const j=authorized(token);
   if(j.state!=='idle')return visible(j);
   if(!version||!j.version||version!==j.version)throw new Problem(409,'Получите действующие условия Audatex.');
   if(closing || [...byToken.values()].filter(i=>i.reading||active.has(i.state)).length>=maxActive)busy();
   if(j.reading)conflict();
   j.reading=true;
   try{
     const form=await read();
     let data;
     try{data=await validateApplication(form)}catch(e){throw new Problem(422,e.message)}
     if(closing||j.expiresAt<=clock()||j.state!=='idle')conflict();
     const fingerprint=digest(data.vin.toUpperCase());
     if([...entries.values()].some(e=>e.fingerprint===fingerprint)){
       throw new Problem(409,'Повторная отправка остановлена. Уточните статус предыдущего обращения.');
     }
     j.fingerprint=fingerprint;j.createdAt=clock();j.expiresAt=clock()+90000;
     j.state='preparing';entries.set(j.id,j);
     void prepare(j,data);
     return visible(j);
   }finally{j.reading=false}
 }
 async function tick(){
   for(const j of byToken.values()){
     if(j.expiresAt<=clock()){
       if(active.has(j.state))await finish(j,j.posted||j.state==='submitting'?'unknown':'expired');
       else {byToken.delete(j.key);entries.delete(j.id)}
       continue;
     }
     // The operator may have clicked the native submit button. Never click it
     // again. An explicit receipt is required even if navigation succeeded.
     if(j.state==='submitting'&&j.posted&&!j.automatic&&j.browser&&!j.inspecting){
       j.inspecting=true;
       try{
         const r=await j.browser.inspect();
         if(['accepted','rejected'].includes(r.state))await finish(j,r.state,r.reference);
       }catch{}finally{j.inspecting=false}
     }
   }
 }
 const timer=setInterval(()=>tick().catch(()=>{}),1000);timer.unref();
 return {
   mint,start,tick,
   async terms(token){
     const j=authorized(token);
     if(j.state!=='idle'||j.reading)conflict();
     let data;
     try{data=await terms()}catch{throw new Problem(503,'Условия Audatex временно недоступны. Данные не переданы.')}
     if(j.state!=='idle'||j.reading)conflict();
     j.version=data.version;
     return data;
   },
   status:token=>visible(authorized(token)),
   list:()=>[...entries.values()].map(j=>({...visible(j),createdAt:j.createdAt})).reverse(),
   async screen(id){
     const j=operatorJob(id);
     if(j.capturing)conflict();
     j.capturing=true;
     try{
       const bytes=await j.browser.screen();
       if(j.state!=='verification')conflict();
       return bytes;
     }finally{j.capturing=false}
   },
   async input(id,input){
     const j=operatorJob(id);
     if(j.acting)conflict();
     j.acting=true;
     try{await j.browser.input(input);return visible(j)}finally{j.acting=false}
   },
   submit(id){
     const j=operatorJob(id);
     if(j.acting)conflict();
     void deliver(j);
     return visible(j);
   },
   async cancel(id){
     const j=operatorJob(id);
     if(j.acting)conflict();
     await finish(j,'expired');return visible(j);
   },
   async close(){
     closing=true;clearInterval(timer);
     await Promise.all([...entries.values()].map(j=>finish(j,j.posted?'unknown':'expired')));
     byToken.clear();entries.clear();secret.fill(0);
   }
 };
}

import {chromium} from 'playwright';
import {prepare,submit,inspect,probeControls} from './audatex.mjs';
import {feedback,readTerms,currentTerms} from './terms.mjs';

export const viewport={width:1120,height:800};
export async function launchEngine({offline=false}={}){
 const channel=process.platform==='win32'?'msedge':undefined;
 // No login profiles, CDP endpoints, stored credentials or tracing.
 return chromium.launch({channel,headless:true,chromiumSandbox:!offline && process.env.REVIEW_CONTAINER!=='render',timeout:30000,
   env:{PATH:process.env.PATH,HOME:process.env.HOME,LANG:'ru_RU.UTF-8',
     ...(process.platform==='win32'?{SystemRoot:process.env.SystemRoot,TEMP:process.env.TEMP,TMP:process.env.TMP,LOCALAPPDATA:process.env.LOCALAPPDATA}:{} )}});
}
const ownsPage=page=>page.url()===feedback;
function externalWidget(host){
 return ['smartcaptcha.cloud.yandex.ru','smartcaptcha.yandexcloud.net','smartcaptcha.yandex.ru','captcha-api.yandex.ru','captcha.yandex.ru','captcha.yandex.net','yastatic.net','storage.yandexcloud.net'].includes(host);
}
export async function openBrowser({onPost,offlineHandler=null}){
 const browser=await launchEngine({offline:!!offlineHandler});
 try{
   const context=await browser.newContext({viewport,locale:'ru-RU',serviceWorkers:'block',acceptDownloads:false,
     offline:!!offlineHandler,permissions:[],javaScriptEnabled:true});
   const page=await context.newPage();
   page.setDefaultTimeout(7500);
   context.on('page',p=>{if(p!==page)p.close().catch(()=>{})});
   page.on('dialog',d=>d.dismiss().catch(()=>{}));
   let posted=false,started=false;
   await context.route('**/*',async route=>{
     try{
       const r=route.request(),u=new URL(r.url()),main=r.isNavigationRequest()&&r.frame()===page.mainFrame();
       if(u.protocol!=='https:'||u.port||u.username||u.password||r.frame().page()!==page)return await route.abort();
       if(main){
         if(u.origin+u.pathname!==feedback || r.redirectedFrom())return await route.abort();
         if(r.method()==='POST'){
           if(!started||posted||u.href!==feedback||!onPost())return await route.abort();
           posted=true;
         }else if(r.method()!=='GET'||started||u.href!==feedback)return await route.abort();
       }else{
         const own=u.origin==='https://audatex.ru' && r.method()==='GET' && /^\/(?:css|js|img|images|fonts|app\/captcha|templates|upload)\//.test(u.pathname);
         const widget=externalWidget(u.hostname) && ['GET','HEAD','POST','OPTIONS'].includes(r.method());
         if(!own&&!widget)return await route.abort();
       }
       if(offlineHandler)return await offlineHandler(route);
       if(main && r.method()==='POST'){
         // Never let a 307/308 forward documents or retry a submission.
         const response=await route.fetch({maxRedirects:0,maxRetries:0,timeout:25000});
         try{
           if(response.status()>=300&&response.status()<400)return await route.abort();
           return await route.fulfill({response});
         }finally{await response.dispose().catch(()=>{})}
       }
       return await route.continue();
     }catch{await route.abort().catch(()=>{})}
   });
   // A screen is only available to the authenticated on-duty operator,
   // during a pending, explicitly authorized submission.
   return {
     async probe(version){
       const response=await page.goto(feedback,{waitUntil:'load',timeout:30000});
       if(!response?.ok()||!ownsPage(page))return {state:'unavailable',status:response?.status()};
       if(readTerms(await page.content()).version!==version)return {state:'changed'};
       const controls=await probeControls(page);
       return {state:'connected',...controls};
     },
     async prepare(data,version){
       const result=await prepare(page,data,async page=>{
         const current=readTerms(await page.content());
         if(current.version!==version)throw Error('Terms changed');
       });
       started=true;
       return result;
     },
     async submit(){
       const result=await submit(page);
       return posted?result:{state:'unknown'};
     },
     async inspect(){return posted?inspect(page):{state:'pending'}},
     async screen(){
       if(!ownsPage(page)||posted)throw Error('Inactive page');
       return page.screenshot({type:'jpeg',quality:76,fullPage:false,timeout:5000});
     },
     async input(action){
       if(!ownsPage(page)||posted)throw Error('Inactive page');
       if(action.type==='click')await page.mouse.click(action.x,action.y);
       else await page.mouse.wheel(0,action.dy);
     },
     close:async()=>{await context.close().catch(()=>{});await browser.close().catch(()=>{})}
   };
 }catch{
   await browser.close().catch(()=>{});
   throw Error('Browser unavailable');
 }
}

// A fixed read-only diagnostic. No form values or attachments are loaded,
// and no submission is ever armed. Never return page contents or traces.
export async function probeForm(){
 let phase='terms',instance;
 try{
   const {version}=await currentTerms();
   phase='browser';
   instance=await openBrowser({onPost:()=>false});
   phase='form';
   return await instance.probe(version);
 }catch(e){
   const code=e.cause?.code;
   return {state:'unavailable',phase,...(['ETIMEDOUT','ENOTFOUND','ECONNRESET','ECONNREFUSED','UND_ERR_CONNECT_TIMEOUT'].includes(code)?{code}:{})};
 }finally{await instance?.close().catch(()=>{})}
}

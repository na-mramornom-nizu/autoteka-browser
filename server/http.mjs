import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {createJobs,Problem} from './jobs.mjs';
import {simulate} from './demo.mjs';
import {viewport} from './browser.mjs';
const methods=['GET','POST','OPTIONS'];
const allowed='/autoteka-review/';
const reject=()=>{throw new Problem(403,'Нет доступа.')};
export function safeUrl(raw,{originOnly=false}={}){
 const u=new URL(raw);
 if((u.protocol!=='https:'&&!(u.protocol==='http:'&&['127.0.0.1','localhost'].includes(u.hostname)))||
     u.username||u.password||u.search||u.hash||(originOnly&&u.pathname!=='/')||
     !['/',allowed].includes(u.pathname))throw Error('Incorrect public address');
 return u;
}
async function body(req,limit){
 const length=Number(req.headers['content-length']);
 if(!Number.isSafeInteger(length)||length<1||length>limit||req.headers['content-encoding'])throw new Problem(413,'Неверный размер запроса.');
 const parts=[];let n=0;
 for await(const part of req){
   n+=part.length;
   if(n>length||n>limit)throw new Problem(413,'Размер запроса превышен.');
   parts.push(part);
 }
 if(n!==length)throw new Problem(400,'Данные получены не полностью.');
 return Buffer.concat(parts);
}
async function readForm(req){
 const type=req.headers['content-type']||'';
 if(!/^multipart\/form-data;\s*boundary=(?:"[a-z0-9._-]{8,90}"|[a-z0-9._-]{8,90})$/i.test(type))throw new Problem(415,'Требуются данные формы.');
 const bytes=await body(req,10_500_000);
 try{
   const boundary=Buffer.from('--'+type.split('=')[1].replaceAll('"',''));
   let count=0,pos=0;
   while((pos=bytes.indexOf(boundary,pos))!==-1){
     if(++count>18)throw Error();
     pos+=boundary.length;
   }
   return await new Response(bytes,{headers:{'Content-Type':type}}).formData();
 }catch{throw new Problem(400,'Некорректная форма.')}
 finally{bytes.fill(0)}
}
async function readInput(req){
 let input;
 try{input=JSON.parse((await body(req,170)).toString())}catch{}
 if(input?.type==='click'&&Number.isInteger(input.x)&&Number.isInteger(input.y)&&
    input.x>=0&&input.y>=0&&input.x<viewport.width&&input.y<viewport.height)return {type:'click',x:input.x,y:input.y};
 if(input?.type==='scroll'&&[-400,400].includes(input.dy))return {type:'scroll',dy:input.dy};
 throw new Problem(400,'Недопустимое действие.');
}
function limitByKey(){
 const counters=new Map();
 return (key,max)=>{
   const bucket=Math.floor(Date.now()/60000);
   if(counters.size>=3000)for(const [k,v] of counters)if(v.bucket!==bucket)counters.delete(k);
   if(counters.size>=3000&&!counters.has(key))throw new Problem(429,'Слишком много запросов.');
   let value=counters.get(key);
   if(value?.bucket!==bucket)counters.set(key,value={bucket,n:0});
   if(++value.n>max)throw new Problem(429,'Слишком много запросов. Повторите позже.');
 };
}
export function applicationServer({mode,site,api,processor='',publicIntake=false,trustProxy=false,
  jobs=createJobs(),simulateBrowser=simulate,serveSite=false}){
 const front=safeUrl(site),own=safeUrl(api,{originOnly:true});
 if(!['live','demo'].includes(mode))throw Error('Explicit service mode required');
 if(mode==='live'&&(!publicIntake||!processor.trim()))throw Error('Live deployment requires explicit public access and processor identity.');
 const live=mode==='live',limit=limitByKey();
 let testing=false;
 const server=createServer({requestTimeout:60000,headersTimeout:12000,maxHeaderSize:8192},async(req,res)=>{
  res.setHeader('Cache-Control','no-store, private, max-age=0');
  res.setHeader('X-Content-Type-Options','nosniff');
  res.setHeader('X-Frame-Options','DENY');
  res.setHeader('Referrer-Policy','no-referrer');
  res.setHeader('Content-Security-Policy',"default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'");
  function respond(status,data,type='application/json; charset=utf-8'){
    if(res.writableEnded||res.destroyed)return;
    res.writeHead(status,{'Content-Type':type});
    res.end(Buffer.isBuffer(data)?data:JSON.stringify(data));
  }
  const ok=value=>respond(200,value);
  try{
    const path=req.url,method=req.method;
    const sameOrigin=req.headers['sec-fetch-site']==='same-origin' && req.headers.host===own.host;
    const origin=sameOrigin&&(!req.headers.origin||req.headers.origin==='null')?own.origin:req.headers.origin;
    if(path==='/healthz'&&method==='GET')return ok({ok:true});
    if(!methods.includes(method)||path.includes('?'))throw new Problem(404,'Страница не найдена.');
    if(method==='GET'&&serveSite&&[allowed,'/'].includes(path)){
      res.setHeader('Content-Security-Policy',"frame-ancestors 'none'; worker-src 'none'");
      return respond(200,await readFile(new URL('../dist-server/index.html',import.meta.url)),'text/html; charset=utf-8');
    }
    const ip=(trustProxy?req.headers['x-forwarded-for']?.split(',').at(-1)?.trim():null)||req.socket.remoteAddress;
    limit(ip,400);
    const token=/^Bearer ([\w-]{32,160})$/.exec(req.headers.authorization||'')?.[1]||'';
    const protectedRequest=()=>{if(req.headers['x-review']!=='1')reject()};
    const oversizedBody=Number(req.headers['content-length']||0)>0||req.headers['transfer-encoding'];
    if(path.startsWith('/api/')){
      if(origin&&origin!==front.origin)reject();
      if(origin){
        res.setHeader('Access-Control-Allow-Origin',front.origin);
        res.setHeader('Vary','Origin');
        res.setHeader('Access-Control-Allow-Headers','Authorization, Content-Type, X-Review, X-Terms');
        res.setHeader('Access-Control-Allow-Methods','GET, POST, OPTIONS');
        res.setHeader('Access-Control-Max-Age','600');
      }
      if(method==='OPTIONS'){if(!origin)reject();res.writeHead(204);return res.end()}
      if(method==='GET'&&path==='/api/config')return ok({mode,processor,publicIntake:live&&publicIntake,delivery:'direct',version:4});
      protectedRequest();
      if(method==='POST'&&origin!==front.origin)reject();
      if(!['/api/applications','/api/input'].includes(path)&&oversizedBody)throw new Problem(400,'Тело запроса не требуется.');
      if(!live){
        if(method!=='POST'||path!=='/api/demo')reject();
        limit('demo',6);
        if(testing)throw new Problem(429,'Уже идёт проверка.');
        testing=true;
        try{return ok(await simulateBrowser())}finally{testing=false}
      }
      if(method==='POST'&&path==='/api/session'&&publicIntake){
        limit('sessions:'+ip,8);return ok(jobs.mint());
      }
      if(!token||token.length!==43)reject();
      if(method==='GET'&&path==='/api/status')return ok(jobs.status(token));
      if(method==='POST'&&path==='/api/terms')return ok(await jobs.terms(token));
      if(method==='POST'&&path==='/api/applications'){
        if(testing)throw new Problem(429,'Сервер проходит проверку. Повторите позже.');
        limit('applications:'+ip,6);
        return respond(202,await jobs.start(token,req.headers['x-terms'],()=>readForm(req)));
      }
      // Only the session that created this application can see or act on it.
      // No job identifiers or cross-session operations are accepted.
      if(method==='GET'&&path==='/api/screen'){
        limit('screen:'+ip,70);
        return respond(200,await jobs.screen(token),'image/jpeg');
      }
      if(method==='POST'&&path==='/api/input'){
        limit('input:'+ip,90);
        if(!/^application\/json(?:;|$)/i.test(req.headers['content-type']||''))throw new Problem(415,'Требуется JSON.');
        return ok(await jobs.input(token,await readInput(req)));
      }
      if(method==='POST'&&path==='/api/submit')return respond(202,jobs.submit(token));
      if(method==='POST'&&path==='/api/cancel')return ok(await jobs.cancel(token));
    }
    throw new Problem(404,'Страница не найдена.');
  }catch(e){
   if(e instanceof Problem)respond(e.status,{error:e.message});
   else respond(503,{error:'Сервис временно недоступен. Проверьте статус обращения.'});
  }
 });
 server.on('close',()=>void jobs.close());
 return server;
}

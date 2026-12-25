import {createServer} from 'node:http';
import {readFile} from 'node:fs/promises';
import {timingSafeEqual,createHash} from 'node:crypto';
import {createJobs,Problem} from './jobs.mjs';
import {simulate} from './demo.mjs';
import {viewport,probeForm} from './browser.mjs';
const methods=['GET','POST','OPTIONS'];
const allowed='/autoteka-review/';
const reject=()=>{throw new Problem(403,'Нет доступа.')};
const digest=value=>createHash('sha256').update(value).digest();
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
export function applicationServer({mode,site,api,processor='',operatorKey='',operatorHash='',publicIntake=false,trustProxy=false,
  jobs=createJobs(),simulateBrowser=simulate,serveSite=false}){
 const front=safeUrl(site),own=safeUrl(api,{originOnly:true});
 if(!['live','demo'].includes(mode))throw Error('Explicit service mode required');
 if(operatorHash&&!/^[a-f0-9]{64}$/.test(operatorHash))throw Error('Incorrect operator key hash');
 if(mode==='live'&&((!operatorHash&&operatorKey.length<32)||!processor.trim()))throw Error('Live deployment requires operator credentials and processor identity.');
 const keyHash=operatorHash?Buffer.from(operatorHash,'hex'):digest(operatorKey);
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
    const files={'/operator':['operator.html','text/html'],'/operator.css':['operator.css','text/css'],'/operator.js':['operator.js','text/javascript']};
    if(method==='GET'&&Object.hasOwn(files,path)&&live){
      const [name,type]=files[path];
      return respond(200,await readFile(new URL(name,import.meta.url)),type+'; charset=utf-8');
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
      if(method==='GET'&&path==='/api/config')return ok({mode,processor,publicIntake:live&&publicIntake});
      protectedRequest();
      if(method==='POST'&&origin!==front.origin)reject();
      if(path!=='/api/applications'&&oversizedBody)throw new Problem(400,'Тело запроса не требуется.');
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
      if(!token)reject();
      if(method==='GET'&&path==='/api/status')return ok(jobs.status(token));
      if(method==='POST'&&path==='/api/terms')return ok(await jobs.terms(token));
      if(method==='POST'&&path==='/api/applications'){
        if(testing)throw new Problem(429,'Сервер проходит проверку. Повторите позже.');
        limit('applications:'+ip,12);
        return respond(202,await jobs.start(token,req.headers['x-terms'],()=>readForm(req)));
      }
    }else if(path.startsWith('/ops/')&&live){
      protectedRequest();
      if((origin&&origin!==own.origin)||(method==='POST'&&origin!==own.origin))reject();
      if(!token||!timingSafeEqual(keyHash,digest(token))){limit('login:'+ip,6);reject()}
      if(method==='GET'&&path==='/ops/jobs')return ok({mode,publicIntake,jobs:jobs.list()});
      if(method==='POST'&&['/ops/probe','/ops/selftest'].includes(path)){
        if(oversizedBody)throw new Problem(400,'Данные не требуются.');
        if(testing||jobs.list().some(j=>['preparing','verification','submitting'].includes(j.state)))throw new Problem(429,'Сервер занят.');
        limit('probes',4);testing=true;
        try{return ok(await (path==='/ops/probe'?probeForm():simulateBrowser()))}finally{testing=false}
      }
      if(method==='POST'&&path==='/ops/invite'){
        const {token,expiresAt}=jobs.mint();
        return ok({link:front.href+'#apply='+token,expiresAt});
      }
      const match=/^\/ops\/([0-9a-f]{24})\/(screen|input|submit|cancel)$/.exec(path);
      if(!match)reject();
      const [,id,op]=match;
      if(op==='screen'&&method==='GET')return respond(200,await jobs.screen(id),'image/jpeg');
      if(method==='POST'&&op==='input')return ok(await jobs.input(id,await readInput(req)));
      if(method==='POST'&&op==='submit')return respond(202,jobs.submit(id));
      if(method==='POST'&&op==='cancel')return ok(await jobs.cancel(id));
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

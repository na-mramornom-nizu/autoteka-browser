import {applicationServer} from './http.mjs';

const env=process.env;
const port=Number(env.PORT||4310);
const address=env.HOST||'127.0.0.1';
const mode=env.REVIEW_MODE||'demo';
const api=env.REVIEW_PUBLIC_ORIGIN||(env.RENDER_EXTERNAL_HOSTNAME?'https://'+env.RENDER_EXTERNAL_HOSTNAME:'http://127.0.0.1:'+port);
const site=env.REVIEW_FRONTEND||api+'/autoteka-review/';
if(mode==='live' && (!api.startsWith('https://')||!site.startsWith('https://')) && !['127.0.0.1','localhost'].includes(address))
  throw Error('HTTPS required for hosted live mode');
if(mode==='live' && !/^[a-f0-9]{64}$/.test(env.REVIEW_OPERATOR_SHA256||'') && !/^[\w-]{32,160}$/.test(env.REVIEW_OPERATOR_KEY||''))throw Error('Missing secure operator key.');
const app=applicationServer({mode,api,site,serveSite:!env.REVIEW_FRONTEND,processor:env.REVIEW_PROCESSOR,
  operatorHash:env.REVIEW_OPERATOR_SHA256,operatorKey:env.REVIEW_OPERATOR_KEY,publicIntake:env.REVIEW_PUBLIC_INTAKE==='true',trustProxy:!!env.RENDER_EXTERNAL_HOSTNAME});
app.listen(port,address,()=>console.log('Review service started · '+mode+' · '+port));
function stop(){
 app.close(()=>process.exit(0));
 setTimeout(()=>process.exit(1),12000).unref();
}
process.once('SIGINT',stop);
process.once('SIGTERM',stop);

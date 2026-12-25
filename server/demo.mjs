// The demo never accepts user data and has no path to a live submission.
import {openBrowser} from './browser.mjs';
import {feedback,readTerms} from './terms.mjs';
import {validateApplication} from './validate.mjs';
export const demoFields={vin:'TEST0000000000001',plate:'А001АА00',website:'autoteka.ru',name:'Тестовый Заявитель',
 phone:'+70000000000',email:'synthetic@example.invalid',role:'owner',body:'Технический тест на изолированной странице. Обращение не регистрируется.'};
export const fileNames=['attachment_pts_1','attachment_pts_2','attachment_sts_1','attachment_sts_2','attachment_gibdd'];
export function demoForm(){
 const form=new FormData();
 for(const [k,v] of Object.entries(demoFields))form.set(k,v);
 for(const k of ['privacy','rules','info','send'])form.set(k,'true');
 for(let i=0;i<5;i++)form.set('file'+i,new File(['%PDF-1.6\n% test document '+i+'\n%%EOF'],'demo'+i+'.pdf',{type:'application/pdf'}));
 return form;
}
export function fixture(check=false){
 return '<!doctype html><meta charset="utf-8"><h1>Локальная проверка</h1>'+
 '<form name="feedback" action="" method="post" enctype="multipart/form-data">'+
 '<select name="emailsubject"><option value="4">Обращение по Истории ТС</option></select>'+
 '<input name="subject" type="hidden" value="Обращение по Истории ТС">'+
 ['vin_code','auto_number','vincode_sorce','yourname','phone','youremail'].map(name=>'<input name="'+name+'" required>').join('')+
 '<textarea name="yourmessage"></textarea>'+
 fileNames.map(name=>'<input name="'+name+'" id="'+name+'" type="file" required>').join('')+
 ['privacy','rules_agree','information_agree'].map(name=>'<input name="'+name+'" type="checkbox" required value="1">').join('')+
 (check?'<div class="local-captcha">Проверка с участием оператора</div>':'')+
 '<input type="submit" id="submitBtn" value="Отправить"></form>'+
 ['dialog_agreement','dialog_rules','dialog-message'].map(id=>'<div id="'+id+'">'+
 'Синтетический тест обработки персональных данных. Учебная форма. Заявитель — собственник. В Аудатэкс данные не отправляются.</div>').join('');
}
export function offlineForm(html,callback){
 return async route=>{
   const request=route.request();
   if(request.url()!==feedback)return route.abort();
   const body=request.method()==='POST'?await callback(request.postDataBuffer()):html;
   await route.fulfill({status:200,contentType:'text/html; charset=utf-8',body});
 };
}
export async function simulate(){
 const html=fixture();
 let posts=0,ok=false;
 const instance=await openBrowser({onPost:()=>true,offlineHandler:offlineForm(html,buf=>{
   posts++;
   const raw=buf.toString();
   ok=fileNames.every((name,i)=>raw.includes('name="'+name+'"') && raw.includes('test document '+i))&&
     ['vin','plate','website','name','phone','email','body'].every(k=>raw.includes(demoFields[k]))&&
     (raw.match(/filename="/g)||[]).length===5;
   return '<main>Обращение принято. Номер обращения 12345</main>';
 })});
 try{
   const data=await validateApplication(demoForm());
   const prepared=await instance.prepare(data,readTerms(html).version);
   if(prepared.state!=='ready')throw Error('Demo unavailable');
   const result=await instance.submit();
   if(!ok||posts!==1||result.state!=='accepted')throw Error('Demo failed');
   return {state:'simulated'};
 }finally{await instance.close()}
}

export const AUD='https://audatex.ru/address/feedback', AUTO='https://autoteka.ru/feedback';
export const roles={owner:'Собственник',agent:'Представитель собственника',company:'Представитель организации-собственника'};
export const types={estimate:'Расчёт стоимости ремонта',accident:'ДТП',other:'Другое событие'};
export const reasons={verify:'Проверить исходные сведения',vin:'Возможная ошибка в VIN',duplicate:'Возможный дубль или другая версия',wrong:'Расхождение с документами',test:'Учебный или ошибочный расчёт'};
const clean=s=>String(s??'').replace(/[\u0000-\u0008\u000b-\u001f\u007f\u202a-\u202e\u2066-\u2069]/g,'').trim();
export const isAud=e=>e.kind==='estimate' && (!e.source || /^(audatex|аудат[эе]кс)$/i.test(e.source.trim()));
export function isDate(d){
  if (!/^\d\d\.\d\d\.\d{4}$/.test(d)) return false;
  const [day,m,y]=d.split('.').map(Number), dt=new Date(y,m-1,day);
  return y>=1900 && dt<=new Date() && dt.getFullYear()===y && dt.getMonth()===m-1 && dt.getDate()===day;
}
const dateKey=d=>d.split('.').reverse().join('');
export function chronology(events){
  const crashes=events.filter(e=>e.selected&&e.kind==='accident'&&isDate(e.date)).map(e=>e.date).sort((a,b)=>dateKey(a).localeCompare(dateKey(b)));
  if(!crashes.length)return '';
  const early=events.filter(e=>e.selected&&isAud(e)&&isDate(e.date)&&dateKey(e.date)<dateKey(crashes[0])).map(e=>e.date);
  if(!early.length)return '';
  return (early.length===1?'Расчёт от '+early[0]+' составлен до первого выбранного ДТП':'Даты расчётов ('+early.join(', ')+') предшествуют дате первого выбранного ДТП')+' ('+crashes[0]+'). Прошу уточнить, по какому основанию выполнена оценка и как установлена связь с автомобилем.';
}
export function eventIssue(v,events){
  if (!/^[A-HJ-NPR-Z0-9]{17}$/.test(v.vin)) return 'Сверьте VIN. Нужны 17 латинских букв и цифр, без I, O и Q.';
  if(v.plate&&!/^[А-ЯЁA-Z0-9 -]{3,24}$/i.test(v.plate))return 'Проверьте госномер по СТС.';
  if(v.reportDate&&!isDate(v.reportDate))return 'Проверьте дату отчёта. Нужна прошедшая или сегодняшняя дата.';
  const selected=events.filter(e=>e.selected);
  if(!selected.length)return 'Выберите хотя бы одну запись для проверки или добавьте её вручную.';
  for(const [i,e] of selected.entries()){
    if(!isDate(e.date))return 'Уточните дату выбранной записи № '+(i+1)+' в формате ДД.ММ.ГГГГ.';
    if(v.reportDate&&dateKey(e.date)>dateKey(v.reportDate))return 'Дата записи № '+(i+1)+' позже даты отчёта. Сверьте обе даты с PDF.';
    if(!clean(e.title))return 'Укажите название записи от '+e.date+'.';
    if(e.reason && e.reason!=='verify'&&clean(e.note).length<10)return 'Опишите расхождение от '+e.date+' и укажите подтверждающие сведения. Если их нет, выберите «Проверить исходные сведения».';
  }
  return '';
}
export function contactIssue(v,p){
  if(!/^[A-HJ-NPR-Z0-9]{17}$/.test(v.vin))return 'Сверьте VIN в отчёте.';
  const unusual=/[\x00-\x1f\x7f\u202a-\u202e\u2066-\u2069]/u;
  if(p.name.trim().length>200||unusual.test(p.name))return 'Проверьте ФИО.';
  if(p.email.trim().length>254||unusual.test(p.email))return 'Проверьте электронную почту.';
  if(unusual.test(p.phone))return 'Проверьте номер телефона.';
  if(!/^[А-ЯЁA-Z0-9 -]{3,24}$/iu.test(v.plate))return 'Для переноса в форму укажите госномер по СТС.';
  if(!p.name.trim()||!/\p{L}/u.test(p.name))return 'Укажите ФИО заявителя.';
  if(!/^\+?[\d\s().-]{7,32}$/.test(p.phone)||!/^\d{7,15}$/.test(p.phone.replace(/\D/g,'')))return 'Проверьте номер телефона.';
  if(!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(p.email))return 'Проверьте электронную почту.';
  return '';
}
export function transfer(v,p,body){
  const err=contactIssue(v,p);
  if(err)throw Error(err);
  if(!clean(body)||clean(body).length>50000)throw Error('Для переноса нужен текст длиной от 1 до 50 000 знаков.');
  return {format:'audatex-review-v1',vin:v.vin,plate:v.plate,website:'autoteka.ru',name:p.name.trim(),phone:p.phone.trim(),email:p.email.trim(),body:clean(body)};
}
export function letters(v,events,p){
  const selected=events.filter(e=>e.selected), repairs=selected.filter(isAud), other=selected.filter(e=>!isAud(e));
  const crashes=other.filter(e=>e.kind==='accident');
  const owner=roles[p.role]||roles.owner;
  const intro=['Здравствуйте!','Прошу проверить сведения в отчёте Автотеки'+(v.reportDate?' от '+v.reportDate:'')+' по автомобилю '+[clean(v.vehicle),'VIN '+v.vin,v.plate?'госномер '+v.plate:''].filter(Boolean).join(', ')+'.'];
  const notes=[p.context?.trim()?'Дополнительные обстоятельства и подтверждающие документы\n'+clean(p.context):''];
  const sign=['Прошу направить мотивированный ответ по каждой записи на электронную почту, указанную в форме. Если сведений недостаточно, прошу сообщить, какие документы нужны для проверки.',[owner,clean(p.name)].filter(Boolean).join(' · ')];
  const items=list=>list.map((e,i)=>{
    const what=[e.title+' от '+e.date,clean(e.amount),e.page?'стр. '+e.page:''].filter(Boolean).join(', ')+'.';
    const reason=e.reason&&e.reason!=='verify'?reasons[e.reason]+'.':'';
    return [(i+1)+'. '+what,clean(e.detail),clean(e.check),reason,clean(e.note)].filter(Boolean).join(' ');
  }).join('\n\n');
  const build=list=>list.filter(Boolean).join('\n\n');
  const result=[];
  if(repairs.length)result.push({key:'audatex',title:'Audatex',count:repairs.length,link:AUD,guide:'Выберите «Обращение по Истории ТС». Сайт отчёта — autoteka.ru.',body:build([
    ...intro,'Оспариваю корректность указанных ниже сведений о расчётах ремонта и прошу провести проверку по исходным электронным делам.',items(repairs),
    crashes.length?'В том же отчёте отдельно отмечено ДТП ('+crashes.map(e=>e.date).join(', ')+'). Прошу проверить, какие расчёты связаны с этими сведениями и на каком основании.':'',
    chronology(selected),
    'Прошу по возможности запросить подтверждение у каждого автора расчёта. Прошу указать, какие сведения подтвердились, а какие не удалось подтвердить, и требуется ли дополнительная проверка.',
    'Прошу сверить VIN, даты, источник, номера и статусы дел, коды деталей, объём работ и суммы. Прошу проверить, не попали ли в историю предварительные, отменённые или ошибочно привязанные калькуляции.'+(repairs.length>1?' Прошу уточнить, являются ли приведённые расчёты редакциями одного дела или самостоятельными оценками.':''),
    p.safety?'Прошу проверить, какие позиции калькуляций могли повлиять на оценку безопасности автомобиля, и корректность их отнесения к этому VIN.':'',
    ...notes,'Если ошибка подтвердится, прошу исправить данные, исключить недостоверные записи из выдачи «Истории ТС», прекратить передачу ошибочных сведений партнёрам и сообщить о порядке обновления отчёта Автотеки.',...sign])});
  if(other.length||p.safety)result.push({key:'autoteka',title:'Автотека',count:other.length,link:AUTO,guide:crashes.length?'Выберите «Содержание отчета» → «ДТП». Укажите дату '+crashes[0].date+'. Для разных дат сайт может запросить отдельные обращения.':'Выберите «Содержание отчета» → «Прочее».',body:build([
    ...intro,other.length?'Прошу уточнить источник каждой спорной записи, проверить даты, описание событий и их привязку к автомобилю.\n\n'+items(other):'',
    repairs.length?'Для сопоставления прошу учесть указанные в отчёте расчёты ремонта от '+repairs.map(r=>r.date).join(', ')+'. Прошу проверить, как сведения о расчётах сгруппированы по событиям, и разъяснить основания такой группировки.':'',
    chronology(selected),
    p.safety?'Прошу проверить обоснованность вывода о влиянии повреждений на безопасность, сообщить, какие конкретно сведения легли в его основу и как учтены возможные разные версии смет. Сам факт расчёта не подтверждает выполнение ремонта или текущее техническое состояние автомобиля.':'',
    ...notes,'При подтверждении ошибки прошу внести исправления, исключить неверные сведения из отчёта и пересмотреть связанные выводы. Если исправление возможно только у первичного источника, прошу указать порядок обращения к нему.',...sign])});
  return result;
}
export const firmLetter='Здравствуйте!\n\nПросим разъяснить условия нашего договора AudaPad Web. На каком этапе сведения о расчёте включаются в AudaHistory и становятся доступны партнёрам, в том числе Автотеке? Учитываются ли предварительный просмотр, калькуляции без пересылки, копии, последующие редакции и отменённые дела?\n\nПросим сообщить, предусмотрен ли для нашей организации официальный порядок ограничения передачи партнёрам, в том числе для отдельного дела. При наличии такой возможности просим указать необходимые настройки, права, договорные условия и порядок исключения тестовых или ошибочных калькуляций. Также просим разъяснить назначение флажков «Личное» и «Видимость для партнерств» и порядок исправления ранее переданных ошибочных сведений автором расчёта.\n\nПросим указать, какие подтверждения требуются от СТО и собственника и как проверить результат исправления.';


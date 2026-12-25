(() => {
  'use strict';
  const by = id => document.getElementById(id);
  const statuses = new Map([
    ['idle','Ожидает подготовки'], ['preparing','Заполняется форма'],
    ['verification','Нужна проверка'], ['submitting','Отправляется'],
    ['accepted','Принято'], ['rejected','Отклонено'], ['failed','Ошибка'],
    ['expired','Срок истёк'], ['unknown','Статус не подтверждён']
  ]);
  let session = null;
  let view = null;
  let inviteTimeout;

  function message(text = '', ok = false) {
    const n = by('notice');
    n.textContent = text;
    n.className = ok ? 'success' : 'error';
    n.hidden = !text;
  }

  function hideLink() {
    clearTimeout(inviteTimeout);
    by('share').hidden = true;
    by('link').value = '';
    by('expiry').textContent = '';
    by('copyInfo').textContent = '';
  }

  function renderControls() {
    const busy = !view || !view.ready || view.busy || document.hidden;
    for (const id of ['up','down','submit','cancel']) by(id).disabled = busy;
    by('screen').classList.toggle('busy',busy);
    by('close').disabled = !!view?.busy;
  }

  function releaseScreen() {
    if (!view) return;
    clearInterval(view.timer);
    view.frameRequest?.abort();
    view.frameRequest = null;
    const img = by('screen');
    img.onload = img.onerror = null;
    img.removeAttribute('src');
    img.hidden = true;
    if (view.url) URL.revokeObjectURL(view.url);
    view.url = null;
    view.ready = false;
    by('placeholder').hidden = false;
    by('frameState').textContent = '';
    renderControls();
  }

  function closeScreen() {
    if (view) releaseScreen();
    view = null;
    by('activeJob').textContent = '';
    by('viewer').hidden = true;
    renderControls();
  }

  function reset(error = '') {
    const old = session;
    session = null;
    if (old) {
      old.key = '';
      old.controller.abort();
      old.listRequest?.abort();
      old.jobs = [];
      old.decided.clear();
      clearInterval(old.timer);
    }
    closeScreen();
    hideLink();
    message();
    by('jobs').replaceChildren();
    for (const id of ['mode','intake','total','updated']) by(id).textContent = '';
    by('desk').hidden = by('leave').hidden = true;
    by('password').value = '';
    by('enter').disabled = by('password').disabled = by('invite').disabled = false;
    by('login').hidden = false;
    by('loginError').textContent = error;
    by('loginError').hidden = !error;
  }

  class ServiceError extends Error {
    constructor(message, status) {
      super(message);
      this.status = status;
    }
  }

  async function request(s,path,{method='GET',json,screen=false,signal}={}) {
    const headers = {Authorization:'Bearer '+s.key, 'X-Review':'1'};
    if (json !== undefined) headers['Content-Type']='application/json';
    const result = await fetch('/ops/'+path,{
      method,headers,cache:'no-store',credentials:'omit',mode:'same-origin',redirect:'error',
      referrerPolicy:'no-referrer',signal:signal || s.controller.signal,
      body:json===undefined?undefined:JSON.stringify(json)
    });
    if (screen && result.ok && /^image\/jpeg(?:;|$)/i.test(result.headers.get('content-type')||'')) {
      return result.blob();
    }
    const data = await result.json().catch(()=>null);
    if (!result.ok || data?.error || screen) {
      const error = typeof data?.error === 'string' ? data.error : 'Сервер не подтвердил операцию. Проверьте очередь.';
      throw new ServiceError(error,result.status);
    }
    return data;
  }

  function failed(s, err, fallback = 'Нет ответа от сервера. Проверьте подключение.') {
    if (session !== s) return;
    const text = err instanceof ServiceError ? err.message : fallback;
    if (!s.authenticated || err.status===401 || err.status===403) {
      reset(text);
      return;
    }
    closeScreen();
    renderQueue(s);
    message(text);
  }

  function formatTime(value) {
    const date = new Date(value);
    if (!Number.isFinite(date.getTime())) return 'Время не указано';
    return date.toLocaleString('ru-RU',{day:'2-digit',month:'2-digit',year:'numeric',hour:'2-digit',minute:'2-digit'});
  }

  function element(tag,text,css) {
    const node=document.createElement(tag);
    if (css) node.className=css;
    node.textContent=text;
    return node;
  }

  function renderQueue(s) {
    by('total').textContent = String(s.jobs.length);
    by('empty').hidden = s.jobs.length>0;
    const rows = document.createDocumentFragment();
    for (const job of s.jobs) {
      const selected = view?.id===job.id;
      const row = element('article','',selected?'job current':'job');
      const name = element('span',job.id);
      if (job.reference) name.append(element('small','Номер обращения · '+job.reference));
      const state = statuses.has(job.state) ? job.state : 'unknown';
      const status = document.createElement('span');
      status.append(element('span',statuses.get(state),'badge '+state));
      row.append(name,element('span',formatTime(job.createdAt)),status);
      if (state==='verification' && !s.decided.has(job.id)) {
        const open = element('button',selected?'Экран открыт':'Открыть сессию','compact');
        open.type = 'button';
        open.disabled = selected || !!view?.busy;
        open.addEventListener('click',event=>{
          if (!event.isTrusted || session!==s || view?.busy || s.decided.has(job.id)) return;
          openScreen(s,job.id);
        });
        row.append(open);
      } else {
        row.append(element('small',state==='verification'?'Сверьте статус':'—'));
      }
      rows.append(row);
    }
    by('jobs').replaceChildren(rows);
  }

  async function refreshJobs(s,replace = false) {
    if (session!==s || (s.listRequest && !replace)) return;
    s.listRequest?.abort();
    const req=s.listRequest=new AbortController();
    try {
      const data=await request(s,'jobs',{signal:req.signal});
      if (req.signal.aborted || session!==s) return;
      if (!Array.isArray(data?.jobs) || !['demo','live'].includes(data.mode) ||
          data.jobs.some(j=>!j || typeof j.id!=='string' || !/^[A-Za-z0-9_-]+$/.test(j.id))) {
        throw new ServiceError('Не удалось прочитать очередь заявок.');
      }
      s.jobs=data.jobs;
      if (view && !s.jobs.some(j=>j.id===view.id && j.state==='verification')) closeScreen();
      by('mode').textContent = data.mode==='live' ? 'Рабочий режим' : 'Демонстрационный режим';
      by('mode').className='badge '+data.mode;
      s.live=data.mode==='live';
      by('intake').textContent=data.publicIntake?'Открытый приём заявок':'Приём по приглашениям';
      by('updated').textContent='Обновлено в '+new Date().toLocaleTimeString('ru-RU');
      if (!s.authenticated) {
        s.authenticated=true;
        by('login').hidden=true;
        by('desk').hidden=by('leave').hidden=false;
        s.timer=setInterval(()=>refreshJobs(s),5000);
      }
      renderQueue(s);
    } catch (error) {
      if (req.signal.aborted || session!==s) return;
      s.jobs=[];
      by('updated').textContent='Не удалось обновить очередь';
      failed(s,error);
    } finally {
      if (s.listRequest===req) s.listRequest=null;
    }
  }

  function login(event) {
    if (session || !event.isTrusted) return;
    const key=by('password').value;
    by('password').value='';
    if (!key.trim()) return reset('Введите пароль сотрудника.');
    by('loginError').hidden=true;
    by('enter').disabled=by('password').disabled=true;
    session={key,controller:new AbortController(),jobs:[],decided:new Set(),authenticated:false};
    refreshJobs(session);
  }

  async function invite(event) {
    const s=session;
    if (!event.isTrusted || !s?.authenticated || by('invite').disabled) return;
    by('invite').disabled=true;
    hideLink();
    message();
    try {
      const result=await request(s,'invite',{method:'POST'});
      if (session!==s) return;
      const expiry=new Date(result?.expiresAt).getTime(), delay=expiry-Date.now();
      if (typeof result?.link!=='string' || !result.link || !Number.isFinite(delay) || delay<=0) {
        throw new ServiceError('Не удалось получить действующую ссылку.');
      }
      by('link').value=result.link;
      by('expiry').textContent='Действует до '+formatTime(expiry);
      by('copyInfo').textContent='Передайте ссылку только заявителю. Не размещайте её в открытом доступе.';
      by('share').hidden=false;
      inviteTimeout=setTimeout(hideLink,Math.min(delay,2147483647));
    } catch (error) {
      failed(s,error);
    } finally {
      if (session===s) by('invite').disabled=false;
    }
  }

  async function copy(event) {
    const value=by('link').value;
    const s=session;
    if (!event.isTrusted || !s?.authenticated || !value) return;
    try {
      await navigator.clipboard.writeText(value);
      if (s===session && value===by('link').value) by('copyInfo').textContent='Ссылка скопирована. Передайте её заявителю.';
    } catch {
      if (s!==session || value!==by('link').value) return;
      by('link').select();
      by('copyInfo').textContent='Скопируйте выделенную ссылку сочетанием Ctrl+C или через меню устройства.';
    }
  }

  const endpoint=(v,action)=>encodeURIComponent(v.id)+'/'+action;

  async function frame(v) {
    if (view!==v || document.hidden || v.busy || v.frameRequest) return;
    const req=v.frameRequest=new AbortController();
    try {
      const blob=await request(v.session,endpoint(v,'screen'),{screen:true,signal:req.signal});
      if (req.signal.aborted || view!==v || document.hidden) return;
      const img=by('screen');
      const prev=v.url;
      const url=v.url=URL.createObjectURL(blob);
      img.onload=()=>{
        if (view!==v || v.url!==url || document.hidden) return;
        by('placeholder').hidden=true;
        img.hidden=false;
        v.ready=true;
        by('frameState').textContent='Экран обновляется каждые 2 секунды';
        renderControls();
      };
      img.onerror=()=>{
        if (view===v && v.url===url) failed(v.session,new ServiceError('Не удалось отобразить экран браузера.'));
      };
      img.src=url;
      if (prev) URL.revokeObjectURL(prev);
    } catch (error) {
      if (req.signal.aborted || view!==v) return;
      failed(v.session,error);
    } finally {
      if (v.frameRequest===req) v.frameRequest=null;
    }
  }

  function resumeScreen(v) {
    if (view!==v || document.hidden) return;
    clearInterval(v.timer);
    frame(v);
    v.timer=setInterval(()=>frame(v),2000);
  }

  function openScreen(s,id) {
    if (!s.jobs.some(j=>j.id===id && j.state==='verification')) return;
    closeScreen();
    message();
    view={id,session:s,ready:false,busy:false,url:null};
    by('activeJob').textContent='Заявка '+id;
    by('placeholder').textContent='Загрузка экрана…';
    by('viewer').hidden=false;
    renderControls();
    renderQueue(s);
    by('viewer').scrollIntoView({block:'start'});
    resumeScreen(view);
  }

  function authorized(event) {
    return event.isTrusted && !document.hidden && view?.ready && !view.busy &&
      session===view.session && !session.decided.has(view.id);
  }

  async function sendInput(v,json) {
    const s=v.session;
    v.busy=true;
    v.frameRequest?.abort();
    v.frameRequest=null;
    by('frameState').textContent='Обновляем экран…';
    renderControls();
    try {
      await request(s,endpoint(v,'input'),{method:'POST',json});
      if (view!==v) return;
      v.busy=false;
      v.ready=false;
      renderControls();
      frame(v);
    } catch (error) {
      if (view===v) failed(s,error);
    }
  }

  function clickScreen(event) {
    if (!authorized(event) || event.button!==0 || !event.detail) return;
    const rect=event.currentTarget.getBoundingClientRect();
    const x=Math.floor((event.clientX-rect.left)*1120/rect.width);
    const y=Math.floor((event.clientY-rect.top)*800/rect.height);
    if (x>=0 && x<1120 && y>=0 && y<800) sendInput(view,{type:'click',x,y});
  }

  async function decide(event,action) {
    if (!authorized(event)) return;
    const v=view, s=v.session;
    const submit=action==='submit';
    const confirmText=submit ?
      (s.live?'Подтверждаете проверку данных и отправку обращения с документами в Audatex?':'Выполнить демонстрационную отправку?') :
      'Отказаться от подачи обращения?';
    if (!window.confirm(confirmText) || view!==v || !authorized(event)) return;
    s.decided.add(v.id);
    closeScreen();
    renderQueue(s);
    message(submit?'Запрошена отправка. Ожидаем статус заявки.':'Запрошена отмена подачи.',true);
    try {
      await request(s,endpoint(v,action),{method:'POST'});
    } catch (error) {
      failed(s,error,'Ответ не получен. Перед дальнейшими действиями уточните статус заявки.');
    } finally {
      if (session===s) refreshJobs(s,true);
    }
  }

  by('enter').addEventListener('click',login);
  by('password').addEventListener('keydown',e=>{ if (e.key==='Enter' && !e.repeat) login(e); });
  by('leave').addEventListener('click',()=>reset());
  by('invite').addEventListener('click',invite);
  by('copy').addEventListener('click',copy);
  by('hideLink').addEventListener('click',hideLink);
  by('close').addEventListener('click',()=>{
    if (!view || view.busy) return;
    closeScreen();
    renderQueue(session);
  });
  by('screen').addEventListener('click',clickScreen);
  by('up').addEventListener('click',e=>{if(authorized(e)) sendInput(view,{type:'scroll',dy:-400});});
  by('down').addEventListener('click',e=>{if(authorized(e)) sendInput(view,{type:'scroll',dy:400});});
  by('submit').addEventListener('click',e=>decide(e,'submit'));
  by('cancel').addEventListener('click',e=>decide(e,'cancel'));
  document.addEventListener('visibilitychange',()=>{
    if (!view) return;
    if (document.hidden) releaseScreen();
    else resumeScreen(view);
  });
  window.addEventListener('pagehide',()=>reset());
  reset();
})();

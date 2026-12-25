import { createHash } from 'node:crypto';
import { contactIssue } from '../src/letters.mjs';

const target = 'https://audatex.ru/address/feedback';
const sessions = new WeakMap();
const fields = {
  vin: 'vin_code', plate: 'auto_number', website: 'vincode_sorce', name: 'yourname',
  body: 'yourmessage', phone: 'phone', email: 'youremail',
};
const slots = ['attachment_pts_1', 'attachment_pts_2', 'attachment_sts_1', 'attachment_sts_2', 'attachment_gibdd'];
const approvals = ['privacy', 'rules', 'info', 'send'];
const unknown = () => ({state: 'unknown'});

function snapshot(data) {
  const consent = data?.consents;
  if (!consent || Object.keys(consent).length !== approvals.length ||
      !approvals.every(k => Object.hasOwn(consent, k) && consent[k] === true) ||
      !['owner', 'agent', 'company'].includes(data.role) || data.website !== 'autoteka.ru' ||
      !Object.keys(fields).every(k => typeof data[k] === 'string' && data[k].trim()) ||
      data.body.length > 50000 || contactIssue(data, data) ||
      !Array.isArray(data.attachments) || data.attachments.length !== slots.length) throw Error();
  const values = Object.fromEntries(Object.keys(fields).map(k => [k, data[k]]));
  const files = slots.map((_, i) => {
    const {name, mimeType, buffer} = data.attachments[i];
    if (typeof name !== 'string' || /[\\/\p{Cc}\p{Cf}]/u.test(name) ||
        !/\.(docx?|jpg|png|gif|pdf)$/i.test(name) || !mimeType || typeof mimeType !== 'string' ||
        !Buffer.isBuffer(buffer) || !buffer.length || buffer.length > 2_000_000) throw Error();
    return {name, mimeType, buffer: Buffer.from(buffer)};
  });
  return {values, files};
}

// Keep references to this exact document and its original controls. A navigation
// invalidates the handle, even if the new URL and markup look identical.
function bindForm({target, fields, slots}) {
  const form = document.querySelector('form[name=feedback]');
  const label = 'Обращение по Истории ТС';
  const must = ok => { if (!ok) throw Error('Unexpected feedback form'); };
  const visible = el => el.getClientRects().length > 0 &&
    el.checkVisibility({checkOpacity: true, checkVisibilityCSS: true});
  const correctForm = () => location.href === target && form?.isConnected &&
    document.querySelectorAll('form[name=feedback]').length === 1 && form.name === 'feedback' &&
    form.action === target && form.method === 'post' && form.enctype === 'multipart/form-data' &&
    !form.target && !form.noValidate && !document.querySelector('base[target]') && visible(form);
  must(correctForm());
  const bindings = [];
  function control(name, types) {
    const el = form.elements.namedItem(name);
    const intact = () => el?.form === form && el.name === name && form.elements.namedItem(name) === el &&
      types.includes(el.type) && !el.matches(':disabled') && !el.readOnly && (el.type === 'hidden' || visible(el));
    must(intact());
    bindings.push(intact);
    return el;
  }
  const topic = control('emailsubject', ['select-one']);
  const subject = control('subject', ['hidden']);
  const history = () => topic.value === '4' && topic.selectedOptions[0]?.text.trim() === label &&
    !topic.selectedOptions[0].disabled && subject.value === label;
  must([...topic.options].filter(o => o.value === '4' && o.text.trim() === label && !o.disabled).length === 1);
  if (topic.value !== '4') {
    topic.value = '4';
    topic.dispatchEvent(new Event('change', {bubbles: true}));
  }
  must(history());
  const inputs = Object.entries(fields).map(([key, name]) =>
    [key, control(name, key === 'body' ? ['textarea'] : ['text', 'email', 'tel', 'url'])]);
  const uploads = slots.map(name => control(name, ['file']));
  const consents = ['privacy', 'rules_agree', 'information_agree'].map(name => control(name, ['checkbox']));
  const button = form.querySelector('#submitBtn[type=submit]');
  const intact = () => correctForm() && history() && bindings.every(check => check()) &&
    uploads.every((el, i) => el.id === slots[i] && !el.multiple) &&
    consents.every(el => el.required && el.value === '1') &&
    button?.form === form && visible(button) && !button.disabled && button.type === 'submit' &&
    button.value.trim() === 'Отправить' && !button.formNoValidate &&
    !['formmethod', 'formaction', 'formtarget', 'formenctype'].some(attr => button.hasAttribute(attr));
  must(intact() && inputs.every(([, el]) => !el.value.trim()) && uploads.every(el => !el.files.length) &&
    consents.every(el => !el.checked));
  let valid = () => false, clicked = false, attempted = false;
  // The operator may use the native button. Protect that path as well, including
  // changes between Playwright's actionability checks and the submit event.
  window.addEventListener('click', event => {
    if (event.target !== button) return;
    const first = !clicked && !attempted;
    clicked = true;
    if (!first || !event.isTrusted || !valid()) event.preventDefault();
  }, true);
  window.addEventListener('submit', event => {
    if (event.target !== form && event.target.name !== 'feedback') return;
    let allow = false;
    try {
      allow = !attempted && event.target === form && event.submitter === button && event.isTrusted && valid();
    } finally {
      attempted = true;
      if (!allow) event.preventDefault();
    }
  }, true);
  return {
    button, uploads,
    fill(values) {
      must(intact() && inputs.every(([key, el]) => el.maxLength < 0 || el.maxLength >= values[key].length));
      for (const [key, el] of inputs) {
        el.value = values[key];
        for (const type of ['input', 'change']) el.dispatchEvent(new Event(type, {bubbles: true}));
      }
      must(intact() && inputs.every(([key, el]) => el.value === values[key] && el.validity.valid));
    },
    async arm({values, expected}) {
      const files = uploads.map(el => el.files[0]);
      for (const [i, file] of files.entries()) {
        const {name, mimeType, hash} = expected[i];
        must(file && file.name === name && file.type === mimeType);
        const bytes = await crypto.subtle.digest('SHA-256', await file.arrayBuffer());
        must(btoa(String.fromCharCode(...new Uint8Array(bytes))) === hash);
      }
      must(intact() && !clicked && !attempted && consents.every(el => !el.checked));
      for (const el of consents) el.click();
      valid = () => intact() && inputs.every(([key, el]) => el.value === values[key] && el.validity.valid) &&
        uploads.every((el, i) => el.files.length === 1 && el.files[0] === files[i]) &&
        consents.every(el => el.checked && !el.indeterminate);
      must(valid() && !clicked && !attempted);
      // Only detect the presence of the publisher's verification UI.
      // Never access challenge frames, inputs, cookies or result tokens.
      const verification = !!form.querySelector('#feedback-captcha, .smart-captcha, .local-captcha, iframe, img[src*="captcha" i], input[name="captcha"]');
      if (verification) consents[2].scrollIntoView({block: 'center', behavior: 'instant'});
      return verification ? 'verification' : 'ready';
    },
    canSubmit: () => !clicked && !attempted && valid(),
    attempted: () => clicked || attempted,
  };
}

export async function probeControls(page) {
  const guard = await page.evaluateHandle(bindForm, {target, fields, slots});
  try {
    return await guard.evaluate(g => ({
      verification: !!document.querySelector('form[name=feedback] :is(#feedback-captcha, .smart-captcha, iframe, img[src*="captcha" i], input[name="captcha"])'),
      files: g.uploads.length,
    }));
  } finally { await guard.dispose(); }
}

export async function prepare(page, data, verifyTerms) {
  if (sessions.has(page)) throw Error('Для обращения требуется новая страница.');
  const session = {armed: false};
  sessions.set(page, session);
  try {
    const {values, files} = snapshot(data);
    const response = await page.goto(target, {waitUntil: 'load', timeout: 30000});
    if (!response?.ok() || response.request().redirectedFrom() || page.url() !== target) throw Error();
    if (verifyTerms) await verifyTerms(page);
    const guard = await page.evaluateHandle(bindForm, {target, fields, slots});
    await guard.evaluate((g, values) => g.fill(values), values);
    for (const [i, file] of files.entries()) {
      const control = await guard.evaluateHandle((g, i) => g.uploads[i], i);
      try {
        await control.asElement().setInputFiles(file, {timeout: 5000});
      } finally {
        await control.dispose();
      }
    }
    const expected = files.map(({name, mimeType, buffer}) => ({
      name, mimeType, hash: createHash('sha256').update(buffer).digest('base64'),
    }));
    const state = await guard.evaluate((g, data) => g.arm(data), {values, expected});
    session.guard = guard;
    session.armed = true;
    return {state};
  } catch {
    throw Error('Не удалось проверить и заполнить форму Audatex.');
  }
}

// Only report the status and a tightly delimited ticket number, never page text.
function receipt(target) {
  if (location.origin + location.pathname !== target) return {state: 'unknown'};
  const shown = el => el.getClientRects().length && el.checkVisibility({checkOpacity: true, checkVisibilityCSS: true});
  const form = document.querySelector('form[name=feedback]');
  const pending = form && shown(form);
  const candidates = document.querySelectorAll('p,h1,h2,h3,div,li,td,span,strong,main,section,[role=alert],[role=status]');
  let success, ticket;
  for (const el of candidates) {
    if (el.childElementCount > 3 || !shown(el) ||
        el.closest('script,style,textarea,.ui-dialog,.smart-captcha,.local-captcha,[hidden],[aria-hidden=true]') ||
        el.querySelector('form,textarea,input,iframe,script') ||
        (el.closest('form') && !el.matches('.error,.alert-danger,[role=alert]'))) continue;
    const line = el.innerText?.trim().replace(/\s+/g, ' ');
    if (!line || line.length > 500) continue;
    if (/^(?:ошибка при при[её]ме (?:письма|обращения)|не удалось отправить|неверн[а-яё]* (?:код|капч)|подтвердите,? что вы не робот|пройдите проверку|проверка не пройдена|(?:ваш[ае]? )?(?:обращение|сообщение|запрос|письмо|заявка) (?:не (?:принят|отправлен|зарегистрирован)|отклон[её]н))/i.test(line)) {
      return {state: 'rejected'};
    }
    if (pending || el.closest('form')) continue;
    const number = /^номер (?:вашего )?(?:обращения|запроса)[: ]+№?\s*(\d{1,10})[.!]?$/i.exec(line);
    if (number) ticket = number[1];
    const match = /^(?:спасибо[!., ]+)?(?:ваш[ае]? )?(?:обращение|сообщение|запрос|письмо|заявка)(?: №\s*(\d{1,10}))? (?:успешно )?(?:отправлен[оа]?|принят[оа]?|зарегистрирован[оа]?|получен[оа]?)(?: (?:к рассмотрению|в обработку))?(?:[.!,: ]+(?:(?:номер (?:вашего )?(?:обращения|запроса)|под номером)[: ]*№?\s*|№\s*)(\d{1,10}))?(?:[.!]|$)/i.exec(line);
    if (match) {
      const reference = match[1] || match[2];
      if (reference) success = {state: 'accepted', reference};
      else success ??= {state: 'accepted'};
    }
  }
  if (success && !success.reference && ticket) success.reference = ticket;
  return success ?? {state: pending ? 'pending' : 'unknown'};
}

export async function inspect(page) {
  try {
    const result = await page.evaluate(receipt, target);
    const session = sessions.get(page);
    if (session?.guard && result.state === 'pending') {
      // The form may have been replaced by a fresh copy without a receipt.
      if (await session.guard.evaluate(g => g.attempted())) session.armed = false;
    }
    if (session && result.state !== 'pending') session.armed = false;
    return result;
  } catch {
    return unknown();
  }
}

export async function submit(page) {
  const session = sessions.get(page);
  if (!session?.armed) return unknown();
  // Consume the sole automatic attempt synchronously, including timeouts.
  session.armed = false;
  try {
    const {guard} = session;
    if (page.url() !== target || !await guard.evaluate(g => g.canSubmit())) return unknown();
    const button = await guard.evaluateHandle(g => g.button);
    await button.asElement().click({timeout: 15000});
    const deadline = Date.now() + 10000;
    do {
      const result = await inspect(page);
      if (result.state !== 'pending') return result;
      await new Promise(resolve => setTimeout(resolve, 250));
    } while (Date.now() < deadline);
  } catch {
    // Navigation, cancellation or partial transport cannot establish delivery.
  }
  return unknown();
}

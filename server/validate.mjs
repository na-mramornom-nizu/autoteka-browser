import {Buffer} from 'node:buffer';
import {checkFiles} from '../src/attachments.mjs';
import {contactIssue} from '../src/letters.mjs';

const fields = ['vin','plate','website','name','phone','email','body','role'];
const approvals = ['privacy','rules','info','send'];
const uploads = ['file0','file1','file2','file3','file4'];
const allowed = new Set([...fields, ...approvals, ...uploads]);
const mime = new Map([
  ['doc','application/msword'],
  ['docx','application/vnd.openxmlformats-officedocument.wordprocessingml.document'],
  ['jpg','image/jpeg'], ['png','image/png'], ['gif','image/gif'], ['pdf','application/pdf']
]);

// Do not pass multipart parser errors, file names or submitted values to the HTTP layer.
class InvalidForm extends Error {}
const invalid = message => { throw new InvalidForm(message); };
const controls = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/u;

function extract(form) {
  if (!(form instanceof FormData)) invalid('Ожидается заполненная форма обращения.');
  const values = new Map();
  for (const [k,v] of form) {
    if (!allowed.has(k)) invalid('В форме есть лишнее поле.');
    if (values.has(k)) invalid('В форме есть повторяющееся поле.');
    values.set(k,v);
  }
  for (const key of approvals) {
    if (values.get(key) !== 'true') invalid('Подтвердите все согласия и отправку обращения.');
  }
  for (const key of fields) {
    const raw = values.get(key);
    if (typeof raw !== 'string' || !raw.trim()) invalid('Заполните все обязательные текстовые поля.');
    // FormData encodes ordinary line breaks as CRLF. Only body may contain line breaks.
    const normalized = key === 'body' ? raw.replace(/\r\n/g, '\n') : raw;
    if (controls.test(key === 'body' ? normalized.replaceAll('\n', '') : normalized)) {
      invalid('Удалите недопустимые управляющие символы из формы.');
    }
    if (!['role','website'].includes(key)) values.set(key,normalized.trim());
  }
  const input = Object.fromEntries(fields.map(k=>[k,values.get(k)]));
  if (input.website !== 'autoteka.ru') invalid('Укажите Автотеку как источник отчёта.');
  if (!['owner','agent','company'].includes(input.role)) invalid('Уточните статус заявителя.');
  if (input.body.length > 50000) invalid('Сократите текст обращения до 50 000 знаков.');
  if (!/[0-9]/.test(input.plate)) invalid('Проверьте госномер по СТС.');
  const email = input.email.normalize('NFKC');
  if (email.includes('+')) invalid('Для формы Audatex укажите адрес почты без знака «+».');
  if (/@gmail\.com$/i.test(email)) invalid('Для формы Audatex укажите почту на домене, отличном от gmail.com.');
  if (!/^\w+(?:[.-]\w+)*@\w+(?:[.-]\w+)*\.\w{2,}$/.test(input.email)) {
    invalid('Проверьте адрес электронной почты.');
  }
  if (contactIssue(input,input)) invalid('Проверьте VIN, госномер и контактные данные заявителя.');
  const files = uploads.map(k=>values.get(k));
  if (files.some(f=>!(f instanceof File))) invalid('Приложите пять файлов в предусмотренных полях.');
  if (files.some(f=>f.size>2_000_000)) invalid('Размер каждого файла не должен превышать 2 000 000 байт.');
  if (files.some(f=>controls.test(f.name))) invalid('Недопустимые символы в названии вложения.');
  return {input, files};
}

export async function validateApplication(form) {
  try {
    const {input,files} = extract(form);
    try { await checkFiles(files); }
    catch { invalid('Проверьте формат, размер и содержимое каждого из пяти файлов.'); }

    const names = ['pts-1','pts-2','sts-1','sts-2',input.role==='company'?'authorization':'report'];
    const attachments = [];
    for (const [i,file] of files.entries()) {
      const ext = file.name.split('.').at(-1).toLowerCase();
      const mimeType = mime.get(ext);
      if (!mimeType) invalid('Недопустимый формат вложения.');
      const buffer = Buffer.from(await file.arrayBuffer());
      if (!buffer.length || buffer.length !== file.size) invalid('Не удалось полностью прочитать вложение.');
      attachments.push({name:names[i]+'.'+ext,mimeType,buffer});
    }
    return {...input,attachments,consents:{privacy:true,rules:true,info:true,send:true}};
  } catch (error) {
    throw new Error(error instanceof InvalidForm ? error.message : 'Не удалось прочитать данные формы. Повторите заполнение.');
  }
}


import {unzipSync} from 'fflate';

const limit = 2 * 1024 * 1024;
const format = file => /\.(docx?|jpg|png|gif|pdf)$/i.exec(file.name)?.[1]?.toLowerCase();

function fileIssue(file) {
  if (file == null) return 'Не выбран файл';
  if (!(file instanceof File)) return 'Выберите файл с устройства';
  if (!file.size) return 'Пустой файл';
  if (file.size > limit) return 'Файл превышает 2 МБ';
  if (!format(file)) return 'Выберите DOC, DOCX, JPG, PNG, GIF или PDF';
  return '';
}

// A removed report stays removed. A change to company must never substitute
// a scanned report for the organization's authorization document.
export function audSlots(p, docs = {}, source = null) {
  const company = p.role === 'company';
  const labels = [
    p.paper ? 'ПТС · лицевая сторона' : 'ЭПТС · данные ТС',
    p.paper ? 'ПТС · оборотная сторона' : 'ЭПТС · данные собственника',
    'СТС · лицевая сторона',
    'СТС · оборотная сторона',
    company ? 'Доверенность организации' : 'Отчёт Автотеки'
  ];
  return labels.map((label, i) => {
    const file = docs[i] === undefined && i === 4 && !company ? source : docs[i] ?? null;
    return {i, label, file, issue: fileIssue(file)};
  });
}

function startsWith(bytes, ...signature) {
  return signature.every((n, k) => bytes[k] === n);
}

function wordArchive(bytes) {
  if (!startsWith(bytes, 0x50, 0x4b, 0x03, 0x04) || bytes.length < 22) return false;
  let types = 0, document = 0, macros = false;
  try {
    // All entries are excluded. fflate visits ZIP directory metadata only,
    // without inflating the document, media or embedded objects.
    unzipSync(bytes, {filter(entry) {
      if (/\/vbaProject\.bin$/i.test(entry.name)) macros = true;
      if (entry.originalSize > 0 && entry.size > 0 && entry.size <= bytes.length &&
          (entry.compression === 0 || entry.compression === 8)) {
        if (entry.name === '[Content_Types].xml') types++;
        if (entry.name === 'word/document.xml') document++;
      }
      return false;
    }});
  } catch {
    return false;
  }
  return types === 1 && document === 1 && !macros;
}

async function signatureOk(file) {
  const ext = format(file);
  const bytes = new Uint8Array(await file.slice(0, ext === 'docx' ? file.size : 16).arrayBuffer());
  switch (ext) {
    case 'docx': return wordArchive(bytes);
    case 'doc': return startsWith(bytes, 0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1);
    case 'pdf': return startsWith(bytes, 0x25, 0x50, 0x44, 0x46, 0x2d);
    case 'jpg': return startsWith(bytes, 0xff, 0xd8, 0xff);
    case 'png': return startsWith(bytes, 0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);
    case 'gif': return /^GIF8[79]a/.test(String.fromCharCode(...bytes));
    default: return false;
  }
}

export async function inspectAttachment(file) {
  try {
    const issue = fileIssue(file);
    if (issue) return issue;
    if (await signatureOk(file)) return '';
    return 'Содержимое не соответствует формату ' + format(file).toUpperCase();
  } catch {
    return 'Не удалось прочитать файл. Выберите его заново';
  }
}

export async function checkFiles(files) {
  // The caller supplies files in audSlots order. Signatures can verify type,
  // not document ownership, legibility or which side of a card is pictured.
  const list = Array.from(files ?? []);
  if (list.length !== 5) {
    throw new Error('Файл № ' + Math.min(list.length + 1, 6) +
      (list.length < 5 ? ' не выбран.' : ' лишний.') + ' Для Audatex нужно ровно 5 файлов.');
  }
  for (const [i,file] of list.entries()) {
    const err = fileIssue(file);
    if (err) throw new Error('Файл № ' + (i+1) + '. ' + err + '.');
  }
  for (const [i,file] of list.entries()) {
    let ok;
    try {
      ok = await signatureOk(file);
    } catch {
      throw new Error('Файл № ' + (i+1) + ' не удалось прочитать. Выберите его заново.');
    }
    if (!ok) throw new Error('Файл № ' + (i+1) + '. Содержимое не соответствует формату ' + format(file).toUpperCase() + '.');
  }
}


// Converts a message into other formats
const escape = s => String(s).replace(/[&<>"]/g, c => `&#${c.charCodeAt(0)};`);
export const localDate = d => d ? d.toLocaleString() : 'No date';

function base64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 32768) s += String.fromCharCode(...bytes.subarray(i, i + 32768));
  return btoa(s);
}
const utf8 = s => new TextEncoder().encode(s);
const wrap = s => s.replace(/.{76}/g, '$&\r\n');

// Safe body markup, remote content is blocked so senders cannot track you
export function safeDocument(mail, withHeader) {
  let body = mail.html
    ? window.DOMPurify.sanitize(mail.html, { FORCE_BODY: true })
    : `<pre style="white-space:pre-wrap;font-family:sans-serif">${escape(mail.text)}</pre>`;
  for (const a of mail.attachments) {
    if (!a.bytes || !/^image\/[\w.+]+$/.test(a.type)) continue;
    for (const ref of [a.cid && 'cid:' + a.cid, a.location]) {
      if (ref) body = body.split(ref).join(`data:${a.type};base64,${base64(a.bytes)}`);
    }
  }
  const rows = [['From', mail.from], ['To', mail.to], ['Cc', mail.cc], ['Bcc', mail.bcc], ['Date', localDate(mail.date)]]
    .map(([k, v]) => `<tr><th align="left">${k}</th><td>${escape(v)}</td></tr>`).join('');
  const header = withHeader ? `<h2>${escape(mail.subject)}</h2><table>${rows}</table><hr>` : '';
  return `<!doctype html><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data:; style-src 'unsafe-inline'"><base target="_blank"><body style="color:#111;background:#fff;font-family:sans-serif">${header}${body}</body>`;
}

export function toEml(mail) {
  const clean = s => s.replace(/[\r\n]/g, ' ');
  const word = s => /^[\x20-\x7e]*$/.test(s) ? s : (s.match(/.{1,20}/gu) || []).map(p => `=?UTF-8?B?${base64(utf8(p))}?=`).join('\r\n ');
  // Only display names are encoded, addresses stay readable
  const address = list => clean(list).split(/;\s*/).map(item => !item.includes('@') ? `${/^[\x20-\x7e]*$/.test(item) ? `"${item.replace(/["\\]/g, '')}"` : word(item)}:;`
    : item.replace(/[^,<>]*[^\x20-\x7e][^,<>]*/g, name => word(name.trim()) + ' ')).join(', ');
  const edge = 'part' + Math.random().toString(36).slice(2);
  const part = (type, bytes, extra = '') => `--${edge}\r\nContent-Type: ${type}\r\nContent-Transfer-Encoding: base64\r\n${extra}\r\n${wrap(base64(bytes))}\r\n`;
  let out = '';
  for (const [k, v] of [['From', mail.from], ['To', mail.to], ['Cc', mail.cc], ['Bcc', mail.bcc]]) if (v) out += `${k}: ${address(v)}\r\n`;
  out += `Subject: ${word(clean(mail.subject))}\r\n`;
  if (mail.date) out += `Date: ${mail.date.toUTCString()}\r\n`;
  out += `MIME-Version: 1.0\r\nContent-Type: multipart/mixed; boundary="${edge}"\r\n\r\n`;
  out += part(`text/${mail.html ? 'html' : 'plain'}; charset=utf-8`, utf8(mail.html || mail.text));
  for (const a of mail.attachments) {
    const name = word(clean(a.name).replace(/"/g, '_'));
    const bytes = a.mail ? utf8(toEml(a.mail)) : a.bytes;
    out += part(clean(a.type), bytes, `Content-Disposition: attachment; filename="${name}"\r\n${a.location ? `Content-Location: ${clean(a.location)}\r\n` : ''}${a.cid ? `Content-ID: <${clean(a.cid)}>\r\n` : ''}`);
  }
  return out + `--${edge}--\r\n`;
}

export function toText(mail) {
  const plain = mail.text || new DOMParser().parseFromString(mail.html, 'text/html').body.textContent;
  return `From ${mail.from}\nTo ${mail.to}\nCc ${mail.cc}\nBcc ${mail.bcc}\nDate ${localDate(mail.date)}\nSubject ${mail.subject}\n\n${plain}`;
}

export const toJson = mail => JSON.stringify(mail, (k, v) => v instanceof Uint8Array ? base64(v) : v, 2);

export function download(name, data) {
  const link = document.createElement('a');
  // A generic type keeps the browser from opening the file
  link.href = URL.createObjectURL(new Blob([data], { type: 'application/octet-stream' }));
  link.download = name.replace(/[\\/:*?"<>|]/g, '_').slice(-150);
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 10000);
}

// The CFB library also writes zip files
export function zipFiles(entries) {
  const { utils, write } = window.CFB;
  const zip = utils.cfb_new();
  utils.cfb_del(zip, '\u0001Sh33tJ5');
  for (const [name, text] of entries) utils.cfb_add(zip, '/' + name, utf8(text));
  return new Uint8Array(write(zip, { fileType: 'zip', type: 'array', compression: true }));
}

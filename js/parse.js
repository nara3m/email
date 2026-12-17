// Turns any supported file into a list of messages with one shared shape
import PostalMime from '../vendor/postal-mime.js';
import { parseMsg } from './msg.js';

const person = p => !p ? '' : p.group ? p.group.map(person).join(', ') || p.name
  : p.name && p.address ? `${p.name} <${p.address}>` : p.address || p.name || '';
const toDate = v => { const d = new Date(v); return v && !isNaN(d) ? d : null; };

// Web archives point at pictures by address, so note which picture has which address
function addLocations(bytes, attachments) {
  for (const part of new TextDecoder('latin1').decode(bytes).split(/\r?\n--/)) {
    const [head, ...body] = part.split(/\r?\n\r?\n/);
    const location = head.match(/^Content-Location:\s*(\S+)/mi)?.[1];
    if (!location || !/^Content-Type:\s*image\//mi.test(head) || !/base64/i.test(head)) continue;
    const data = body.join('').replace(/[^A-Za-z0-9+/]/g, '');
    const item = attachments.find(a => !a.location && a.bytes.length === Math.floor(data.length * 3 / 4));
    if (!item) continue;
    item.location = location;
    if (/^attachment \d+$/.test(item.name)) item.name = location.split(/[/\\]/).pop() || item.name;
  }
  return attachments;
}

async function parseMime(bytes) {
  const m = await PostalMime.parse(bytes, { forceRfc822Attachments: true });
  if (!m.from && !m.subject && !m.date) throw new Error('This does not look like an email.');
  const many = a => (a || []).map(person).join(', ');
  return {
    subject: m.subject || '', from: person(m.from), to: many(m.to), cc: many(m.cc), bcc: many(m.bcc),
    date: toDate(m.date), html: m.html || '', text: m.text || '',
    headers: (m.headerLines || []).map(h => h.line).join('\n'),
    attachments: addLocations(bytes, (m.attachments || []).map((a, i) => ({
      name: a.filename || (a.mimeType === 'message/rfc822' ? `message ${i + 1}.eml` : `attachment ${i + 1}`),
      type: a.mimeType, bytes: new Uint8Array(a.content),
      cid: (a.contentId || '').replace(/[<>]/g, '')
    })))
  };
}

// An mbox file starts each message with a line beginning From
function splitMbox(bytes) {
  const starts = [];
  let i = 0;
  while (i >= 0 && i < bytes.length) {
    if (bytes[i] === 70 && bytes[i+1] === 114 && bytes[i+2] === 111 && bytes[i+3] === 109 && bytes[i+4] === 32) starts.push(i);
    const next = bytes.indexOf(10, i);
    i = next < 0 ? -1 : next + 1;
  }
  return starts.map((s, n) => bytes.subarray(bytes.indexOf(10, s) + 1, starts[n+1] ?? bytes.length));
}

// Removes the extra mark that mbox adds before body lines beginning From
function unquote(bytes) {
  const out = [];
  let from = 0;
  for (let i = 0; i < bytes.length; i++) {
    if (bytes[i] !== 62 || (i && bytes[i-1] !== 10)) continue;
    let j = i;
    while (bytes[j] === 62) j++;
    if (String.fromCharCode(...bytes.subarray(j, j + 5)) === 'From ') { out.push(bytes.subarray(from, i)); from = i + 1; }
  }
  out.push(bytes.subarray(from));
  return Uint8Array.from(out.flatMap(p => Array.from(p)));
}

export async function parseFile(bytes, name) {
  if (bytes[0] === 0xD0 && bytes[1] === 0xCF) {
    const mail = parseMsg(bytes);
    mail.template ||= /\.oft$/i.test(name);
    return [mail];
  }
  const head = new TextDecoder().decode(bytes.subarray(0, 40));
  if (/\.emlx$/i.test(name)) {
    const start = bytes.indexOf(10) + 1;
    return [await parseMime(bytes.subarray(start, start + parseInt(head, 10)))];
  }
  if (head.startsWith('From ')) {
    const out = [];
    for (const part of splitMbox(bytes)) out.push(await parseMime(unquote(part)));
    return out;
  }
  return [await parseMime(bytes)];
}

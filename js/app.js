// Screen behavior, file loading, message list, theme and footer
import { parseFile } from './parse.js';
import { safeDocument, toEml, toText, toJson, download, localDate } from './export.js';

const $ = id => document.getElementById(id);
const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} }
};
const make = (tag, text = '', cls = '') => Object.assign(document.createElement(tag), { textContent: text, className: cls });
let mails = [], current = null;

async function load(fileList) {
  const failed = [];
  for (const file of [...fileList]) {
    $('status').textContent = `Reading ${file.name}`;
    try { mails.push(...await parseFile(new Uint8Array(await file.arrayBuffer()), file.name)); }
    catch (e) { console.error(e); failed.push(file.name); }
  }
  $('status').textContent = failed.length ? `Could not read ${failed.join(', ')}. Check that these are email files.` : `${mails.length} loaded`;
  show(current || mails[0] || null);
}

function show(mail) {
  current = mail;
  $('list').replaceChildren(...mails.map(m => {
    const button = make('button', m.subject || 'No subject');
    button.append(make('small', m.from), make('small', localDate(m.date)));
    button.setAttribute('aria-current', m === mail);
    button.onclick = () => show(m);
    const item = make('li');
    item.append(button);
    return item;
  }));
  for (const id of ['btnEml', 'btnHtml', 'btnTxt', 'btnJson', 'btnPdf']) $(id).disabled = !mail;
  $('btnClear').disabled = !mails.length;
  if (!mail) return $('view').replaceChildren(make('p', 'Choose a message to read it.'));

  const info = make('dl');
  for (const [label, value] of [['From', mail.from], ['To', mail.to], ['Cc', mail.cc], ['Bcc', mail.bcc], ['Date', localDate(mail.date)]]) {
    if (value) info.append(make('dt', label), make('dd', value));
  }
  const files = make('div', '', 'files');
  for (const a of mail.attachments) {
    const card = make('div', '', 'card');
    const size = a.bytes ? `${Math.ceil(a.bytes.length / 1024)} KB` : 'Attached message';
    const save = make('button', 'Download', 'secondary');
    save.onclick = () => download(a.name, a.mail ? toEml(a.mail) : a.bytes);
    card.append(make('div', a.name), make('div', size, 'muted'), save);
    if (a.mail || a.type === 'message/rfc822' || /\.(eml|msg)$/i.test(a.name)) {
      const open = make('button', 'Open', 'ghost');
      open.onclick = async () => {
        try {
          const found = a.mail ? [a.mail] : await parseFile(a.bytes, a.name);
          mails.push(...found);
          show(found[0]);
        } catch { $('status').textContent = `Could not open ${a.name}. Download it instead.`; }
      };
      card.append(open);
    }
    files.append(card);
  }
  const frame = make('iframe', '', 'body');
  frame.title = 'Message body';
  frame.setAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox');
  frame.srcdoc = safeDocument(mail);
  $('view').replaceChildren(make('h2', mail.subject || 'No subject'), info, files, frame);
}

const save = (ext, data) => download(`${current.subject || 'message'}.${ext}`, data);
$('btnEml').onclick = () => save('eml', toEml(current));
$('btnHtml').onclick = () => save('html', safeDocument(current, true));
$('btnTxt').onclick = () => save('txt', toText(current));
$('btnJson').onclick = () => save('json', toJson(current));
$('btnPdf').onclick = () => {
  $('printer')?.remove();
  const frame = make('iframe');
  frame.id = 'printer';
  frame.style.cssText = 'position:fixed;width:0;height:0;border:0';
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals');
  frame.onload = () => frame.contentWindow.print();
  frame.srcdoc = safeDocument(current, true);
  document.body.append(frame);
};
$('btnClear').onclick = () => { mails = []; $('status').textContent = ''; $('files').value = ''; show(null); };
$('files').onchange = e => load(e.target.files);
window.ondragover = e => { e.preventDefault(); $('drop').classList.add('over'); };
window.ondragleave = () => $('drop').classList.remove('over');
window.ondrop = e => { e.preventDefault(); $('drop').classList.remove('over'); load(e.dataTransfer.files); };

const THEMES = ['auto', 'light', 'dark'];
function setTheme(theme) {
  document.documentElement.dataset.theme = theme;
  $('themeName').textContent = theme[0].toUpperCase() + theme.slice(1);
  store.set('theme', theme);
}
function setFooter(open) {
  $('footer').hidden = !open;
  $('footerTab').hidden = open;
  store.set('footer', open ? '1' : '0');
}
$('btnTheme').onclick = () => setTheme(THEMES[(THEMES.indexOf(document.documentElement.dataset.theme) + 1) % 3]);
$('btnFooter').onclick = () => setFooter(false);
$('footerTab').onclick = () => setFooter(true);
setTheme(store.get('theme') || 'auto');
setFooter(store.get('footer') !== '0' && store.get('footer') !== null);

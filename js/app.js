// Screen behavior, file loading, message list, theme and footer
import { parseFile } from './parse.js';
import { safeDocument, toEml, toText, toJson, download, localDate, zipFiles } from './export.js';

const narrow = window.matchMedia('(max-width:700px)');
const $ = id => document.getElementById(id);
const store = {
  get: k => { try { return localStorage.getItem(k); } catch { return null; } },
  set: (k, v) => { try { localStorage.setItem(k, v); } catch {} }
};
const make = (tag, text = '', cls = '') => Object.assign(document.createElement(tag), { textContent: text, className: cls });
let mails = [], current = null, folder = 'all';
const picked = new Set();
const menu = document.getElementById('menu');
const KNOWN = /\.(msg|oft|eml|emlx|mbox|mht|mhtml)$/i;

// Returns name and bytes pairs, opening zip files on the way
function unpack(bytes, name) {
  if (!/\.zip$/i.test(name)) return [[name, bytes]];
  const zip = window.CFB.read(bytes, { type: 'array' });
  return zip.FileIndex.map((e, i) => [zip.FullPaths[i], e])
    .filter(([path]) => KNOWN.test(path) && !path.includes('__MACOSX'))
    .map(([path, e]) => [path.split('/').pop(), new Uint8Array(e.content)]);
}

// The examples are fetched from this site, then loaded like any upload
$('btnTry').onclick = async () => {
  const loaded = mails.find(m => m.example);
  if (loaded) return show(loaded);
  $('btnTry').disabled = true;
  try {
    const reply = await fetch('examples/email-test-suite.zip');
    if (!reply.ok) throw new Error(reply.status);
    const before = mails.length;
    await load([new File([await reply.arrayBuffer()], 'email-test-suite.zip')]);
    for (const m of mails.slice(before)) m.example = true;
    show(mails[before] || current);
  } catch (e) {
    console.error(e);
    $('status').textContent = 'Could not load the examples. Please try again.';
  }
  $('btnTry').disabled = false;
};

async function load(fileList) {
  const failed = [];
  for (const file of [...fileList]) {
    $('status').textContent = `Reading ${file.name}`;
    try {
      const entries = unpack(new Uint8Array(await file.arrayBuffer()), file.name);
      if (!entries.length) failed.push(file.name);
      for (const [name, bytes] of entries) {
        try { mails.push(...await parseFile(bytes, name)); }
        catch (e) { console.error(e); failed.push(name); }
      }
    } catch (e) { console.error(e); failed.push(file.name); }
  }
  $('status').textContent = failed.length ? `Could not read ${failed.join(', ')}. Check that these are email files.` : `${mails.length} loaded`;
  $('files').value = '';
  if (narrow.matches && mails.length) { document.body.classList.add('nopanel'); $('btnPanel').setAttribute('aria-expanded', false); }
  show(current || visible()[0] || null);
}

const inFolder = { all: () => true, files: m => m.attachments.length > 0, templates: m => m.template };
const ORDER = {
  new: (a, b) => (b.date || 0) - (a.date || 0),
  old: (a, b) => (a.date || Infinity) - (b.date || Infinity) || 0,
  from: (a, b) => a.from.localeCompare(b.from),
  subject: (a, b) => a.subject.localeCompare(b.subject)
};
function visible() {
  const q = $('search').value.trim().toLowerCase();
  return mails.filter(m => inFolder[folder](m) && (!q || [m.subject, m.from, m.to, m.cc, m.bcc, m.text, m.html, ...m.attachments.map(a => a.name)]
    .join(' ').toLowerCase().includes(q))).sort(ORDER[$('sort').value]);
}
// Export either the ticked messages or every loaded message
const chosen = () => mails.filter(m => !$('scopeSel').checked || picked.has(m)).sort(ORDER[$('sort').value]);
const avatar = m => make('span', (m.from.match(/[\p{L}\p{N}]/u)?.[0] || '?').toUpperCase(), 'avatar');

function renderList() {
  const list = visible();
  $('list').replaceChildren(...list.map(m => {
    const box = make('input');
    box.type = 'checkbox';
    box.checked = picked.has(m);
    box.setAttribute('aria-label', `Select ${m.subject}`);
    box.onchange = () => { box.checked ? picked.add(m) : picked.delete(m); renderList(); };
    const button = make('button');
    const words = make('span');
    words.append(make('small', m.from), make('div', m.subject || 'No subject'),
      make('small', `${localDate(m.date)}${m.attachments.length ? ', has files' : ''}`));
    button.append(avatar(m), words);
    button.setAttribute('aria-current', m === current);
    button.onclick = () => { show(m); openReader(); };
    const item = make('li');
    item.append(box, button);
    return item;
  }));
  const ticked = list.filter(m => picked.has(m)).length;
  $('all').checked = list.length > 0 && ticked === list.length;
  const count = picked.size;
  if (count && $('scopeSel').disabled) $('scopeSel').checked = true;
  if (!count) $('scopeAll').checked = true;
  $('scopeSel').disabled = !count;
  $('selText').textContent = count ? `Export selected, ${count}` : 'Export selected';
  $('allText').textContent = mails.length ? `Export all, ${mails.length}` : 'Export all';
  $('btnZip').disabled = !mails.length;
  for (const button of $('folders').children) {
    button.setAttribute('aria-pressed', button.dataset.folder === folder);
    button.querySelector('b').textContent = mails.filter(inFolder[button.dataset.folder]).length;
  }
}

function show(mail) {
  current = mail;
  renderList();
  menu.open = false;
  $('btnClear').disabled = !mails.length;
  if (!mail) return $('view').replaceChildren(make('p', 'Choose a message to read it.', 'muted'));

  const info = make('dl');
  for (const [label, value] of [['From', mail.from], ['To', mail.to], ['Cc', mail.cc], ['Bcc', mail.bcc], ['Date', localDate(mail.date)]]) {
    if (value) info.append(make('dt', label), make('dd', value));
  }
  const top = make('div', '', 'from');
  top.append(avatar(mail), info);
  const more = make('details');
  more.hidden = !mail.headers;
  more.append(make('summary', 'Message headers'), make('pre', mail.headers));
  const files = make('div', '', 'files');
  for (const a of mail.attachments) {
    const card = make('div', '', 'card');
    const size = a.bytes ? `${Math.ceil(a.bytes.length / 1024)} KB` : 'Attached message';
    const save = make('button', '', 'icon');
    save.innerHTML = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v12M7 11l5 5 5 -5M4 20h16"/></svg>';
    save.title = 'Download';
    save.setAttribute('aria-label', `Download ${a.name}`);
    save.onclick = () => download(a.name, a.mail ? toEml(a.mail) : a.bytes);
    const words = make('div');
    words.append(make('div', a.name), make('div', size, 'muted'));
    const tools = make('div', '', 'tools');
    card.append(words, tools);
    if (a.mail || a.type === 'message/rfc822' || /\.(eml|msg)$/i.test(a.name)) {
      const open = make('button', 'Open', 'ghost');
      open.onclick = async () => {
        try {
          const found = a.mail ? [a.mail] : await parseFile(a.bytes, a.name);
          mails.push(...found);
          show(found[0]);
        } catch { $('status').textContent = `Could not open ${a.name}. Download it instead.`; }
      };
      tools.append(open);
    }
    tools.append(save);
    files.append(card);
  }
  const frame = make('iframe', '', 'body');
  frame.title = 'Message body';
  frame.setAttribute('sandbox', 'allow-popups allow-popups-to-escape-sandbox');
  frame.srcdoc = safeDocument(mail);
  const title = make('div', '', 'title');
  menu.hidden = false;
  title.append(make('h2', mail.subject || 'No subject'), menu);
  $('view').replaceChildren(title, make('span', mail.template ? 'Template' : '', mail.template ? 'tag' : ''), top, more, files, frame);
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
const CONVERT = { eml: toEml, html: m => safeDocument(m, true), txt: toText, json: toJson };
$('btnZip').onclick = () => {
  const ext = $('format').value;
  const entries = chosen().map((m, i) => {
    const title = m.subject.replace(/[^\w ]+/g, '').trim().slice(0, 60) || 'message';
    return [`${String(i + 1).padStart(3, '0')} ${title}.${ext}`, CONVERT[ext](m)];
  });
  download('mail export.zip', zipFiles(entries));
};
// Native option lists ignore the page font in some browsers, so draw our own
for (const select of document.querySelectorAll('select')) {
  const box = make('details', '', 'pick');
  const head = make('summary');
  const list = make('div', '', 'card');
  const sync = () => {
    head.textContent = select.selectedOptions[0].text;
    head.setAttribute('aria-label', `${select.getAttribute('aria-label')}, ${head.textContent}`);
  };
  for (const option of select.options) {
    const button = make('button', option.text);
    button.onclick = () => { select.value = option.value; box.open = false; sync(); select.dispatchEvent(new Event('change')); };
    list.append(button);
  }
  sync();
  box.append(head, list);
  select.hidden = true;
  select.after(box);
}
const closePickers = target => { for (const box of document.querySelectorAll('.pick[open]')) if (!box.contains(target)) box.open = false; };
document.addEventListener('click', e => closePickers(e.target));
document.addEventListener('keydown', e => { if (e.key === 'Escape') closePickers(null); });
// The menu closes after a choice, an outside click or the Escape key
document.addEventListener('click', e => { if (!menu.querySelector('summary').contains(e.target)) menu.open = false; });
document.addEventListener('keydown', e => { if (e.key === 'Escape') menu.open = false; });
$('search').oninput = $('sort').onchange = renderList;
$('all').onchange = () => { for (const m of visible()) $('all').checked ? picked.add(m) : picked.delete(m); renderList(); };
for (const button of $('folders').children) button.onclick = () => { folder = button.dataset.folder; renderList(); };
$('btnClear').onclick = () => { picked.clear(); mails = []; if (narrow.matches) { document.body.classList.remove('nopanel', 'reading'); $('btnPanel').setAttribute('aria-expanded', true); } $('status').textContent = ''; $('files').value = ''; show(null); };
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
function setPanel(open) {
  document.body.classList.toggle('nopanel', !open);
  $('btnPanel').setAttribute('aria-expanded', open);
  store.set('panel', open ? '1' : '0');
}
$('btnPanel').onclick = () => setPanel(document.body.classList.contains('nopanel'));
// A small screen opens the panel only while there is no mail to list
if (narrow.matches) {
  $('btnPanel').setAttribute('aria-expanded', true);
} else setPanel(store.get('panel') !== '0');
// On small screens a message opens as its own view, and Back returns to the list
let listScroll = 0;
function openReader() {
  if (!narrow.matches || document.body.classList.contains('reading')) return;
  listScroll = window.scrollY;
  document.body.classList.add('reading');
  history.pushState({ reading: true }, '');
  window.scrollTo(0, 0);
}
window.addEventListener('popstate', e => {
  document.body.classList.toggle('reading', !!e.state?.reading && !!current);
  if (!e.state?.reading) window.scrollTo(0, listScroll);
});
$('btnBack').onclick = () => history.back();
$('btnTheme').onclick = () => setTheme(THEMES[(THEMES.indexOf(document.documentElement.dataset.theme) + 1) % 3]);
$('btnFooter').onclick = () => setFooter(false);
$('footerTab').onclick = () => setFooter(true);
setTheme(store.get('theme') || 'auto');
renderList();
setFooter(store.get('footer') !== '0' && store.get('footer') !== null);

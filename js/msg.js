// Reads Outlook msg files, see the public MS OXMSG specification
// The CFB library opens the container, this file reads the properties
const hex = (n, w) => n.toString(16).toUpperCase().padStart(w, '0');

export function parseMsg(bytes) {
  const cfb = window.CFB.read(bytes, { type: 'array' });
  const root = cfb.FullPaths[0];
  const files = new Map(cfb.FullPaths.map((p, i) => [p.slice(root.length), cfb.FileIndex[i].content]));
  return readMessage(files, '', 32);
}

function reader(files, dir, header, charset) {
  const raw = key => files.has(dir + key) ? new Uint8Array(files.get(dir + key) || []) : null;
  const fixed = new Map();
  const table = raw('__properties_version1.0');
  if (table) {
    const view = new DataView(table.buffer, table.byteOffset, table.byteLength);
    for (let o = header; o + 16 <= table.length; o += 16) fixed.set(view.getUint32(o, true) >>> 16, { view, o: o + 8 });
  }
  const bin = id => raw(`__substg1.0_${hex(id, 4)}0102`);
  const str = id => {
    const wide = raw(`__substg1.0_${hex(id, 4)}001F`);
    const narrow = wide ? null : raw(`__substg1.0_${hex(id, 4)}001E`);
    const value = wide ? new TextDecoder('utf-16le').decode(wide) : narrow ? new TextDecoder(charset).decode(narrow) : '';
    return value.replace(/\0+$/, '');
  };
  const int = id => fixed.has(id) ? fixed.get(id).view.getInt32(fixed.get(id).o, true) : 0;
  const date = id => {
    const f = fixed.get(id);
    if (!f) return null;
    // Windows time counts 100 nanosecond steps from the year 1601
    return new Date(Number(f.view.getBigUint64(f.o, true) / 10000n) - 11644473600000);
  };
  return { bin, str, int, date };
}

function readMessage(files, dir, header) {
  const codepage = reader(files, dir, header).int(0x3FDE);
  const charset = codepage === 65001 ? 'utf-8' : codepage >= 1250 && codepage <= 1258 ? `windows-${codepage}` : 'windows-1252';
  const m = reader(files, dir, header, charset);
  const folders = prefix => [...new Set([...files.keys()]
    .filter(k => k.startsWith(dir + prefix))
    .map(k => k.slice(dir.length).split('/')[0] + '/'))].sort();
  const mail = (name, address) => address && name && name !== address ? `${name} <${address}>` : address || name;

  const people = { 1: [], 2: [], 3: [] };
  for (const f of folders('__recip')) {
    const r = reader(files, dir + f, 8, charset);
    people[r.int(0x0C15)]?.push(mail(r.str(0x3001), r.str(0x39FE) || r.str(0x3003)));
  }

  const attachments = folders('__attach').map((f, i) => {
    const a = reader(files, dir + f, 8, charset);
    const name = a.str(0x3707) || a.str(0x3704) || a.str(0x3001) || `attachment ${i + 1}`;
    const inner = dir + f + '__substg1.0_3701000D/';
    if (files.has(inner)) {
      return { name: name + '.eml', type: 'message/rfc822', mail: readMessage(files, inner, 24), cid: '' };
    }
    return { name, type: a.str(0x370E) || 'application/octet-stream', bytes: a.bin(0x3701) || new Uint8Array(), cid: a.str(0x3712) };
  });

  // Some files keep recipients only as display text
  [0x0E04, 0x0E03, 0x0E02].forEach((id, i) => { if (!people[i + 1].length && m.str(id)) people[i + 1] = m.str(id).split(/;\s*/); });
  const headers = m.str(0x007D);
  const flat = headers.replace(/\r?\n[ \t]+/g, ' ');
  const stamp = flat.match(/^Date:\s*(.+)$/mi)?.[1] || flat.match(/^Received:.*;\s*(.+)$/mi)?.[1];
  const sent = stamp && !isNaN(new Date(stamp)) ? new Date(stamp) : null;

  const htmlBytes = m.bin(0x1013);
  return {
    subject: m.str(0x0037),
    from: mail(m.str(0x0C1A), m.str(0x5D01) || m.str(0x0C1F) || m.str(0x0065)),
    to: people[1].join('; '), cc: people[2].join('; '), bcc: people[3].join('; '),
    date: m.date(0x0E06) || m.date(0x0039) || sent,
    headers, template: /template/i.test(m.str(0x001A)),
    html: htmlBytes ? new TextDecoder(charset).decode(htmlBytes) : m.str(0x1013),
    text: m.str(0x1000),
    attachments
  };
}

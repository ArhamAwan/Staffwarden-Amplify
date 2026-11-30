'use strict';
// Reads a spreadsheet someone uploads (People › Add from a spreadsheet): the first sheet of an Excel file
// (.xlsx), or a CSV file. Gives back rows of text cells, nothing else: no formulas run, no styles, no
// links followed. Numbers come back as written in the file (dates and times as Excel's serial numbers;
// the import turns those into dates and clock times where a column expects one).
const zlib = require('node:zlib');

const MAX_ROWS = 2000, MAX_COLS = 60, MAX_UNZIPPED = 30 * 1024 * 1024;

// ---- zip ----
function unzip(buf) {
  let eocd = -1;
  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 65557); i--) if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
  if (eocd < 0) throw new Error('This isn’t an Excel file. Save it as .xlsx or .csv and try again.');
  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const files = new Map();
  let total = 0;
  for (let n = 0; n < count; n++) {
    if (buf.readUInt32LE(p) !== 0x02014b50) break;
    const method = buf.readUInt16LE(p + 10), size = buf.readUInt32LE(p + 20), unsize = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28), extraLen = buf.readUInt16LE(p + 30), commentLen = buf.readUInt16LE(p + 32), local = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;
    if (!/^xl\/(sharedStrings\.xml|workbook\.xml|worksheets\/sheet\d+\.xml|_rels\/workbook\.xml\.rels)$/.test(name)) continue;
    total += unsize;
    if (total > MAX_UNZIPPED) throw new Error('This spreadsheet is too big. Keep it under 2,000 rows.');
    const lh = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
    const data = buf.subarray(lh, lh + size);
    files.set(name, method === 8 ? zlib.inflateRawSync(data, { maxOutputLength: MAX_UNZIPPED }).toString('utf8') : method === 0 ? data.toString('utf8') : '');
  }
  return files;
}
const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" };
const unxml = (s) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e) => (e[0] === '#' ? String.fromCodePoint(e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : Number(e.slice(1))) : ENT[e] ?? m));
const texts = (xml) => { let out = ''; xml.replace(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g, (_, t) => { out += unxml(t); return ''; }); return out; };
const colIndex = (ref) => { let n = 0; for (const ch of ref.replace(/\d+/g, '')) n = n * 26 + (ch.charCodeAt(0) - 64); return n - 1; };

function readXlsx(buf) {
  const f = unzip(buf);
  const shared = [];
  const ss = f.get('xl/sharedStrings.xml');
  if (ss) ss.replace(/<si>([\s\S]*?)<\/si>/g, (_, si) => { shared.push(texts(si)); return ''; });
  // the first sheet in the workbook's order
  let sheet = null;
  const wb = f.get('xl/workbook.xml'), rels = f.get('xl/_rels/workbook.xml.rels');
  const first = wb && /<sheet\b[^>]*r:id="([^"]+)"/.exec(wb);
  if (first && rels) { const m = new RegExp(`<Relationship\\b[^>]*Id="${first[1]}"[^>]*Target="([^"]+)"`).exec(rels) || new RegExp(`<Relationship\\b[^>]*Target="([^"]+)"[^>]*Id="${first[1]}"`).exec(rels); if (m) sheet = f.get(`xl/${m[1].replace(/^\/?xl\//, '').replace(/^\//, '')}`); }
  if (!sheet) { const k = [...f.keys()].filter((x) => /worksheets\/sheet\d+\.xml$/.test(x)).sort((a, b) => Number(a.match(/(\d+)\.xml$/)[1]) - Number(b.match(/(\d+)\.xml$/)[1]))[0]; sheet = k ? f.get(k) : null; }
  if (!sheet) throw new Error('This Excel file has no sheet to read');
  const rows = [];
  const rowRe = /<row\b([^>]*)>([\s\S]*?)<\/row>|<row\b([^>]*)\/>/g;
  let m;
  while ((m = rowRe.exec(sheet)) && rows.length < MAX_ROWS + 1) {
    const rAttr = /\br="(\d+)"/.exec(m[1] || m[3] || '');
    const at = rAttr ? Number(rAttr[1]) - 1 : rows.length;
    const cells = [];
    (m[2] || '').replace(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g, (_, attrs, inner = '') => {
      const ref = /\br="([A-Z]+\d+)"/.exec(attrs), type = (/\bt="(\w+)"/.exec(attrs) || [])[1];
      const ci = ref ? colIndex(ref[1]) : cells.length;
      if (ci >= MAX_COLS) return '';
      let v = '';
      if (type === 'inlineStr') v = texts(inner);
      else { const vm = /<v>([\s\S]*?)<\/v>/.exec(inner); const raw = vm ? unxml(vm[1]) : ''; v = type === 's' ? shared[Number(raw)] ?? '' : type === 'b' ? (raw === '1' ? 'TRUE' : 'FALSE') : raw; }
      cells[ci] = v;
      return '';
    });
    while (rows.length < at) rows.push([]);
    rows[at] = Array.from(cells, (x) => (x == null ? '' : String(x)));
  }
  return rows;
}

// ---- CSV (commas, semicolons or tabs, whichever the first line uses) ----
function readCsv(text) {
  text = text.replace(/^﻿/, '');
  const head = text.slice(0, text.search(/\r?\n/) >>> 0 || text.length);
  const sep = [',', ';', '\t'].map((s) => [s, head.split(s).length]).sort((a, b) => b[1] - a[1])[0][0];
  const rows = [];
  let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (q) { if (c === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += c; continue; }
    if (c === '"' && cell === '') q = true;
    else if (c === sep) { row.push(cell); cell = ''; }
    else if (c === '\n' || c === '\r') { if (c === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; if (rows.length > MAX_ROWS) break; }
    else cell += c;
  }
  if (cell !== '' || row.length) { row.push(cell); rows.push(row); }
  return rows.map((r) => r.slice(0, MAX_COLS).map((x) => x.replace(/^'(?=[=+\-@])/, '')));
}

// rows of text, empty rows at the end dropped
function readSheet(buf, name = '') {
  const isZip = buf.length > 4 && buf.readUInt32LE(0) === 0x04034b50;
  if (/\.xls$/i.test(name) && !isZip) throw new Error('This is an old Excel file (.xls). In Excel choose File › Save As › Excel Workbook (.xlsx), then upload that.');
  const rows = isZip ? readXlsx(buf) : readCsv(buf.toString('utf8'));
  while (rows.length && rows[rows.length - 1].every((c) => !String(c || '').trim())) rows.pop();
  if (rows.length > MAX_ROWS + 1) throw new Error('Keep it to 2,000 people at a time');
  return rows.map((r) => Array.from(r, (c) => String(c ?? '').trim()));
}

// Excel's serial numbers: a date (days since 1899-12-30) and a time (a part of a day)
const serialDay = (n) => new Date(Date.UTC(1899, 11, 30) + Math.round(Number(n)) * 86400000).toISOString().slice(0, 10);
const serialClock = (n) => { const m = Math.round((Number(n) % 1) * 1440) % 1440; return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };

module.exports = { readSheet, readXlsx, readCsv, serialDay, serialClock };

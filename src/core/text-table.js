// 글자로 된 표(CSV, TSV, 웹 표를 이름만 .xls 로 바꿔 저장한 파일)를 SheetJS 문서로 바꾼다.
import { isMhtml, readMhtmlSheets } from './mhtml.js';
import { decodeHtml, decodeText, looksLikeText } from '../detect.js';

const MAX_ROWS = 1_048_576; // 엑셀 한 시트의 한계
const MAX_COLS = 16_384;
const MAX_CELLS = 1_500_000; // 이보다 많으면 휴대폰에서 메모리가 모자란다

export const isTextTable = (bytes, ext) => ext === 'csv' || ext === 'tsv' || looksLikeText(bytes);

// 첫 부분에서 가장 고르게 나오는 구분자를 고른다
function delimiterOf(text, ext) {
  if (ext === 'tsv') return '\t';
  const lines = text.slice(0, 20000).replace(/"(?:[^"]|"")*"/g, '').split(/\r?\n|\r/).filter(Boolean).slice(0, 20);
  let best = ext === 'csv' ? ',' : '\t';
  let score = 0;
  for (const d of [',', '\t', ';', '|']) {
    const counts = lines.map((l) => l.split(d).length - 1);
    const same = counts.filter((n) => n && n === counts[0]).length;
    if (same > score) [best, score] = [d, same];
  }
  return best;
}

export function parseDelimited(text, ext) {
  const sep = /^sep=(.)\r?\n/i.exec(text);
  const delimiter = sep?.[1] ?? delimiterOf(text, ext);
  const rows = [];
  let row = [];
  let cells = 0;
  let i = sep ? sep[0].length : 0;
  const n = text.length;
  while (i <= n) {
    let value;
    if (text[i] === '"') {
      value = '';
      i++;
      for (;;) {
        const q = text.indexOf('"', i);
        if (q < 0) {
          value += text.slice(i);
          i = n;
          break;
        }
        value += text.slice(i, q);
        i = q + 1;
        if (text[i] !== '"') break;
        value += '"';
        i++;
      }
    } else value = '';
    const from = i;
    while (i < n && text[i] !== delimiter && text[i] !== '\n' && text[i] !== '\r') i++;
    value += text.slice(from, i);
    if (row.length < MAX_COLS) row.push(value);
    cells++;
    if (text[i] === delimiter) {
      i++;
      continue;
    }
    if (i < n || row.length > 1 || row[0]) rows.push(row);
    row = [];
    if (i >= n) break;
    i += text[i] === '\r' && text[i + 1] === '\n' ? 2 : 1;
    if (rows.length >= MAX_ROWS || cells >= MAX_CELLS) return { rows, cut: i < n };
  }
  return { rows, cut: false };
}

// 엑셀이 그대로 보여 줄 수 있는 수만 수로 바꾼다.
// 앞자리 0(전화번호·우편번호), 긴 번호(바코드·사업자번호·카드), 1.10 같은 값은 글자로 두어야 모양이 바뀌지 않는다.
export function numberCell(text) {
  if (text.length <= 11 && /^-?\d+(\.\d+)?$/.test(text) && String(Number(text)) === text) return { t: 'n', v: Number(text), z: 'General' };
  const money = /^-?[1-9]\d{0,2}(?:,\d{3})+(?:\.(\d{1,4}))?$/.exec(text);
  if (money) return { t: 'n', v: Number(text.replace(/,/g, '')), z: `#,##0${money[1] ? `.${'0'.repeat(money[1].length)}` : ''}` };
  return null;
}

/** 속이 웹 표면 시트마다의 [이름, HTML], 아니면 null */
export function webSheets(bytes, ext) {
  if (ext === 'csv' || ext === 'tsv') return null;
  const archive = isMhtml(bytes) ? readMhtmlSheets(bytes, decodeHtml) : null; // 엑셀의 "웹 보관 파일"
  if (archive?.length) return archive;
  const html = decodeHtml(bytes).trimStart();
  if (!/^</.test(html) || !/<table\b/i.test(html)) return null;
  const name = /<x:Name>([^<]{1,40})<\/x:Name>/i.exec(html)?.[1] ?? 'Sheet1';
  return [[name, html]];
}

export function readTextTable(XLSX, bytes, ext) {
  const plain = ext === 'csv' || ext === 'tsv';
  const web = webSheets(bytes, ext);
  const text = web ? '' : plain ? decodeText(bytes) : decodeHtml(bytes);
  if (web || (!plain && /^\s*</.test(text))) {
    const book = web ? { SheetNames: [], Sheets: {} } : XLSX.read(text.trimStart(), { type: 'string', raw: true });
    for (const [title, html] of web ?? []) {
      const one = XLSX.read(html.trimStart(), { type: 'string', raw: true });
      let name = title.replace(/[\\/?*[\]:]/g, ' ').slice(0, 28) || 'Sheet';
      while (book.SheetNames.includes(name)) name += '_';
      book.SheetNames.push(name);
      book.Sheets[name] = one.Sheets[one.SheetNames[0]];
    }
    for (const name of book.SheetNames) {
      const sheet = book.Sheets[name];
      for (const [ref, cell] of Object.entries(sheet)) {
        if (ref[0] === '!' || cell.t !== 's') continue;
        const number = numberCell(String(cell.v));
        if (number) Object.assign(cell, number, { w: undefined, h: undefined, r: undefined });
      }
      widths(XLSX, sheet);
    }
    return { book, cut: false };
  }
  const { rows, cut } = parseDelimited(text, ext);
  const sheet = {};
  let cols = 1;
  rows.forEach((row, r) => {
    cols = Math.max(cols, row.length);
    row.forEach((v, c) => {
      if (v !== '') sheet[XLSX.utils.encode_cell({ r, c })] = numberCell(v) ?? { t: 's', v };
    });
  });
  sheet['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: Math.max(0, rows.length - 1), c: cols - 1 } });
  widths(XLSX, sheet);
  return { book: { SheetNames: ['Sheet1'], Sheets: { Sheet1: sheet } }, cut };
}

// 앞의 1000줄을 보고 칸 너비를 정한다
function widths(XLSX, sheet) {
  if (!sheet['!ref'] || sheet['!cols']?.length) return;
  const out = [];
  const { e } = XLSX.utils.decode_range(sheet['!ref']);
  for (let r = 0; r <= Math.min(999, e.r); r++) {
    for (let c = 0; c <= Math.min(200, e.c); c++) {
      const cell = sheet[XLSX.utils.encode_cell({ r, c })];
      if (cell?.v === undefined) continue;
      let len = 2;
      for (const ch of String(cell.w ?? (cell.z?.startsWith('#') ? cell.v.toLocaleString('en') : cell.v)).split('\n')[0]) len += ch.charCodeAt(0) > 0xff ? 2 : 1;
      out[c] = Math.max(out[c] ?? 9, Math.min(60, len));
    }
  }
  sheet['!cols'] = Array.from(out, (wch) => ({ wch: wch ?? 9 }));
}

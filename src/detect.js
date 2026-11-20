// 파일 이름(확장자)과 내용(매직 바이트)으로 어떤 뷰어를 쓸지 결정한다.

const EXT_MAP = {
  hwp: 'hwp', hwpx: 'hwp', hwt: 'hwp', hwtx: 'hwp', hml: 'hwp',
  pdf: 'pdf',
  docx: 'docx', docm: 'docx', dotx: 'docx', dotm: 'docx',
  xlsx: 'sheet', xlsm: 'sheet', xltx: 'sheet', xltm: 'sheet', xlsb: 'sheet', xls: 'sheet',
  ods: 'sheet', csv: 'sheet', tsv: 'sheet',
  pptx: 'pptx', pptm: 'pptx', ppsx: 'pptx', ppsm: 'pptx', potx: 'pptx',
  jpg: 'image', jpeg: 'image', jfif: 'image', png: 'image', apng: 'image', gif: 'image',
  webp: 'image', bmp: 'image', svg: 'image', avif: 'image', ico: 'image',
  txt: 'text', text: 'text', md: 'text', markdown: 'text', log: 'text', json: 'text',
  xml: 'text', yaml: 'text', yml: 'text', ini: 'text', cfg: 'text', conf: 'text', toml: 'text',
  csv_txt: 'text', srt: 'text', smi: 'text', vtt: 'text', sql: 'text', html: 'text', htm: 'text',
  css: 'text', js: 'text', mjs: 'text', ts: 'text', jsx: 'text', tsx: 'text', py: 'text',
  java: 'text', kt: 'text', c: 'text', h: 'text', cpp: 'text', hpp: 'text', cs: 'text',
  go: 'text', rs: 'text', rb: 'text', php: 'text', sh: 'text', bat: 'text', cmd: 'text', ps1: 'text',
  doc: 'legacy', ppt: 'legacy', pps: 'legacy',
};

export const BADGE = {
  hwp: ['HWP', 'hwp'],
  pdf: ['PDF', 'pdf'],
  docx: ['DOC', 'doc'],
  sheet: ['XLS', 'xls'],
  pptx: ['PPT', 'ppt'],
  image: ['IMG', 'img'],
  text: ['TXT', 'txt'],
};

export const ACCEPT = Object.keys(EXT_MAP)
  .filter((e) => !e.includes('_'))
  .map((e) => '.' + e)
  .join(',');

export function extOf(name) {
  const m = /\.([^.\\/]+)$/.exec(name || '');
  return m ? m[1].toLowerCase() : '';
}

function startsWith(bytes, sig) {
  if (bytes.length < sig.length) return false;
  for (let i = 0; i < sig.length; i++) if (bytes[i] !== sig[i]) return false;
  return true;
}

// 바이트 배열 일부에서 ASCII / UTF-16LE 문자열을 찾는다 (zip 목차, OLE 스트림 이름 탐지용)
function contains(bytes, text, { utf16 = false, from = 0, to = bytes.length } = {}) {
  const pat = [];
  for (const ch of text) {
    pat.push(ch.charCodeAt(0));
    if (utf16) pat.push(0);
  }
  const end = Math.min(to, bytes.length) - pat.length;
  outer: for (let i = Math.max(0, from); i <= end; i++) {
    for (let j = 0; j < pat.length; j++) if (bytes[i + j] !== pat[j]) continue outer;
    return true;
  }
  return false;
}

// ZIP 중앙 디렉터리에서 파일 이름 목록을 읽는다.
function zipEntryNames(bytes) {
  const names = [];
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const minEocd = Math.max(0, bytes.length - 22 - 0xffff);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= minEocd; i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) return names;
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const dec = new TextDecoder();
  for (let k = 0; k < count && p + 46 <= bytes.length; k++) {
    if (view.getUint32(p, true) !== 0x02014b50) break;
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    names.push(dec.decode(bytes.subarray(p + 46, p + 46 + nameLen)));
    p += 46 + nameLen + extraLen + commentLen;
  }
  return names;
}

function sniff(bytes) {
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46])) return 'pdf'; // %PDF
  // ZIP 기반: docx/xlsx/pptx/hwpx/ods
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    if (contains(bytes, 'hwp+zip', { to: 200 })) return 'hwp';
    if (contains(bytes, 'opendocument.spreadsheet', { to: 200 })) return 'sheet';
    const names = zipEntryNames(bytes);
    const has = (prefix) => names.some((n) => n.startsWith(prefix));
    if (has('Contents/') && (has('Contents/section') || has('Contents/content.hpf'))) return 'hwp';
    if (has('word/')) return 'docx';
    if (has('xl/')) return 'sheet';
    if (has('ppt/')) return 'pptx';
    return null;
  }
  // OLE 복합 문서: hwp / xls / doc / ppt
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    if (contains(bytes, 'HWP Document File')) return 'hwp';
    if (contains(bytes, 'Workbook', { utf16: true }) || contains(bytes, 'Book', { utf16: true })) return 'sheet';
    if (contains(bytes, 'WordDocument', { utf16: true })) return 'legacy';
    if (contains(bytes, 'PowerPoint Document', { utf16: true })) return 'legacy';
    return null;
  }
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image';
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return 'image';
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return 'image';
  if (startsWith(bytes, [0x42, 0x4d])) return 'image';
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && contains(bytes, 'WEBP', { to: 16 })) return 'image';
  return null;
}

export function detectFormat(name, bytes) {
  const ext = extOf(name);
  const byExt = EXT_MAP[ext] || null;
  const byMagic = sniff(bytes);
  // 확장자와 내용이 다르면 내용을 믿는다 (예: 확장자 없이 공유된 파일).
  // 단, 텍스트/엑셀 계열(csv, html로 된 .xls 등)은 매직이 없으므로 확장자를 따른다.
  if (byMagic && byMagic !== byExt) return byMagic;
  if (byExt) return byExt;
  if (looksLikeText(bytes)) return 'text';
  return null;
}

function looksLikeText(bytes) {
  const n = Math.min(bytes.length, 4096);
  if (n === 0) return true;
  let bad = 0;
  for (let i = 0; i < n; i++) {
    const b = bytes[i];
    if (b === 0) return false;
    if (b < 0x09 || (b > 0x0d && b < 0x20)) bad++;
  }
  return bad / n < 0.02;
}

// 한국어 텍스트 파일은 UTF-8 이 아니라 CP949(EUC-KR)인 경우가 많다.
export function decodeText(bytes) {
  if (startsWith(bytes, [0xef, 0xbb, 0xbf])) return new TextDecoder('utf-8').decode(bytes.subarray(3));
  if (startsWith(bytes, [0xff, 0xfe])) return new TextDecoder('utf-16le').decode(bytes.subarray(2));
  if (startsWith(bytes, [0xfe, 0xff])) return new TextDecoder('utf-16be').decode(bytes.subarray(2));
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try {
      return new TextDecoder('euc-kr').decode(bytes);
    } catch {
      return new TextDecoder('utf-8').decode(bytes);
    }
  }
}

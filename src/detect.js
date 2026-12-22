import { isMhtml } from './core/mhtml.js';

// 파일 이름(확장자)과 내용(매직 바이트)으로 어떤 뷰어를 쓸지 결정한다.

const EXT_MAP = {
  hwp: 'hwp', hwpx: 'hwp', hwt: 'hwp', hwtx: 'hwp', hml: 'hwp',
  pdf: 'pdf', ai: 'pdf',
  docx: 'docx', docm: 'docx', dotx: 'docx', dotm: 'docx',
  doc: 'word', dot: 'word', odt: 'word', ott: 'word', rtf: 'rtf',
  xlsx: 'sheet', xlsm: 'sheet', xltx: 'sheet', xltm: 'sheet', xls: 'sheet', xlt: 'sheet', ods: 'sheet', ots: 'sheet',
  cell: 'sheet', show: 'pptx', // 한셀·한쇼 (OOXML 로 저장된 파일)
  xlsb: 'table', csv: 'table', tsv: 'table',
  pptx: 'pptx', pptm: 'pptx', ppsx: 'pptx', ppsm: 'pptx', potx: 'pptx', potm: 'pptx',
  ppt: 'slides', pps: 'slides', pot: 'slides', odp: 'slides', otp: 'slides',
  jpg: 'image', jpeg: 'image', jfif: 'image', png: 'image', apng: 'image', gif: 'image',
  webp: 'image', bmp: 'image', svg: 'image', avif: 'image', ico: 'image',
  heic: 'raster', heif: 'raster', tif: 'raster', tiff: 'raster', psd: 'raster', psb: 'raster', wmf: 'raster', emf: 'raster',
  // 카메라 원본(RAW)
  cr2: 'raster', cr3: 'raster', nef: 'raster', nrw: 'raster', arw: 'raster', srf: 'raster', sr2: 'raster', dng: 'raster', raf: 'raster',
  orf: 'raster', rw2: 'raster', pef: 'raster', srw: 'raster', raw: 'raster', '3fr': 'raster', erf: 'raster', mos: 'raster', mrw: 'raster',
  mp4: 'media', m4v: 'media', mov: 'media', webm: 'media', mkv: 'media', mp3: 'media', m4a: 'media', aac: 'media',
  wav: 'media', ogg: 'media', oga: 'media', opus: 'media', flac: 'media', weba: 'media',
  pages: 'iwork', numbers: 'iwork', key: 'iwork',
  zip: 'archive', '7z': 'archive', rar: 'archive', tar: 'archive', gz: 'archive', tgz: 'archive', bz2: 'archive', xz: 'archive', iso: 'archive', cab: 'archive',
  cbz: 'archive', cbr: 'archive', cb7: 'archive', cbt: 'archive',
  eml: 'mail', msg: 'mail',
  epub: 'epub', md: 'markdown', markdown: 'markdown', html: 'html', htm: 'html', xhtml: 'html', mht: 'html', mhtml: 'html', ipynb: 'notebook',
  dxf: 'dxf', dwg: 'dwg',
  stl: 'model', obj: 'model', ply: 'model', glb: 'model', gltf: 'model', '3mf': 'model', fbx: 'model',
  ttf: 'font', otf: 'font', ttc: 'font', otc: 'font', woff: 'font', woff2: 'font',
  txt: 'text', text: 'text', log: 'text', json: 'text',
  xml: 'text', yaml: 'text', yml: 'text', ini: 'text', cfg: 'text', conf: 'text', toml: 'text',
  csv_txt: 'text', srt: 'text', smi: 'text', vtt: 'text', sql: 'text',
  ics: 'text', vcf: 'text', tex: 'text', properties: 'text', gradle: 'text', diff: 'text', patch: 'text', env: 'text',
  swift: 'text', dart: 'text', lua: 'text', r: 'text', scala: 'text', pl: 'text', vb: 'text', scss: 'text', less: 'text', cjs: 'text', graphql: 'text',
  css: 'text', js: 'text', mjs: 'text', ts: 'text', jsx: 'text', tsx: 'text', py: 'text',
  java: 'text', kt: 'text', c: 'text', h: 'text', cpp: 'text', hpp: 'text', cs: 'text',
  go: 'text', rs: 'text', rb: 'text', php: 'text', sh: 'text', bat: 'text', cmd: 'text', ps1: 'text',
};

export const BADGE = {
  hwp: ['HWP', 'hwp'],
  pdf: ['PDF', 'pdf'],
  docx: ['DOC', 'doc'],
  word: ['DOC', 'doc'],
  rtf: ['DOC', 'doc'],
  sheet: ['XLS', 'xls'],
  table: ['XLS', 'xls'],
  pptx: ['PPT', 'ppt'],
  slides: ['PPT', 'ppt'],
  image: ['IMG', 'img'],
  raster: ['IMG', 'img'],
  media: ['AV', 'img'],
  iwork: ['MAC', 'doc'],
  text: ['TXT', 'txt'],
  archive: ['ZIP', 'zip'],
  mail: ['MAIL', 'mail'],
  epub: ['EPUB', 'book'],
  markdown: ['MD', 'txt'],
  html: ['WEB', 'mail'],
  notebook: ['NB', 'ppt'],
  dxf: ['CAD', 'cad'],
  dwg: ['CAD', 'cad'],
  model: ['3D', 'cad'],
  font: ['가', 'txt'],
};

export const ACCEPT = Object.keys(EXT_MAP)
  .filter((e) => !e.includes('_'))
  .map((e) => '.' + e)
  .join(',');

// 이름만 보고 어떤 형식인지 (목록의 아이콘용)
export const formatOf = (name) => EXT_MAP[extOf(name)] ?? null;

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

// OLE 복합 문서의 최상위 스트림 이름을 읽는다.
// 문서 안에 끼워 넣은 엑셀 표 같은 하위 개체의 이름과 섞이면 형식을 잘못 판단하므로,
// 전체 바이트에서 글자를 찾지 않고 디렉터리의 루트 바로 아래만 본다.
function oleRootNames(bytes) {
  const names = new Set();
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const END = 0xfffffffa; // 이 값 이상은 특수 표시
  try {
    const size = 1 << view.getUint16(30, true);
    const at = (sector) => (sector + 1) * size;
    const fatSectors = [];
    for (let i = 0; i < 109; i++) {
      const s = view.getUint32(76 + i * 4, true);
      if (s < END) fatSectors.push(s);
    }
    let difat = view.getUint32(68, true);
    for (let n = 0; difat < END && n < 4096; n++) {
      for (let i = 0; i < size / 4 - 1; i++) {
        const s = view.getUint32(at(difat) + i * 4, true);
        if (s < END) fatSectors.push(s);
      }
      difat = view.getUint32(at(difat) + size - 4, true);
    }
    const next = (s) => view.getUint32(at(fatSectors[Math.floor(s / (size / 4))]) + (s % (size / 4)) * 4, true);
    const entries = [];
    for (let s = view.getUint32(48, true), n = 0; s < END && n < 65536; s = next(s), n++) {
      for (let p = at(s); p < at(s) + size; p += 128) entries.push(p);
    }
    const dec = new TextDecoder('utf-16le');
    const stack = [view.getUint32(entries[0] + 76, true)];
    const seen = new Set();
    while (stack.length) {
      const id = stack.pop();
      if (id >= entries.length || seen.has(id)) continue;
      seen.add(id);
      const p = entries[id];
      const len = Math.max(0, Math.min(64, view.getUint16(p + 64, true)) - 2);
      names.add(dec.decode(bytes.subarray(p, p + len)));
      stack.push(view.getUint32(p + 68, true), view.getUint32(p + 72, true)); // 형제 항목만 따라간다
    }
  } catch {
    // 목차가 깨진 파일: 읽은 데까지만 쓴다
  }
  return names;
}

const digit = (b) => b >= 0x30 && b <= 0x39;

function sniff(bytes, byExt) {
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46])) return 'pdf'; // %PDF
  // ZIP 기반: docx/xlsx/pptx/hwpx/ods
  if (startsWith(bytes, [0x50, 0x4b, 0x03, 0x04])) {
    if (contains(bytes, 'hwp+zip', { to: 200 })) return 'hwp';
    if (contains(bytes, 'opendocument.spreadsheet', { to: 200 })) return 'sheet';
    if (contains(bytes, 'opendocument.text', { to: 200 })) return 'word';
    if (contains(bytes, 'opendocument.presentation', { to: 200 })) return 'slides';
    const names = zipEntryNames(bytes);
    if (!names.length) return null; // 뒷부분이 잘린 파일
    const has = (prefix) => names.some((n) => n.startsWith(prefix));
    if (names.includes('Contents/content.hpf') || (has('Contents/section') && names.includes('version.xml'))) return 'hwp';
    // word/ 같은 이름의 폴더가 들어 있을 뿐인 보통 압축 파일과 구별한다
    const office = names.includes('[Content_Types].xml');
    if (office && has('word/')) return 'docx';
    if (office && has('xl/')) return names.includes('xl/workbook.bin') ? 'table' : 'sheet';
    if (office && has('ppt/')) return 'pptx';
    if (names.some((n) => /^Index\/.+\.iwa$/.test(n)) || names.includes('Index.zip')) return 'iwork';
    if (names.includes('META-INF/container.xml') && contains(bytes, 'epub+zip', { to: 400 })) return 'epub';
    if (office && names.some((n) => /^3D\/.*\.model$/i.test(n))) return 'model';
    return 'archive';
  }
  // OLE 복합 문서: hwp / xls / doc / ppt
  if (startsWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    const names = oleRootNames(bytes);
    if (names.has('FileHeader') && (names.has('BodyText') || names.has('DocInfo'))) return 'hwp';
    if (names.has('WordDocument')) return 'word';
    if (names.has('PowerPoint Document')) return 'slides';
    if (names.has('Workbook') || names.has('Book')) return 'sheet';
    if (names.has('EncryptedPackage')) {
      // 암호 걸린 docx/xlsx/pptx: 속을 볼 수 없으니 확장자를 따른다. (pptx 는 암호를 풀 수 있는 엔진으로)
      return byExt === 'pptx' ? 'slides' : byExt;
    }
    if (contains(bytes, 'HWP Document File')) return 'hwp';
    if (names.has('__properties_version1.0')) return 'mail';
    return null;
  }
  if (startsWith(bytes, [0x7b, 0x5c, 0x72, 0x74, 0x66])) return 'rtf'; // {\\rtf
  if (startsWith(bytes, [0x49, 0x49, 0x2a, 0x00]) || startsWith(bytes, [0x4d, 0x4d, 0x00, 0x2a]) || startsWith(bytes, [0x49, 0x49, 0x2b, 0x00, 0x08]) || startsWith(bytes, [0x4d, 0x4d, 0x00, 0x2b, 0x00, 0x08])) return 'raster'; // TIFF
  if (startsWith(bytes, [0x38, 0x42, 0x50, 0x53])) return 'raster'; // PSD
  if (startsWith(bytes, [0x37, 0x7a, 0xbc, 0xaf]) || startsWith(bytes, [0x52, 0x61, 0x72, 0x21]) || startsWith(bytes, [0x1f, 0x8b])) return 'archive'; // 7z, rar, gz
  if (startsWith(bytes, [0x67, 0x6c, 0x54, 0x46])) return 'model'; // glTF
  if (startsWith(bytes, [0x41, 0x43, 0x31, 0x30]) && digit(bytes[4]) && digit(bytes[5]) && !(bytes[6] >= 0x20)) return 'dwg'; // AC10xx
  if (startsWith(bytes, [0x00, 0x01, 0x00, 0x00, 0x00]) || startsWith(bytes, [0x4f, 0x54, 0x54, 0x4f]) || startsWith(bytes, [0x77, 0x4f, 0x46, 0x46]) || startsWith(bytes, [0x77, 0x4f, 0x46, 0x32])) return 'font';
  if (startsWith(bytes, [0xd7, 0xcd, 0xc6, 0x9a]) || (startsWith(bytes, [1, 0, 0, 0]) && contains(bytes, ' EMF', { from: 40, to: 44 }))) return 'raster'; // WMF, EMF
  if ((startsWith(bytes, [0x49, 0x44, 0x33]) && bytes[3] < 0x10) || startsWith(bytes, [0x66, 0x4c, 0x61, 0x43]) || startsWith(bytes, [0x4f, 0x67, 0x67, 0x53]) || startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3])) return 'media'; // MP3, FLAC, OGG, MKV/WEBM
  if (contains(bytes, 'ftyp', { from: 4, to: 8 })) {
    const brand = String.fromCharCode(...bytes.subarray(8, 12));
    if (/^(hei|hev|mif1|msf1)/.test(brand)) return contains(bytes, 'avif', { to: 64 }) ? 'image' : 'raster';
    if (/^avi[fs]/.test(brand)) return 'image';
    return 'media';
  }
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image';
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47])) return 'image';
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) return 'image';
  if (startsWith(bytes, [0x42, 0x4d]) && bytes[15] === 0 && bytes[16] === 0 && bytes[17] === 0 && [12, 16, 40, 52, 56, 64, 108, 124].includes(bytes[14])) return 'image'; // BMP
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && contains(bytes, 'WEBP', { to: 16 })) return 'image';
  return null;
}

const TEXT_IN_DISGUISE = new Set(['word', 'docx', 'rtf', 'slides', 'pptx', 'iwork']);

export function detectFormat(name, bytes) {
  const ext = extOf(name);
  const byExt = EXT_MAP[ext] || null;
  // CBZ·3MF·APK 같은 ZIP, TIFF 구조의 카메라 원본은 확장자가 더 정확하다
  if (byExt === 'raster' && !/^(heic|heif|tiff?|ps[db]|[we]mf)$/.test(ext)) return 'raster';
  const byMagic = sniff(bytes, byExt);
  if (byMagic === 'archive' && byExt) return byExt;
  // 확장자와 내용이 다르면 내용을 믿는다 (예: 확장자 없이 공유된 파일).
  // 단, 텍스트/엑셀 계열(csv, html로 된 .xls 등)은 매직이 없으므로 확장자를 따른다.
  if (byMagic && byMagic !== byExt) return byMagic;
  // 이름만 문서이고 속은 글자인 파일 (옛 프로그램의 .doc, 웹 화면을 그대로 저장한 .doc 등)
  if (!byMagic && TEXT_IN_DISGUISE.has(byExt) && bytes.length && looksLikeText(bytes)) return isWeb(bytes) ? 'html' : 'text';
  // 이름만 엑셀이고 속은 글자인 파일 (관공서·쇼핑몰에서 내려받는 .xls 는 웹 표인 경우가 많다)
  if (!byMagic && byExt === 'sheet' && bytes.length && looksLikeText(bytes)) return 'table';
  if (byExt) return byExt;
  if (looksLikeText(bytes)) return isWeb(bytes) ? 'html' : 'text';
  return null;
}

// 웹 문서이거나, 웹 문서를 그림과 함께 묶은 보관 파일(MHTML)
function isWeb(bytes) {
  const head = decodeText(bytes.subarray(0, 8192)).replace(/^\s*(?:<\?xml[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*/, '');
  return /^<(?:!doctype html|html|head|meta|body|style|table|div|h[1-6]|p)\b/i.test(head) || isMhtml(bytes);
}

export function looksLikeText(bytes) {
  if (startsWith(bytes, [0xff, 0xfe]) || startsWith(bytes, [0xfe, 0xff])) return bytes.length % 2 === 0; // UTF-16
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
    // 깨진 글자 하나 때문에 문서 전체를 다른 방식으로 읽지 않게, 덜 깨지는 쪽을 고른다
    const utf8 = new TextDecoder('utf-8').decode(bytes);
    const korean = new TextDecoder('euc-kr').decode(bytes);
    return broken(utf8) < broken(korean) ? utf8 : korean;
  }
}

export const broken = (s) => s.split('\ufffd').length - 1;

// 웹 문서는 스스로 적어 둔 문자 방식을 먼저 따른다
export function decodeHtml(bytes) {
  const text = decodeText(bytes);
  const charset = /<meta[^>]+charset=["']?([\w-]+)/i.exec(text.slice(0, 4096))?.[1];
  if (!charset || /utf-?8|utf-?16|euc-kr|ks_c/i.test(charset)) return text;
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return text;
  }
}

// 아웃룩 메일(MSG) 읽기. OLE 복합 문서 안에 속성 하나가 스트림 하나로 들어 있다.

import { decodeText } from '../detect.js';

const CODEPAGES = { 949: 'euc-kr', 51949: 'euc-kr', 65001: 'utf-8', 932: 'shift_jis', 936: 'gbk', 950: 'big5', 874: 'windows-874', 20127: 'windows-1252', 20866: 'koi8-r', 50220: 'iso-2022-jp', 51932: 'euc-jp', 54936: 'gb18030' };
const charsetOf = (cp) => CODEPAGES[cp] ?? (cp >= 1250 && cp <= 1258 ? `windows-${cp}` : cp >= 28591 && cp <= 28605 ? `iso-8859-${cp - 28590}` : null);

function decodeWith(charset, bytes) {
  try {
    return new TextDecoder(charset).decode(bytes);
  } catch {
    return new TextDecoder('utf-8').decode(bytes);
  }
}

export async function readMsg(bytes) {
  const lib = await import('cfb');
  const CFB = lib.read ? lib : lib.default;
  const file = CFB.read(bytes, { type: 'array' });
  const entries = file.FullPaths.map((path, i) => ({ path: path.replace(/^[^/]*\//, ''), entry: file.FileIndex[i] }));
  let ansi = 'euc-kr';

  const propsOf = (dir) => {
    const props = new Map();
    for (const { path, entry } of entries) {
      if (!path.startsWith(dir)) continue;
      const m = /^__substg1\.0_([0-9A-F]{4})([0-9A-F]{4})$/i.exec(path.slice(dir.length));
      if (m && entry.content) props.set(m[1].toUpperCase(), { type: m[2].toUpperCase(), data: new Uint8Array(entry.content) });
    }
    const fixed = entries.find((e) => e.path === `${dir}__properties_version1.0`)?.entry.content;
    return {
      raw: (id) => props.get(id)?.data,
      text(id) {
        const p = props.get(id);
        return p ? new TextDecoder(p.type === '001F' ? 'utf-16le' : ansi).decode(p.data).replace(/\0+$/, '') : '';
      },
      // 숫자·날짜처럼 길이가 정해진 속성은 한 스트림에 16바이트씩 모여 있다
      fixed(id) {
        if (!fixed) return null;
        const b = new Uint8Array(fixed);
        const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
        for (let p = dir ? 8 : 32; p + 16 <= b.length; p += 16) if (v.getUint16(p + 2, true) === id) return { v, at: p + 8 };
        return null;
      },
    };
  };

  const top = propsOf('');
  const codepage = top.fixed(0x3ffd);
  if (codepage) ansi = charsetOf(codepage.v.getUint32(codepage.at, true)) ?? ansi;
  const webCode = top.fixed(0x3fde);
  const webCharset = webCode && charsetOf(webCode.v.getUint32(webCode.at, true));
  const fileTime = (id) => {
    const f = top.fixed(id);
    const ms = f ? Number(f.v.getBigUint64(f.at, true) / 10000n) - 11644473600000 : 0;
    return ms > 0 ? new Date(ms) : null;
  };

  let html = '';
  let text = top.text('1000');
  const raw = top.raw('1013');
  if (raw) {
    const charset = /charset=["']?([\w-]+)/i.exec(new TextDecoder('latin1').decode(raw.subarray(0, 2048)))?.[1];
    html = raw.length > 4 && raw[1] === 0 && raw[3] === 0 ? new TextDecoder('utf-16le').decode(raw) : (charset ?? webCharset) ? decodeWith(charset ?? webCharset, raw) : decodeText(raw);
  } else if (top.raw('1009')) {
    try {
      const found = fromRtf(unpackRtf(top.raw('1009')), ansi);
      if (found.html) html = found.html;
      else text ||= found.text;
    } catch (err) {
      console.warn('msg rtf', err);
    }
  }

  const dirs = [...new Set(entries.map((e) => /^(__attach_version1\.0_#[0-9A-F]+\/)/i.exec(e.path)?.[1]).filter(Boolean))];
  const attachments = dirs
    .map((dir) => {
      const a = propsOf(dir);
      return { name: a.text('3707') || a.text('3704') || a.text('3001') || '이름 없는 첨부', cid: a.text('3712'), type: a.text('370E'), data: a.raw('3701') ?? innerMail(CFB, entries, `${dir}__substg1.0_3701000D/`), inner: !a.raw('3701') };
    })
    .filter((a) => a.data)
    .map((a) => (a.inner && !/\.msg$/i.test(a.name) ? { ...a, name: `${a.name.replace(/[\\/:*?"<>|]/g, ' ').trim()}.msg` } : a));
  const address = [top.text('5D01'), top.text('0C1F')].find((s) => s.includes('@')) ?? '';
  return {
    subject: top.text('0037'),
    from: { name: top.text('0C1A') || top.text('0042'), address },
    to: top.text('0E04'),
    cc: top.text('0E03'),
    date: fileTime(0x0039) ?? fileTime(0x0e06),
    html,
    text,
    attachments,
  };
}

// 메일 안에 통째로 첨부한 다른 메일. 저장소 하나로 들어 있으므로 따로 떼어 새 MSG 로 만든다.
function innerMail(CFB, entries, dir) {
  const inside = entries.filter((e) => e.path.startsWith(dir) && e.path.length > dir.length && e.entry.type === 2);
  if (!inside.length) return null;
  const file = CFB.utils.cfb_new();
  for (const { path, entry } of inside) {
    const name = path.slice(dir.length);
    let content = new Uint8Array(entry.content ?? []);
    if (name === '__properties_version1.0') {
      // 속에 든 메일의 머리는 24바이트, 따로 있는 메일은 32바이트다
      const longer = new Uint8Array(content.length + 8);
      longer.set(content.subarray(0, 24));
      longer.set(content.subarray(24), 32);
      content = longer;
    }
    CFB.utils.cfb_add(file, `/${name}`, content);
  }
  return new Uint8Array(CFB.write(file, { type: 'array' }));
}

// 아웃룩의 압축 RTF (MS-OXRTFCP)
function unpackRtf(b) {
  const v = new DataView(b.buffer, b.byteOffset, b.byteLength);
  const size = v.getUint32(4, true);
  if (v.getUint32(8, true) === 0x414c454d) return b.subarray(16, 16 + size); // 압축하지 않은 것
  const seed =
    '{\\rtf1\\ansi\\mac\\deff0\\deftab720{\\fonttbl;}{\\f0\\fnil \\froman \\fswiss \\fmodern \\fscript \\fdecor MS Sans SerifSymbolArialTimes New RomanCourier{\\colortbl\\red0\\green0\\blue0\r\n\\par \\pard\\plain\\f0\\fs20\\b\\i\\u\\tab\\tx';
  const dict = new Uint8Array(4096);
  for (let i = 0; i < seed.length; i++) dict[i] = seed.charCodeAt(i);
  let w = seed.length;
  const out = [];
  const put = (c) => {
    out.push(c);
    dict[w] = c;
    w = (w + 1) & 4095;
  };
  for (let p = 16; p < b.length && out.length < size; ) {
    const flags = b[p++];
    for (let bit = 0; bit < 8 && p < b.length; bit++) {
      if (!(flags & (1 << bit))) {
        put(b[p++]);
        continue;
      }
      const token = (b[p] << 8) | b[p + 1];
      p += 2;
      let from = token >> 4;
      if (from === w) return Uint8Array.from(out);
      for (let n = (token & 15) + 2; n > 0; n--) {
        put(dict[from]);
        from = (from + 1) & 4095;
      }
    }
  }
  return Uint8Array.from(out);
}

const RTF_SYMBOLS = { lquote: '\u2018', rquote: '\u2019', ldblquote: '\u201c', rdblquote: '\u201d', bullet: '\u2022', endash: '\u2013', emdash: '\u2014', enspace: '\u2002', emspace: '\u2003' };

// RTF 안에 감싸 둔 원래 HTML 을 꺼낸다 (MS-OXRTFEX). 감싸 둔 것이 없으면 글만 꺼낸다.
function fromRtf(bytes, charset) {
  const s = new TextDecoder('latin1').decode(bytes);
  const isHtml = s.includes('\\fromhtml1');
  charset = charsetOf(Number(/\\ansicpg(\d+)/.exec(s)?.[1])) ?? charset;
  let out = '';
  let pending = [];
  const flush = () => {
    if (pending.length) out += new TextDecoder(charset).decode(Uint8Array.from(pending));
    pending = [];
  };
  const stack = [];
  let state = { hidden: false, tag: false, skip: false, uc: 1 };
  let skipNext = 0; // \u 뒤에 붙는 대체 글자
  for (const m of s.matchAll(/\\'([0-9a-f]{2})|\\([a-z]+)(-?\d+)? ?|\\([^a-z])|([{}])|([^\\{}]+)/gi)) {
    const [, hex, word, num, symbol, brace, plain] = m;
    const visible = !state.skip && (state.tag || !state.hidden);
    if (hex) {
      if (skipNext > 0) skipNext--;
      else if (visible) pending.push(parseInt(hex, 16));
      continue;
    }
    flush();
    if (brace === '{') stack.push({ ...state });
    else if (brace === '}') state = stack.pop() ?? state;
    else if (word) {
      if (word === 'htmlrtf') state.hidden = num !== '0';
      else if (word === 'htmltag') Object.assign(state, { tag: true, skip: false });
      else if (/^(fonttbl|colortbl|stylesheet|info|pntext|generator)$/.test(word)) state.skip = true;
      else if (word === 'uc') state.uc = Number(num ?? 1);
      else if (!visible) continue;
      else if (RTF_SYMBOLS[word]) out += RTF_SYMBOLS[word];
      else if (word === 'u') {
        out += String.fromCharCode((Number(num) + 65536) % 65536);
        skipNext = state.uc;
      } else if (word === 'par' || word === 'line') out += '\r\n';
      else if (word === 'tab') out += '\t';
    } else if (symbol) {
      if (symbol === '*') state.skip = true;
      else if (visible && /[\\{}]/.test(symbol)) out += symbol;
      else if (visible && symbol === '~') out += ' ';
    } else if (plain && visible) {
      let t = plain.replace(/[\r\n]+/g, '');
      if (skipNext > 0 && t) {
        const drop = Math.min(skipNext, t.length);
        t = t.slice(drop);
        skipNext -= drop;
      }
      out += t;
    }
  }
  flush();
  return isHtml ? { html: out, text: '' } : { html: '', text: out.trim() };
}

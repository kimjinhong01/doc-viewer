// 웹 보관 파일(MHT, MHTML). 웹 화면 하나와 거기 딸린 그림·서식을 메일처럼 묶어 둔 것.
// 워드·엑셀과 여러 업무 시스템이 이것을 .doc 나 .xls 라는 이름으로 내보낸다.

const latin1 = (bytes) => {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return s;
};
const toBytes = (s) => Uint8Array.from(s, (c) => c.charCodeAt(0));

export const isMhtml = (bytes) =>
  /^\s*(?:[\w-]+:[^\r\n]*\r?\n(?:[ \t][^\r\n]*\r?\n)*)*?content-type:\s*multipart\/(?:related|alternative|mixed)/i.test(latin1(bytes.subarray(0, 4096)));

function split(raw) {
  const gap = /\r?\n\r?\n/.exec(raw);
  const head = gap ? raw.slice(0, gap.index) : raw;
  const headers = {};
  for (const line of head.replace(/\r?\n[ \t]+/g, ' ').split(/\r?\n/)) {
    const m = /^([\w-]+):\s*(.*)$/.exec(line);
    if (m) headers[m[1].toLowerCase()] = m[2].trim();
  }
  return { headers, body: gap ? raw.slice(gap.index + gap[0].length) : '' };
}

const param = (value, name) => new RegExp(`${name}\\s*=\\s*(?:"([^"]*)"|([^;\\s]+))`, 'i').exec(value ?? '')?.slice(1).find(Boolean);

function decodeBody(body, encoding) {
  if (/base64/i.test(encoding)) {
    try {
      return toBytes(atob(body.replace(/[^A-Za-z0-9+/]/g, '')));
    } catch {
      return new Uint8Array();
    }
  }
  if (/quoted-printable/i.test(encoding)) {
    body = body.replace(/[ \t]+$/gm, '').replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/gi, (_, hex) => String.fromCharCode(parseInt(hex, 16)));
  }
  return toBytes(body);
}

function parts(raw, out = [], depth = 0) {
  const { headers, body } = split(raw);
  const type = headers['content-type'] ?? 'text/plain';
  const boundary = /^multipart\//i.test(type) && param(type, 'boundary');
  if (boundary && depth < 8) {
    const pieces = `\n${body}`.split(`\n--${boundary}`).slice(1);
    for (const piece of pieces) {
      if (piece.startsWith('--')) break;
      parts(piece.replace(/^[ \t]*\r?\n/, '').replace(/\r$/, ''), out, depth + 1);
    }
  } else {
    out.push({
      type: type.split(';')[0].trim().toLowerCase(),
      charset: param(type, 'charset'),
      location: headers['content-location'] ?? '',
      id: (headers['content-id'] ?? '').replace(/^<|>$/g, ''),
      bytes: decodeBody(body, headers['content-transfer-encoding'] ?? ''),
    });
  }
  return out;
}

const resolve = (url, base) => {
  try {
    return new URL(url, base || 'file:///x/').href;
  } catch {
    return url;
  }
};
const last = (url) => {
  const name = url.split(/[?#]/)[0].split(/[\\/]/).pop();
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
};

function dataUrl(part) {
  return `data:${part.type};base64,${btoa(latin1(part.bytes))}`;
}

/** 엑셀이 저장한 웹 보관 파일에서 시트마다의 [이름, HTML] 을 꺼낸다. */
export function readMhtmlSheets(bytes, decode) {
  const pages = parts(latin1(bytes)).filter((p) => /html/.test(p.type) && p.bytes.length);
  const text = pages.map((p) => textOf(p, decode));
  const names = [...(text[0] ?? '').matchAll(/<x:Name>([^<]*)<\/x:Name>\s*<x:WorksheetSource HRef="([^"]*)"/gi)];
  const sheets = names
    .map(([, name, href]) => [new DOMParser().parseFromString(name, 'text/html').body.textContent, text[pages.findIndex((p) => last(p.location) === last(href))]])
    .filter(([, html]) => html);
  return sheets.length ? sheets : text.filter((t) => /<table/i.test(t)).map((t, i) => [`Sheet${i + 1}`, t]);
}

function textOf(part, decode) {
  try {
    return part.charset ? new TextDecoder(part.charset).decode(part.bytes) : decode(part.bytes);
  } catch {
    return decode(part.bytes);
  }
}

/** 웹 보관 파일에서 본문 HTML 을 꺼내고, 딸린 그림과 서식을 그 안에 넣어 돌려준다. 본문이 없으면 null. */
export function readMhtml(bytes, decode) {
  const all = parts(latin1(bytes));
  const main = all.find((p) => /html/.test(p.type) && p.bytes.length) ?? null;
  if (!main) return null;
  const text = (p) => textOf(p, decode);
  const byUrl = new Map();
  const byName = new Map();
  for (const p of all) {
    if (p === main) continue;
    if (p.id) byUrl.set(`cid:${p.id}`, p);
    if (!p.location) continue;
    byUrl.set(resolve(p.location, main.location), p);
    const name = last(p.location);
    if (!byName.has(name)) byName.set(name, p);
  }
  const find = (url, base = main.location) => {
    if (/^data:/i.test(url)) return null;
    return byUrl.get(url) ?? byUrl.get(resolve(url, base)) ?? byName.get(last(url)) ?? null;
  };
  const styled = (css, base) =>
    css.replace(/url\(\s*(["']?)([^"')]+)\1\s*\)/gi, (m, q, url) => {
      const p = find(url.trim(), base);
      return p ? `url("${dataUrl(p)}")` : m;
    });

  const doc = new DOMParser().parseFromString(text(main), 'text/html');
  for (const link of doc.querySelectorAll('link[href]')) {
    const p = /stylesheet/i.test(link.rel) && find(link.getAttribute('href'));
    if (p) link.replaceWith(Object.assign(doc.createElement('style'), { textContent: styled(text(p), p.location) }));
  }
  for (const style of doc.querySelectorAll('style')) style.textContent = styled(style.textContent);
  for (const el of doc.querySelectorAll('[style*="url("]')) el.setAttribute('style', styled(el.getAttribute('style')));
  for (const el of doc.querySelectorAll('img[src], input[src], [background]')) {
    for (const key of ['src', 'background']) {
      const p = el.hasAttribute(key) && find(el.getAttribute(key).trim());
      if (p && /^image\//.test(p.type)) el.setAttribute(key, dataUrl(p));
    }
    el.removeAttribute('srcset');
  }
  return `<!doctype html>${doc.documentElement.outerHTML}`;
}

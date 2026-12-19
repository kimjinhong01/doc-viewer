// 웹 문서 계열: HTML, 마크다운, 주피터 노트북, 전자책(EPUB)
import { createHtmlFrame } from '../core/html-frame.js';
import { isMhtml, readMhtml } from '../core/mhtml.js';
import { decodeHtml, decodeText } from '../detect.js';

const fail = (msg) => Object.assign(new Error(msg), { userFacing: true });
const escape = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);

const ARTICLE = `
body{margin:0;padding:40px 48px 56px;font:16px/1.75 "Pretendard","Malgun Gothic","맑은 고딕","Apple SD Gothic Neo","Noto Sans KR",sans-serif;color:#1d2330;background:#fff}
h1,h2,h3,h4{line-height:1.35;margin:1.6em 0 .6em;letter-spacing:-.01em}h1{font-size:1.9em;margin-top:0}h2{font-size:1.45em;padding-bottom:.3em;border-bottom:1px solid #e6e9ef}h3{font-size:1.2em}
p,ul,ol,blockquote,pre,table{margin:0 0 1em}a{color:#2f5ae0}hr{border:0;border-top:1px solid #e0e4ec;margin:2em 0}
blockquote{margin-left:0;padding:.2em 1em;border-left:4px solid #d5dbe8;color:#56607a}
code{font:.9em "D2Coding","Cascadia Mono",Consolas,"Malgun Gothic",ui-monospace,monospace;background:#f2f4f8;padding:.15em .4em;border-radius:5px}
pre{background:#f6f7fa;padding:14px 16px;border-radius:10px;overflow:hidden;white-space:pre-wrap;line-height:1.55}pre code{background:none;padding:0}
table{border-collapse:collapse}th,td{border:1px solid #dde2ec;padding:7px 12px;text-align:left}th{background:#f6f7fa}
.hljs-comment,.hljs-quote{color:#7a869a;font-style:italic}.hljs-keyword,.hljs-selector-tag,.hljs-literal,.hljs-type{color:#a626a4}.hljs-string,.hljs-regexp,.hljs-addition{color:#2f7d32}.hljs-number,.hljs-attr,.hljs-attribute,.hljs-variable{color:#b35900}.hljs-title,.hljs-section,.hljs-name{color:#2558d9}.hljs-deletion{color:#c62828}
.nb-in,.nb-out{margin:0 0 14px}.nb-out pre{background:#fff;border:1px solid #e6e9ef}.nb-err{color:#b3261e}input[type=checkbox]{margin-right:.5em}
@media(max-width:600px){body{padding:24px 18px 40px}}`;

async function markdown(text) {
  const [{ default: MarkdownIt }, { default: hljs }] = await Promise.all([import('markdown-it'), import('highlight.js/lib/common')]);
  const md = new MarkdownIt({
    html: true,
    linkify: true,
    highlight: (code, lang) => (hljs.getLanguage(lang) ? hljs.highlight(code, { language: lang }).value : ''),
  });
  const front = /^---\r?\n(?:(?:[\w-]+:|[ \t]+\S|- |#)[^\n]*\n|\r?\n)+---\r?\n/.exec(text); // 글 정보(front matter)는 본문이 아니다
  return md
    .render(front ? text.slice(front[0].length) : text)
    .replace(/<li>(\s*<p>)?\[( |x)\] /gi, (m, p, x) => `<li style="list-style:none">${p ?? ''}<input type="checkbox" disabled${x === ' ' ? '' : ' checked'}>`);
}

export async function openMarkdown(o) {
  const html = await markdown(decodeText(o.bytes));
  return (await createHtmlFrame({ ...o, html, css: ARTICLE, width: 860 })).api;
}

export async function openHtml(o) {
  const html = (isMhtml(o.bytes) && readMhtml(o.bytes, decodeHtml)) || decodeHtml(o.bytes);
  const styled = /<(style|link)\b/i.test(html);
  return (await createHtmlFrame({ ...o, html, css: styled ? 'body{background:#fff}' : ARTICLE, width: 1080, reflow: !styled || /<meta[^>]+name=["']?viewport/i.test(html) })).api;
}

export async function openNotebook(o) {
  let cells;
  let lang;
  try {
    const book = JSON.parse(decodeText(o.bytes));
    cells = book.cells ?? book.worksheets[0].cells;
    if (!Array.isArray(cells)) throw new Error('no cells');
    lang = book.metadata?.kernelspec?.language ?? book.metadata?.language_info?.name ?? 'python';
  } catch {
    throw fail('노트북 파일이 손상됐거나 읽을 수 없는 구성이에요.');
  }
  const { default: hljs } = await import('highlight.js/lib/common');
  const join = (s) => (Array.isArray(s) ? s.join('') : String(s ?? ''));
  const code = (s) => (hljs.getLanguage(lang) ? hljs.highlight(s, { language: lang }).value : escape(s));
  const plain = (s) => escape(s.replace(/\u001b\[[\d;?]*[A-Za-z]/g, '').replace(/^.*\r(?!\n|$)/gm, '')); // 색 지정 부호와, 덮어쓴 진행 막대를 뺀다
  const output = (out) => {
    const d = out.data ?? out;
    const image = ['image/png', 'image/jpeg', 'png', 'jpeg'].find((k) => d[k]);
    if (image) return `<img src="data:image/${image.replace('image/', '')};base64,${join(d[image]).replace(/\s/g, '')}">`;
    if (d['image/svg+xml']) return join(d['image/svg+xml']);
    if (d['text/html']) return join(d['text/html']);
    if (out.ename) {
      const trace = (out.traceback ?? []).join('\n');
      return `<pre class="nb-err">${plain(trace || `${out.ename}: ${out.evalue}`)}</pre>`;
    }
    const text = d['text/plain'] ?? d.text;
    return text ? `<pre>${plain(join(text))}</pre>` : '';
  };
  const parts = [];
  for (const cell of cells) {
    const src = join(cell.source ?? cell.input);
    if (cell.cell_type === 'markdown') {
      // 글 칸에 붙여 넣은 그림
      const html = await markdown(src);
      parts.push(html.replace(/(<img[^>]+src=")attachment:([^"]+)"/g, (m, head, name) => {
        const file = cell.attachments?.[name] ?? cell.attachments?.[decodeURI(name)];
        const type = file && Object.keys(file).find((k) => k.startsWith('image/'));
        return type ? `${head}data:${type};base64,${join(file[type]).replace(/\s/g, '')}"` : m;
      }));
    }
    else if (cell.cell_type === 'code') {
      if (src.trim()) parts.push(`<div class="nb-in"><pre><code>${code(src)}</code></pre></div>`);
      for (const out of cell.outputs ?? []) parts.push(`<div class="nb-out">${output(out)}</div>`);
    } else if (src.trim()) parts.push(`<pre>${escape(src)}</pre>`);
  }
  return (await createHtmlFrame({ ...o, html: parts.join('\n') || '<p>내용이 없는 노트북이에요.</p>', css: ARTICLE, width: 960 })).api;
}

/* ───────── EPUB: 안에 든 장(章)들을 순서대로 이어 하나의 글로 만든다 ───────── */

const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', svg: 'image/svg+xml', webp: 'image/webp', ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2' };
const tags = (doc, name) => [...doc.getElementsByTagName('*')].filter((n) => n.localName === name);

export async function openEpub(o) {
  const urls = new Map();
  const cleanup = () => urls.forEach((u) => URL.revokeObjectURL(u));
  try {
    return await buildEpub(o, urls, cleanup);
  } catch (err) {
    cleanup();
    if (err?.userFacing) throw err;
    console.warn(err);
    throw fail('전자책 파일이 손상됐거나 읽을 수 없는 구성이에요.');
  }
}

async function buildEpub(o, urls, cleanup) {
  const { readZip } = await import('../core/zip.js');
  const files = new Map(readZip(o.bytes).map((e) => [e.name, e]));
  const text = (path) => (files.has(path) ? new TextDecoder().decode(files.get(path).read()) : null);
  const xml = (s) => new DOMParser().parseFromString(s, 'application/xml');
  const resolve = (base, href) => {
    const parts = href.startsWith('/') ? [] : base.split('/').slice(0, -1);
    for (const seg of href.split(/[?#]/)[0].split('/')) {
      if (seg === '..') parts.pop();
      else if (seg && seg !== '.') parts.push(seg);
    }
    const path = parts.join('/');
    if (files.has(path)) return path;
    try {
      return decodeURIComponent(path).normalize('NFC');
    } catch {
      return path;
    }
  };
  const url = (path) => {
    if (!files.has(path)) return '';
    if (!urls.has(path)) urls.set(path, URL.createObjectURL(new Blob([files.get(path).read()], { type: MIME[path.split('.').pop().toLowerCase()] ?? '' })));
    return urls.get(path);
  };

  const opfPath = tags(xml(text('META-INF/container.xml')), 'rootfile')[0].getAttribute('full-path');
  const opf = xml(text(opfPath));
  const items = new Map(tags(opf, 'item').map((n) => [n.getAttribute('id'), { path: resolve(opfPath, n.getAttribute('href')), type: n.getAttribute('media-type'), nav: /\bnav\b/.test(n.getAttribute('properties') ?? '') }]));
  const spine = tags(opf, 'itemref').map((n) => items.get(n.getAttribute('idref'))).filter(Boolean);
  const locked = text('META-INF/encryption.xml') ?? '';
  if (spine.some((s) => locked.includes(s.path))) throw fail('구입한 곳의 앱에서만 열리도록 잠긴(DRM) 전자책이에요.');
  const order = new Map(spine.map((s, i) => [s.path, i]));

  const css = new Map();
  const fixCss = (path, s) =>
    s.replace(/url\(\s*(["']?)(?!data:|https?:)([^)"']+)\1\s*\)/g, (m, q, href) => `url("${url(resolve(path, href))}")`).replace(/@import[^;]+;/g, '');
  const body = [];
  spine.forEach(({ path }, n) => {
    const raw = text(path);
    if (!raw) return;
    let doc = new DOMParser().parseFromString(raw, 'application/xhtml+xml');
    if (doc.querySelector('parsererror')) doc = new DOMParser().parseFromString(raw, 'text/html');
    for (const link of doc.querySelectorAll('link[rel~="stylesheet"]')) {
      const p = resolve(path, link.getAttribute('href') ?? '');
      if (!css.has(p)) css.set(p, fixCss(p, text(p) ?? ''));
    }
    for (const st of doc.querySelectorAll('style')) css.set(`${path}#${css.size}`, fixCss(path, st.textContent));
    const root = doc.querySelector('body') ?? doc.documentElement;
    for (const el of root.querySelectorAll('*')) {
      if (el.id) el.id = `c${n}--${el.id}`;
      for (const key of ['src', 'href', 'xlink:href']) {
        const val = el.getAttribute(key);
        if (!val || /^(data|https?|mailto|tel|blob):/i.test(val)) continue;
        if (/^(img|image|source)$/i.test(el.localName)) el.setAttribute(key, url(resolve(path, val)));
        else if (el.localName === 'a' && key === 'href') {
          const target = val.startsWith('#') ? n : order.get(resolve(path, val));
          const hash = val.split('#')[1];
          if (target !== undefined) el.setAttribute('href', hash ? `#c${target}--${hash}` : `#c${target}`);
        }
      }
    }
    body.push(`<section class="chapter ${root.getAttribute('class') ?? ''}" id="c${n}">${root.innerHTML}</section>`);
  });
  if (!body.length) throw fail('본문이 들어 있지 않은 전자책이에요.');

  // 목차: EPUB3 의 nav, 없으면 EPUB2 의 ncx
  const toc = [];
  const push = (title, href, base, level) => {
    const target = order.get(resolve(base, href));
    const hash = href.split('#')[1];
    if (title && target !== undefined) toc.push({ title, level, id: hash ? `c${target}--${hash}` : `c${target}`, chapter: `c${target}` });
  };
  const nav = [...items.values()].find((i) => i.nav);
  const ncx = [...items.values()].find((i) => i.type === 'application/x-dtbncx+xml');
  if (nav) {
    const doc = new DOMParser().parseFromString(text(nav.path) ?? '', 'text/html');
    for (const a of (doc.querySelector('nav[epub\\:type~="toc"]') ?? doc.querySelector('nav') ?? doc).querySelectorAll('a[href]')) {
      let level = -1;
      for (let el = a; el; el = el.parentElement) if (el.localName === 'ol') level++;
      push(a.textContent.trim(), a.getAttribute('href'), nav.path, Math.max(0, level));
    }
  } else if (ncx) {
    for (const pt of tags(xml(text(ncx.path) ?? '<x/>'), 'navPoint')) {
      let level = 0;
      for (let el = pt.parentElement; el?.localName === 'navPoint'; el = el.parentElement) level++;
      push(tags(pt, 'text')[0]?.textContent.trim(), tags(pt, 'content')[0]?.getAttribute('src') ?? '', ncx.path, level);
    }
  }

  const frame = await createHtmlFrame({
    ...o,
    width: 760,
    html: body.join('\n'),
    css: `${ARTICLE} h2{border:0} ${[...css.values()].join('\n')} body{padding:48px 56px!important;margin:0!important;}@media(max-width:600px){body{padding:24px 18px!important}}body{columns:auto!important;background:#fff!important}.chapter{padding-bottom:48px!important;margin-bottom:48px!important;border-bottom:1px dashed #d8dde8}.chapter:last-child{border:0}`,
  });
  return {
    ...frame.api,
    outline: async () => (toc.length ? toc.map((t) => ({ title: t.title, level: t.level, go: () => frame.goTo(t.id) || frame.goTo(t.chapter) })) : frame.api.outline()),
    destroy() {
      frame.api.destroy();
      cleanup();
    },
  };
}

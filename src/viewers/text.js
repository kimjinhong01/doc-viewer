import { decodeText } from '../detect.js';

const MAX_CHARS = 3_000_000;
const MAX_COLORED = 300_000; // 이보다 길면 색을 입히지 않는다 (느려진다)
const BASE_FONT = 14;
// 확장자 → 색을 입힐 언어
const LANGUAGES = {
  json: 'json', ipynb: 'json', xml: 'xml', html: 'xml', htm: 'xml', svg: 'xml', yaml: 'yaml', yml: 'yaml', ini: 'ini', toml: 'ini', cfg: 'ini', conf: 'ini',
  sql: 'sql', css: 'css', scss: 'scss', less: 'less', js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript',
  py: 'python', java: 'java', kt: 'kotlin', c: 'c', h: 'c', cpp: 'cpp', hpp: 'cpp', cs: 'csharp', go: 'go', rs: 'rust', rb: 'ruby', php: 'php',
  sh: 'bash', swift: 'swift', lua: 'lua', r: 'r', diff: 'diff', patch: 'diff', pl: 'perl', vb: 'vbnet', m: 'objectivec', graphql: 'graphql',
};
const PLAIN_CODE = new Set(['bat', 'cmd', 'ps1', 'log', 'csv_txt', 'dart', 'scala', 'gradle', 'properties', 'env', 'tex', 'vcf', 'ics']);

export default async function openText({ container, bytes, ext }) {
  let text = decodeText(bytes);

  if (ext === 'json' && text.length < 5_000_000) {
    try {
      text = JSON.stringify(JSON.parse(text), null, 2);
    } catch {}
  }

  // 웹 화면을 .doc 로 저장한 파일: 태그 대신 글만 보여준다.
  if (/^(docx?|dot|rtf)$/.test(ext) && /<(html|body|table|p|div)\b/i.test(text.slice(0, 20000))) text = htmlToText(text) || text;

  let truncated = false;
  if (text.length > MAX_CHARS) {
    text = text.slice(0, MAX_CHARS);
    truncated = true;
  }

  const language = LANGUAGES[ext];
  const isCode = !!language || PLAIN_CODE.has(ext);
  const card = document.createElement('article');
  card.className = 'text-card' + (isCode ? ' code' : '');
  const pre = document.createElement('pre');
  if (language && text.length <= MAX_COLORED) {
    try {
      const { default: hljs } = await import('highlight.js/lib/common');
      pre.innerHTML = hljs.highlight(text, { language, ignoreIllegals: true }).value; // 라이브러리가 < & 등을 바꿔 준다
    } catch (err) {
      console.warn('highlight', err);
      pre.textContent = text;
    }
  } else pre.textContent = text;
  if (isCode && text.length <= MAX_CHARS) {
    // 줄 번호. 줄이 접히지 않게 하고 왼쪽에 따로 세운다.
    const lines = text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
    const gutter = document.createElement('div');
    gutter.className = 'line-numbers';
    gutter.setAttribute('aria-hidden', 'true');
    gutter.dataset.lines = Array.from({ length: Math.max(1, lines) }, (_, i) => i + 1).join('\n');
    card.append(gutter);
  }
  card.append(pre);
  if (!text.trim()) {
    const note = document.createElement('p');
    note.className = 'text-note';
    note.textContent = '내용이 비어 있는 파일이에요.';
    card.append(note);
  }
  if (truncated) {
    const note = document.createElement('p');
    note.className = 'text-note';
    note.textContent = '파일이 너무 커서 앞부분(약 300만 자)만 표시했어요.';
    card.append(note);
  }
  container.append(card);

  return {
    pageCount: 0,
    fit: 'none',
    contentSize: () => ({ width: 900, height: 0 }),
    setZoom(z) {
      card.style.fontSize = `${BASE_FONT * z}px`;
      card.style.maxWidth = isCode ? 'none' : `${Math.round(900 * Math.max(1, z))}px`;
    },
    goToPage() {},
    textRoot: () => pre,
    destroy() {},
  };
}

function htmlToText(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const el of doc.querySelectorAll('script, style, title, xml')) el.remove();
  for (const el of doc.querySelectorAll('td, th')) el.append('\t');
  for (const el of doc.querySelectorAll('br, p, div, tr, li, h1, h2, h3, h4, h5, h6')) el.after('\u0001');
  return doc.body.textContent
    .replace(/[ \r\n ]+/g, ' ')
    .replace(/ *\u0001 */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

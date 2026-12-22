import { decodeText } from '../detect.js';

const MAX_CHARS = 3_000_000;
const MAX_COLORED = 300_000; // 이보다 길면 색을 입히지 않는다 (느려진다)
const BASE_FONT = 14;
const CHUNK_CHARS = 8000; // 긴 글은 이만큼씩 나눠서 화면 근처만 그린다 (한 덩어리로 두면 브라우저가 몇십 초씩 멈춘다)
// 확장자 → 색을 입힐 언어
const LANGUAGES = {
  json: 'json', ipynb: 'json', xml: 'xml', html: 'xml', htm: 'xml', svg: 'xml', yaml: 'yaml', yml: 'yaml', ini: 'ini', toml: 'ini', cfg: 'ini', conf: 'ini',
  sql: 'sql', css: 'css', scss: 'scss', less: 'less', js: 'javascript', mjs: 'javascript', cjs: 'javascript', jsx: 'javascript', ts: 'typescript', tsx: 'typescript',
  py: 'python', java: 'java', kt: 'kotlin', c: 'c', h: 'c', cpp: 'cpp', hpp: 'cpp', cs: 'csharp', go: 'go', rs: 'rust', rb: 'ruby', php: 'php',
  sh: 'bash', swift: 'swift', lua: 'lua', r: 'r', diff: 'diff', patch: 'diff', pl: 'perl', vb: 'vbnet', m: 'objectivec', graphql: 'graphql',
};
const PLAIN_CODE = new Set(['bat', 'cmd', 'ps1', 'log', 'csv_txt', 'dart', 'scala', 'gradle', 'properties', 'env', 'tex', 'vcf', 'ics']);

export default async function openText({ container, bytes, ext }) {
  let text = decodeText(bytes).replace(/\r\n?/g, '\n'); // 옛 맥에서 만든 글은 줄 끝이 \r 뿐이다

  if (ext === 'json' && text.length < 5_000_000) {
    try {
      text = prettyJson(text);
    } catch {}
  }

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
  let cuts = new Set();
  if (language && text.length <= MAX_COLORED) {
    try {
      const { default: hljs } = await import('highlight.js/lib/common');
      pre.innerHTML = hljs.highlight(text, { language, ignoreIllegals: true }).value; // 라이브러리가 < & 등을 바꿔 준다
    } catch (err) {
      console.warn('highlight', err);
      cuts = fillPlain(pre, text);
    }
  } else cuts = fillPlain(pre, text);
  if (isCode && text.length <= MAX_CHARS) {
    // 줄 번호. 줄이 접히지 않게 하고 왼쪽에 따로 세운다.
    const lines = text.split('\n').length - (text.endsWith('\n') ? 1 : 0);
    const gutter = document.createElement('div');
    gutter.className = 'line-numbers';
    gutter.setAttribute('aria-hidden', 'true');
    const numbers = [1];
    const marks = [...cuts];
    let at = 0;
    for (let n = 1; n <= lines; n++) {
      if (n > 1) numbers.push(n);
      at = text.indexOf('\n', at) + 1 || Infinity;
      while (marks.length && marks[0] < at) numbers.push('') && marks.shift(); // 이어지는 줄은 번호를 비운다
    }
    gutter.dataset.lines = numbers.join('\n');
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
    notice: truncated ? '파일이 너무 커서 앞부분만 보여 드려요.' : undefined,
    destroy() {},
  };
}

// 줄 끝에서(줄이 너무 길면 빈칸에서) 나눈다. 몇백만 자짜리 한 줄을 그대로 두면 브라우저가 죽는다.
// 줄 중간에서 나눈 자리를 돌려준다 (줄 번호를 비워 두려고).
function fillPlain(pre, text) {
  const cuts = new Set();
  if (text.length <= CHUNK_CHARS * 4) {
    pre.textContent = text;
    return cuts;
  }
  for (let at = 0; at < text.length; ) {
    let end = Math.min(text.length, at + CHUNK_CHARS);
    if (end < text.length) {
      const line = text.lastIndexOf('\n', end - 1);
      const space = text.lastIndexOf(' ', end - 1);
      if (line >= at) end = line + 1;
      else if (space > at + CHUNK_CHARS / 2) end = space + 1;
      else if (/[\udc00-\udfff]/.test(text[end])) end++; // 두 칸짜리 글자(이모지)를 쪼개지 않게
    }
    const part = document.createElement('div');
    part.className = 'chunk';
    part.textContent = text.slice(at, end);
    pre.append(part);
    if (end < text.length && text[end - 1] !== '\n') cuts.add(end);
    at = end;
  }
  // 나눈 자리에 줄바꿈이 끼지 않게 글자 그대로 복사한다
  pre.addEventListener('copy', (e) => {
    const range = getSelection().rangeCount && getSelection().getRangeAt(0);
    if (!range || range.collapsed || !pre.contains(range.commonAncestorContainer)) return;
    e.clipboardData.setData('text/plain', range.toString());
    e.preventDefault();
  });
  return cuts;
}

// 보기 좋게 줄만 나눈다. 값은 파일에 적힌 글자 그대로 둔다 (큰 수나 1.0 이 다른 값으로 바뀌지 않게)
function prettyJson(text) {
  JSON.parse(text); // 올바른 파일인지 확인만
  const tokens = text.match(/"[^"\\]*(?:\\.[^"\\]*)*"|[{}[\],:]|[^\s{}[\],:"]+/g) ?? [];
  const out = [];
  let depth = 0;
  const line = () => out.push('\n', '  '.repeat(depth));
  tokens.forEach((t, i) => {
    if (t === '{' || t === '[') {
      out.push(t);
      if (/[}\]]/.test(tokens[i + 1]?.[0] ?? '')) return;
      depth++;
      line();
    } else if (t === '}' || t === ']') {
      if (!/^[{[]$/.test(tokens[i - 1])) {
        depth--;
        line();
      }
      out.push(t);
    } else if (t === ',') {
      out.push(t);
      line();
    } else out.push(t === ':' ? ': ' : t);
  });
  return out.join('');
}

import { decodeText } from '../detect.js';

const MAX_CHARS = 3_000_000;
const BASE_FONT = 14;
const CODE_EXT = new Set([
  'json', 'xml', 'yaml', 'yml', 'ini', 'cfg', 'conf', 'toml', 'sql', 'html', 'htm', 'css', 'js', 'mjs',
  'ts', 'jsx', 'tsx', 'py', 'java', 'kt', 'c', 'h', 'cpp', 'hpp', 'cs', 'go', 'rs', 'rb', 'php', 'sh',
  'bat', 'cmd', 'ps1', 'log',
]);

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

  const card = document.createElement('article');
  card.className = 'text-card' + (CODE_EXT.has(ext) ? ' code' : '');
  const pre = document.createElement('pre');
  pre.textContent = text || ' ';
  card.append(pre);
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
      card.style.maxWidth = `${Math.round(900 * Math.max(1, z))}px`;
    },
    goToPage() {},
    destroy() {},
  };
}

function htmlToText(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const el of doc.querySelectorAll('script, style, title, xml')) el.remove();
  for (const el of doc.querySelectorAll('td, th')) el.append('\t');
  for (const el of doc.querySelectorAll('br, p, div, tr, li, h1, h2, h3, h4, h5, h6')) el.after('\u0001');
  return doc.body.textContent
    .replace(/[ \r\n\u00a0]+/g, ' ')
    .replace(/ *\u0001 */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

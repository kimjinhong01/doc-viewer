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

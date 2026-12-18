import { BADGE, formatOf } from '../detect.js';

export function formatSize(n) {
  if (!Number.isFinite(n) || n < 0) return '';
  if (n < 1024) return `${n} B`;
  const units = ['KB', 'MB', 'GB'];
  let v = n / 1024;
  let i = 0;
  while (v >= 1000 && i < units.length - 1) {
    v /= 1024;
    i++;
  }
  return `${v >= 100 || Number.isInteger(v) ? Math.round(v) : v.toFixed(1)} ${units[i]}`;
}

export function formatWhen(time) {
  const d = new Date(time);
  const now = new Date();
  const day = (x) => new Date(x.getFullYear(), x.getMonth(), x.getDate());
  const days = Math.round((day(now) - day(d)) / 86400000);
  if (days <= 0) return d.toLocaleTimeString('ko-KR', { hour: 'numeric', minute: '2-digit' });
  if (days === 1) return '어제';
  if (days < 7) return `${days}일 전`;
  const sameYear = d.getFullYear() === now.getFullYear();
  return d.toLocaleDateString('ko-KR', sameYear ? { month: 'long', day: 'numeric' } : { year: 'numeric', month: 'long', day: 'numeric' });
}

// 파일 종류를 색과 글자로 알려 주는 작은 문서 모양
export function fileIcon(name, format = formatOf(name)) {
  const [label, tone] = BADGE[format] ?? ['?', 'txt'];
  const el = document.createElement('span');
  el.className = `ficon ${tone}`;
  el.textContent = label;
  el.setAttribute('aria-hidden', 'true');
  return el;
}

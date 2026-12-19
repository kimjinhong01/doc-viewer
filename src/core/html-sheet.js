// 속은 웹 표인 .xls (관공서·쇼핑몰·은행에서 내려받는 엑셀이 흔히 이렇다)를 진짜 엑셀 문서로 바꾼다.
// 보이지 않는 틀에 한 번 그려 보고, 계산된 색·테두리·정렬·너비를 그대로 옮긴다.
import { numberCell } from './text-table.js';

const MAX_CELLS = 60_000; // 이보다 크면 서식 없이 값만 옮기는 쪽이 낫다
const MAX_WIDTH = 420; // 한 칸의 최대 너비(px). 넘으면 줄을 바꾼다
const SPAN_LIMIT = 2000;

const clean = (s) => s.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g, '');

// 엑셀처럼: 줄바꿈 태그만 줄을 바꾸고 나머지 빈칸은 하나로 줄인다
function textOf(node) {
  let out = '';
  const walk = (n) => {
    if (n.nodeType === 3) out += n.data.replace(/[ \t\r\n\f]+/g, ' ');
    else if (n.nodeType === 1 && !/^(script|style|xml|title|template)$/i.test(n.localName)) {
      const block = /^(p|div|li|h[1-6]|tr|ul|ol|table|section|article|header|footer|center|pre)$/.test(n.localName);
      if (n.localName === 'br' || (block && out && !out.endsWith('\n'))) out += '\n';
      if (n.localName === 'td' && n.previousElementSibling) out += ' ';
      for (const c of n.childNodes) walk(c);
      if (block && out && !out.endsWith('\n')) out += '\n';
    }
  };
  for (const c of node.childNodes) walk(c);
  return clean(out.replace(/ *\n */g, '\n').replace(/\n+$/, '').replace(/^\n+/, '')).replace(/^ +| +$/g, '').replace(/\u00a0/g, ' ').slice(0, 32000);
}

function argb(color) {
  const m = /rgba?\(([\d.]+)[, ]+([\d.]+)[, ]+([\d.]+)(?:[,/ ]+([\d.]+))?\)/.exec(color);
  if (!m || Number(m[4] ?? 1) < 0.05) return null;
  return `FF${[m[1], m[2], m[3]].map((v) => Math.round(v).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
}

function line(cs, side) {
  const style = cs[`border${side}Style`];
  const width = parseFloat(cs[`border${side}Width`]);
  if (!width || style === 'none' || style === 'hidden') return undefined;
  const kind = style === 'double' ? 'double' : style === 'dotted' ? 'dotted' : style === 'dashed' ? (width > 1.5 ? 'mediumDashed' : 'dashed') : width > 2.5 ? 'thick' : width > 1.5 ? 'medium' : 'thin';
  const raw = /^(inset|outset|groove|ridge)$/.test(style) ? 'rgb(128, 128, 128)' : cs[`border${side}Color`];
  return { style: kind, color: { argb: argb(raw) ?? 'FF000000' } };
}

const firstText = (el) => {
  const walker = el.ownerDocument.createTreeWalker(el, 4);
  while (walker.nextNode()) if (walker.currentNode.data.trim()) return walker.currentNode.parentElement;
  return el;
};

function styleOf(td, view, numeric) {
  const cs = view.getComputedStyle(td);
  const inner = view.getComputedStyle(firstText(td));
  const style = {
    font: {
      name: inner.fontFamily.split(',')[0].replace(/["']/g, '').trim() || '맑은 고딕',
      size: Math.round(parseFloat(inner.fontSize) * 0.75 * 2) / 2 || 11,
      color: { argb: argb(inner.color) ?? 'FF000000' },
    },
  };
  if (Number(inner.fontWeight) >= 600) style.font.bold = true;
  if (inner.fontStyle === 'italic') style.font.italic = true;
  for (let el = firstText(td); el && el !== td.parentElement; el = el.parentElement) {
    const deco = view.getComputedStyle(el).textDecorationLine;
    if (/underline/.test(deco)) style.font.underline = true;
    if (/line-through/.test(deco)) style.font.strike = true;
  }
  for (let el = td; el && el.localName !== 'body'; el = el.parentElement) {
    const color = argb(view.getComputedStyle(el).backgroundColor);
    if (color) {
      if (color !== 'FFFFFFFF') style.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
      break;
    }
    if (el.localName === 'table') break;
  }
  const side = /center/.test(cs.textAlign) ? 'center' : /right|end/.test(cs.textAlign) ? 'right' : /left/.test(cs.textAlign) ? 'left' : numeric ? 'right' : undefined;
  const up = { top: 'top', bottom: 'bottom', 'text-bottom': 'bottom' }[cs.verticalAlign] ?? 'middle';
  style.alignment = { vertical: up, ...(side && { horizontal: side }) };
  const border = {};
  for (const [key, name] of [['top', 'Top'], ['right', 'Right'], ['bottom', 'Bottom'], ['left', 'Left']]) {
    const b = line(cs, name);
    if (b) border[key] = b;
  }
  if (Object.keys(border).length) style.border = border;
  return style;
}

// 모양만 잡으려고 한 겹 더 감싼 표(한 칸짜리 표)는 벗기고 안쪽 표를 쓴다
const isWrapper = (table) => [...table.rows].every((tr) => tr.cells.length <= 1) && [...table.rows].some((tr) => tr.cells[0]?.querySelector('table'));

// 문서를 위에서 아래로 읽으며 표와 표 바깥 글을 순서대로 모은다
function pieces(body) {
  const out = [];
  let text = null;
  const flush = () => {
    if (text?.childNodes.length && textOf(text)) out.push({ text: text.el, value: textOf(text) });
    text = null;
  };
  const walk = (node) => {
    for (const n of [...node.childNodes]) {
      if (n.nodeType === 3) {
        if (!n.data.trim()) continue;
        text ??= Object.assign(body.ownerDocument.createElement('span'), { el: node });
        text.append(n.cloneNode());
      } else if (n.nodeType !== 1 || /^(script|style|xml|title|noframes|template)$/i.test(n.localName)) continue;
      else if (n.localName === 'table') {
        flush();
        if (isWrapper(n)) for (const tr of n.rows) for (const td of tr.cells) walk(td), flush();
        else out.push({ table: n });
      } else if (n.querySelector('table')) {
        flush();
        walk(n);
        flush();
      } else if (/^(p|div|h[1-6]|li|center|pre|ul|ol|form|section)$/.test(n.localName)) {
        flush();
        if (textOf(n)) out.push({ text: n, value: textOf(n) });
      } else if (n.localName === 'br') flush();
      else {
        text ??= Object.assign(body.ownerDocument.createElement('span'), { el: n });
        text.append(n.cloneNode(true));
      }
    }
  };
  walk(body);
  flush();
  return out;
}

async function render(html) {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const el of doc.querySelectorAll('script, iframe, frame, frameset, object, embed, base, link, meta[http-equiv], img, video, audio')) {
    if (el.localName !== 'frameset') el.remove();
  }
  const textClasses = new Set(); // 글자로 다루라고 표시한 칸 (전화번호, 사번 등)
  for (const s of doc.querySelectorAll('style')) for (const m of s.textContent.matchAll(/\.([\w-]+)\s*\{[^}]*mso-number-format\s*:\s*["']?\\?@/gi)) textClasses.add(m[1]);
  for (const el of doc.querySelectorAll('*')) {
    for (const a of [...el.attributes]) if (/^on/i.test(a.name)) el.removeAttribute(a.name);
  }
  const base = doc.createElement('style');
  base.textContent = 'body{width:6000px;font:11pt "맑은 고딕","Malgun Gothic",sans-serif}table{font:inherit;width:auto!important}';
  doc.head.prepend(base);
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin');
  frame.setAttribute('aria-hidden', 'true');
  frame.style.cssText = 'position:fixed;left:-20000px;top:0;width:6000px;height:800px;visibility:hidden;border:0';
  const loaded = new Promise((r) => frame.addEventListener('load', r, { once: true }));
  frame.srcdoc = `<!doctype html>${doc.documentElement.outerHTML}`;
  document.body.append(frame);
  await Promise.race([loaded, new Promise((r) => setTimeout(r, 8000))]);
  return { frame, textClasses };
}

export function countCells(html) {
  return html.split(/<t[dh]\b/i).length - 1;
}

/** @param {[string, string][]} sheets 시트 이름과 HTML. 표가 없거나 너무 크면 null 을 돌려준다. */
export async function htmlToXlsx(sheets) {
  if (sheets.reduce((n, [, html]) => n + countCells(html), 0) > MAX_CELLS) return null;
  const { default: ExcelJS } = await import('exceljs');
  const book = new ExcelJS.Workbook();
  let filled = 0;
  for (const [title, html] of sheets) {
    let name = title.replace(/[\\/?*[\]:]/g, ' ').trim().slice(0, 28) || 'Sheet1';
    while (book.getWorksheet(name)) name += '_';
    const sheet = book.addWorksheet(name);
    const { frame, textClasses } = await render(html);
    try {
      const doc = frame.contentDocument;
      if (!doc?.body) return null;
      filled += fill(sheet, doc, frame.contentWindow, textClasses);
    } finally {
      frame.remove();
    }
  }
  return filled ? new Uint8Array(await book.xlsx.writeBuffer()) : null;
}

function fill(sheet, doc, view, textClasses) {
  let row = 1;
  let filled = 0;
  const widths = [];
  const put = (r, c, value, style) => {
    const cell = sheet.getCell(r, c);
    if (value !== '') {
      cell.value = value;
      filled++;
    }
    Object.assign(cell, style);
    return cell;
  };
  for (const piece of pieces(doc.body)) {
    if (!piece.table) {
      const style = styleOf(piece.text, view, false);
      put(row, 1, piece.value, { font: style.font, alignment: { vertical: 'middle' } });
      sheet.getRow(row).height = Math.max(15, style.font.size * 1.5 * piece.value.split('\n').length);
      row++;
      continue;
    }
    const taken = new Set(); // 위쪽 칸이 아래로 이어져 이미 차지한 자리
    for (const tr of piece.table.rows) {
      let c = 1;
      let height = 0;
      for (const td of tr.cells) {
        while (taken.has(`${row},${c}`)) c++;
        const cols = Math.max(1, Math.min(SPAN_LIMIT, td.colSpan || 1));
        const left = piece.table.rows.length - tr.rowIndex;
        const rows = Math.max(1, Math.min(td.rowSpan === 0 ? left : td.rowSpan, left));
        const text = textOf(td);
        const asText = /mso-number-format\s*:\s*["']?\\?@/i.test(td.getAttribute('style') ?? '') || [...td.classList].some((k) => textClasses.has(k)) || td.hasAttribute('x:str');
        const number = asText ? null : numberCell(text);
        const style = styleOf(td, view, td.hasAttribute('x:num') || !!number);
        const box = td.getBoundingClientRect();
        const wide = Math.min(MAX_WIDTH, box.width);
        const folded = box.width > MAX_WIDTH;
        const inside = doc.createRange();
        inside.selectNodeContents(td);
        const lines = inside.getBoundingClientRect().height / ((style.font.size / 0.75) * 1.4);
        if (folded || lines > 1.5 || text.includes('\n')) style.alignment.wrapText = true;
        if (number) style.numFmt = number.z;
        if (cols === 1) widths[c] = Math.max(widths[c] ?? 0, wide);
        if (rows === 1) height = Math.max(height, box.height * (folded && cols === 1 ? Math.ceil(box.width / MAX_WIDTH) : 1));
        for (let y = 0; y < rows; y++) {
          for (let x = 0; x < cols; x++) {
            if (y || x) {
              taken.add(`${row + y},${c + x}`);
              if (x < 200) put(row + y, c + x, '', { border: style.border, fill: style.fill });
            }
          }
        }
        put(row, c, number ? number.v : text, style);
        // 엑셀이 저장한 웹 문서는 빈 칸 여러 개를 합친 것처럼 적고 '합친 것이 아님' 표시를 해 둔다
        if ((rows > 1 || cols > 1) && !/mso-ignore\s*:[^;]*(?:col|row)span/i.test(td.getAttribute('style') ?? '')) {
          try {
            sheet.mergeCells(row, c, row + rows - 1, c + cols - 1);
          } catch {
            // 서로 겹치게 적힌 병합: 앞의 것만 따른다
          }
          Object.assign(sheet.getCell(row, c), style);
        }
        c += cols;
      }
      sheet.getRow(row).height = Math.min(409, Math.max(12, (height || 20) * 0.75));
      row++;
    }
  }
  widths.forEach((px, c) => {
    if (px) sheet.getColumn(c).width = Math.max(2, (px + 3) / 7);
  });
  return filled;
}

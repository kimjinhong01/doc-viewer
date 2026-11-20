// 엑셀 계열 뷰어
// - .xlsx/.xlsm/.xltx: ExcelJS (글꼴, 채우기, 테두리, 맞춤, 병합, 그림까지 반영)
// - .xls/.xlsb/.ods/.csv/.tsv: SheetJS (값과 서식 문자열 위주)
import * as XLSX from 'xlsx';
import { decodeText } from '../detect.js';
import { createZoomBox } from '../core/paged.js';
import { fontKind } from '../core/fonts.js';

const ROW_LIMIT = 3000;
const COL_LIMIT = 256;
const HDR_W = 44; // 행 번호 열 폭
const HDR_H = 22; // 열 문자 행 높이
const DEFAULT_COL_CH = 8.43;
const DEFAULT_ROW_PT = 15;
const GRID = '#e1e3e8';

/* ───────────────────────── 색상 ───────────────────────── */

const INDEXED = [
  '000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF',
  '000000', 'FFFFFF', 'FF0000', '00FF00', '0000FF', 'FFFF00', 'FF00FF', '00FFFF',
  '800000', '008000', '000080', '808000', '800080', '008080', 'C0C0C0', '808080',
  '9999FF', '993366', 'FFFFCC', 'CCFFFF', '660066', 'FF8080', '0066CC', 'CCCCFF',
  '000080', 'FF00FF', 'FFFF00', '00FFFF', '800080', '800000', '008080', '0000FF',
  '00CCFF', 'CCFFFF', 'CCFFCC', 'FFFF99', '99CCFF', 'FF99CC', 'CC99FF', 'FFCC99',
  '3366FF', '33CCCC', '99CC00', 'FFCC00', 'FF9900', 'FF6600', '666699', '969696',
  '003366', '339966', '003300', '333300', '993300', '993366', '333399', '333333',
];

const DEFAULT_THEME = [
  'FFFFFF', '000000', 'E7E6E6', '44546A', '4472C4', 'ED7D31',
  'A5A5A5', 'FFC000', '5B9BD5', '70AD47', '0563C1', '954F72',
];

function parseTheme(xml) {
  if (typeof xml !== 'string') return DEFAULT_THEME;
  const pick = (tag) => {
    const m = new RegExp(`<a:${tag}>[\\s\\S]*?(?:val|lastClr)="([0-9A-Fa-f]{6})"`).exec(xml);
    return m ? m[1].toUpperCase() : null;
  };
  // 엑셀 테마 번호는 lt1, dk1, lt2, dk2 순서로 앞의 두 쌍이 뒤바뀌어 있다.
  const order = ['lt1', 'dk1', 'lt2', 'dk2', 'accent1', 'accent2', 'accent3', 'accent4', 'accent5', 'accent6', 'hlink', 'folHlink'];
  return order.map((t, i) => pick(t) || DEFAULT_THEME[i]);
}

function hexToRgb(hex) {
  const n = parseInt(hex, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function applyTint(hex, tint) {
  if (!tint) return hex;
  let [r, g, b] = hexToRgb(hex).map((v) => v / 255);
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  let h = 0;
  let s = 0;
  let l = (max + min) / 2;
  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = (g - b) / d + (g < b ? 6 : 0);
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h /= 6;
  }
  l = tint < 0 ? l * (1 + tint) : l * (1 - tint) + tint;
  const hue = (p, q, t) => {
    if (t < 0) t += 1;
    if (t > 1) t -= 1;
    if (t < 1 / 6) return p + (q - p) * 6 * t;
    if (t < 1 / 2) return q;
    if (t < 2 / 3) return p + (q - p) * (2 / 3 - t) * 6;
    return p;
  };
  if (s === 0) r = g = b = l;
  else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    r = hue(p, q, h + 1 / 3);
    g = hue(p, q, h);
    b = hue(p, q, h - 1 / 3);
  }
  return [r, g, b].map((v) => Math.round(v * 255).toString(16).padStart(2, '0')).join('').toUpperCase();
}

function makeColorResolver(theme) {
  return (c, fallback = null) => {
    if (!c) return fallback;
    let hex = null;
    if (typeof c.argb === 'string' && c.argb.length >= 6) hex = c.argb.slice(-6);
    else if (typeof c.rgb === 'string' && c.rgb.length >= 6) hex = c.rgb.slice(-6);
    else if (typeof c.theme === 'number') hex = theme[c.theme] || null;
    else if (typeof c.indexed === 'number') {
      if (c.indexed === 64) hex = '000000';
      else if (c.indexed === 65) hex = 'FFFFFF';
      else hex = INDEXED[c.indexed] || null;
    }
    if (!hex) return fallback;
    if (c.tint) hex = applyTint(hex, c.tint);
    return '#' + hex;
  };
}

/* ───────────────────────── 값 서식 ───────────────────────── */

const dateToSerial = (d) => d.getTime() / 86400000 + 25569;

function fmtNumber(n, fmt) {
  try {
    return XLSX.SSF.format(fmt || 'General', n);
  } catch {
    return String(n);
  }
}

const BORDER_CSS = {
  thin: '1px solid', hair: '1px solid', medium: '2px solid', thick: '3px solid',
  dashed: '1px dashed', mediumDashed: '2px dashed', dotted: '1px dotted', double: '3px double',
  dashDot: '1px dashed', mediumDashDot: '2px dashed', dashDotDot: '1px dotted',
  mediumDashDotDot: '2px dotted', slantDashDot: '2px dashed',
};

const esc = (s) =>
  String(s).replace(/[&<>"]/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[ch]);

function fontCss(font, color) {
  if (!font) return '';
  let css = '';
  if (font.name) {
    const name = String(font.name).replace(/["\\<>]/g, '');
    css += `font-family:"${name}",${fontKind(name) === 'serif' ? 'var(--xl-serif)' : 'var(--xl-font)'};`;
  }
  if (font.size) css += `font-size:${(font.size * 4) / 3}px;`;
  if (font.bold) css += 'font-weight:700;';
  if (font.italic) css += 'font-style:italic;';
  const deco = [font.underline ? 'underline' : '', font.strike ? 'line-through' : ''].filter(Boolean).join(' ');
  if (deco) css += `text-decoration:${deco};`;
  const c = color(font.color);
  if (c) css += `color:${c};`;
  if (font.vertAlign === 'superscript') css += 'vertical-align:super;font-size:smaller;';
  if (font.vertAlign === 'subscript') css += 'vertical-align:sub;font-size:smaller;';
  return css;
}

/* ───────────────────────── ExcelJS → 공통 모델 ───────────────────────── */

function fromExcelJS(wb) {
  const color = makeColorResolver(parseTheme(wb._themes?.theme1));
  const media = wb.model?.media || [];

  return wb.worksheets.map((ws) => ({
    name: ws.name,
    hidden: !!ws.state && ws.state !== 'visible',
    build(rowLimit) {
      const props = ws.properties || {};
      const defColPx = Math.round((props.defaultColWidth || DEFAULT_COL_CH) * 7 + 5);
      const defRowPx = Math.round(((props.defaultRowHeight || DEFAULT_ROW_PT) * 4) / 3);

      // 실제로 내용(값/채우기/테두리)이 있는 범위
      let rMax = 0;
      let cMax = 0;
      ws.eachRow({ includeEmpty: false }, (row, r) => {
        row.eachCell({ includeEmpty: true }, (cell, c) => {
          const v = cell.value;
          const st = cell.style || {};
          const filled = st.fill && st.fill.type === 'pattern' && st.fill.pattern && st.fill.pattern !== 'none';
          const bordered = st.border && Object.keys(st.border).length > 0;
          if ((v !== null && v !== undefined && v !== '') || filled || bordered) {
            if (r > rMax) rMax = r;
            if (c > cMax) cMax = c;
          }
        });
      });

      const merges = [];
      for (const m of Object.values(ws._merges || {})) {
        const mm = m.model || m;
        if (mm && mm.top) {
          merges.push({ top: mm.top, left: mm.left, bottom: mm.bottom, right: mm.right });
          rMax = Math.max(rMax, mm.bottom);
          cMax = Math.max(cMax, mm.right);
        }
      }

      const images = [];
      try {
        for (const im of ws.getImages()) {
          const m = media[im.imageId] || wb.getImage?.(im.imageId);
          if (!m?.buffer) continue;
          const tl = im.range?.tl;
          if (!tl) continue;
          const type = m.extension === 'jpg' ? 'jpeg' : m.extension || 'png';
          images.push({
            url: URL.createObjectURL(new Blob([m.buffer], { type: `image/${type}` })),
            tl: { col: tl.nativeCol ?? Math.floor(tl.col), row: tl.nativeRow ?? Math.floor(tl.row), colOff: tl.nativeColOff || 0, rowOff: tl.nativeRowOff || 0 },
            br: im.range.br
              ? { col: im.range.br.nativeCol ?? Math.floor(im.range.br.col), row: im.range.br.nativeRow ?? Math.floor(im.range.br.row), colOff: im.range.br.nativeColOff || 0, rowOff: im.range.br.nativeRowOff || 0 }
              : null,
            ext: im.range.ext || null,
          });
          // 그림이 끝나는 칸까지 격자를 늘린다 (크기로만 지정된 그림은 기본 칸 크기로 추정)
          const ext = im.range.ext;
          const endRow = im.range.br?.nativeRow ?? (tl.nativeRow ?? 0) + Math.ceil((ext?.height || 0) / defRowPx);
          const endCol = im.range.br?.nativeCol ?? (tl.nativeCol ?? 0) + Math.ceil((ext?.width || 0) / defColPx);
          rMax = Math.max(rMax, endRow + 1);
          cMax = Math.max(cMax, endCol + 1);
        }
      } catch (e) {
        console.warn('sheet images', e);
      }

      const view = ws.views?.[0] || {};
      const totalRows = rMax;
      rMax = Math.min(rMax, rowLimit);
      cMax = Math.min(cMax, COL_LIMIT);

      return {
        rMax,
        cMax,
        totalRows,
        gridlines: view.showGridLines !== false,
        merges,
        images,
        colPx(c) {
          const col = ws.getColumn(c);
          if (col.hidden) return 0;
          return col.width ? Math.round(col.width * 7 + 5) : defColPx;
        },
        rowPx(r) {
          const row = ws.findRow(r);
          if (row?.hidden) return 0;
          return row?.height ? Math.round((row.height * 4) / 3) : defRowPx;
        },
        cell(r, c) {
          const cell = ws.findCell(r, c);
          if (!cell) return null;
          return excelJsCell(cell, color);
        },
      };
    },
  }));
}

function excelJsCell(cell, color) {
  const st = cell.style || {};
  let v = cell.value;
  let link = null;
  let html = null;
  let kind = 's';

  if (v && typeof v === 'object' && !(v instanceof Date)) {
    if ('hyperlink' in v) {
      link = v.hyperlink;
      v = v.text;
    } else if ('formula' in v || 'sharedFormula' in v || 'result' in v) {
      v = v.result;
    }
    if (v && typeof v === 'object' && v.richText) {
      html = v.richText
        .map((run) => {
          const css = fontCss(run.font, color);
          const t = esc(run.text ?? '');
          return css ? `<span style="${css}">${t}</span>` : t;
        })
        .join('');
      v = v.richText.map((run) => run.text ?? '').join('');
    } else if (v && typeof v === 'object' && 'error' in v) {
      v = v.error;
      kind = 'e';
    } else if (v && typeof v === 'object' && !(v instanceof Date)) {
      v = v.text ?? '';
    }
  }

  let text = '';
  if (v === null || v === undefined) text = '';
  else if (v instanceof Date) {
    text = fmtNumber(dateToSerial(v), st.numFmt || 'yyyy-mm-dd');
    kind = 'n';
  } else if (typeof v === 'number') {
    text = fmtNumber(v, st.numFmt);
    kind = 'n';
  } else if (typeof v === 'boolean') {
    text = v ? 'TRUE' : 'FALSE';
    kind = 'b';
  } else text = String(v);

  // 스타일
  let css = fontCss(st.font, color);
  let bg = null;
  const fill = st.fill;
  if (fill?.type === 'pattern' && fill.pattern && fill.pattern !== 'none') {
    bg = color(fill.fgColor) || color(fill.bgColor);
  } else if (fill?.type === 'gradient' && fill.stops?.length) {
    bg = color(fill.stops[0].color);
  }
  if (bg) css += `background:${bg};`;

  const al = st.alignment || {};
  const h = al.horizontal;
  if (h === 'center' || h === 'centerContinuous') css += 'text-align:center;';
  else if (h === 'right') css += 'text-align:right;';
  else if (h === 'left') css += 'text-align:left;';
  else if (h === 'justify' || h === 'distributed') css += 'text-align:justify;';
  else if (kind === 'n') css += 'text-align:right;';
  else if (kind === 'b' || kind === 'e') css += 'text-align:center;';
  if (al.vertical === 'top') css += 'vertical-align:top;';
  else if (al.vertical === 'middle') css += 'vertical-align:middle;';
  if (al.indent) css += `padding-left:${3 + al.indent * 9}px;`;
  const wrap = !!al.wrapText;

  const border = {};
  for (const side of ['top', 'right', 'bottom', 'left']) {
    const b = st.border?.[side];
    if (b?.style && BORDER_CSS[b.style]) border[side] = `${BORDER_CSS[b.style]} ${color(b.color, '#000')}`;
  }

  return { text, html, kind, css, bg, wrap, link, border };
}

/* ───────────────────────── SheetJS → 공통 모델 ───────────────────────── */

function fromSheetJS(wb) {
  return wb.SheetNames.map((name, i) => ({
    name,
    hidden: !!wb.Workbook?.Sheets?.[i]?.Hidden,
    build(rowLimit) {
      const ws = wb.Sheets[name];
      const ref = ws?.['!ref'];
      const range = ref ? XLSX.utils.decode_range(ref) : { e: { r: -1, c: -1 } };
      const totalRows = range.e.r + 1;
      const cols = ws?.['!cols'] || [];
      const rows = ws?.['!rows'] || [];
      return {
        rMax: Math.min(totalRows, rowLimit),
        cMax: Math.min(range.e.c + 1, COL_LIMIT),
        totalRows,
        gridlines: true,
        images: [],
        merges: (ws?.['!merges'] || []).map((m) => ({ top: m.s.r + 1, left: m.s.c + 1, bottom: m.e.r + 1, right: m.e.c + 1 })),
        colPx(c) {
          const col = cols[c - 1];
          if (!col) return Math.round(DEFAULT_COL_CH * 7 + 5);
          if (col.hidden) return 0;
          if (col.wpx) return Math.round(col.wpx);
          const ch = col.wch ?? col.width;
          return Math.round((ch || DEFAULT_COL_CH) * 7 + 5);
        },
        rowPx(r) {
          const row = rows[r - 1];
          if (!row) return 20;
          if (row.hidden) return 0;
          if (row.hpx) return Math.round(row.hpx);
          if (row.hpt) return Math.round((row.hpt * 4) / 3);
          return 20;
        },
        cell(r, c) {
          const cell = ws[XLSX.utils.encode_cell({ r: r - 1, c: c - 1 })];
          if (!cell) return null;
          const kind = cell.t === 'n' || cell.t === 'd' ? 'n' : cell.t === 'b' ? 'b' : cell.t === 'e' ? 'e' : 's';
          const text = cell.w ?? (cell.v == null ? '' : String(cell.v));
          let css = '';
          let bg = null;
          if (cell.s?.patternType === 'solid' && cell.s.fgColor?.rgb) {
            bg = '#' + String(cell.s.fgColor.rgb).slice(-6);
            css += `background:${bg};`;
          }
          if (kind === 'n') css += 'text-align:right;';
          else if (kind === 'b' || kind === 'e') css += 'text-align:center;';
          return { text, html: null, kind, css, bg, wrap: false, link: cell.l?.Target || null, border: {} };
        },
      };
    },
  }));
}

/* ───────────────────────── HTML 생성 ───────────────────────── */

function colName(c) {
  let s = '';
  while (c > 0) {
    const m = (c - 1) % 26;
    s = String.fromCharCode(65 + m) + s;
    c = Math.floor((c - 1) / 26);
  }
  return s;
}

function renderSheetHtml(model, scopeId) {
  const { rMax, cMax } = model;
  const classes = new Map();
  const classOf = (css) => {
    if (!css) return '';
    let k = classes.get(css);
    if (!k) {
      k = `s${classes.size}`;
      classes.set(css, k);
    }
    return k;
  };

  // 병합 정보
  const mergeAt = new Map();
  const covered = new Set();
  for (const m of model.merges) {
    if (m.top > rMax || m.left > cMax) continue;
    const bottom = Math.min(m.bottom, rMax);
    const right = Math.min(m.right, cMax);
    mergeAt.set(`${m.top},${m.left}`, { ...m, bottom, right });
    for (let r = m.top; r <= bottom; r++)
      for (let c = m.left; c <= right; c++) if (r !== m.top || c !== m.left) covered.add(`${r},${c}`);
  }

  // 셀 정보 + 테두리 정규화 (각 셀은 오른쪽/아래 테두리만 그린다)
  const cells = new Map();
  const right = new Map();
  const bottom = new Map();
  for (let r = 1; r <= rMax; r++) {
    for (let c = 1; c <= cMax; c++) {
      const info = model.cell(r, c);
      if (!info) continue;
      const key = `${r},${c}`;
      cells.set(key, info);
      const b = info.border;
      if (b.right) right.set(key, b.right);
      if (b.bottom) bottom.set(key, b.bottom);
      if (b.left && c > 1 && !right.has(`${r},${c - 1}`)) right.set(`${r},${c - 1}`, b.left);
      if (b.top && r > 1 && !bottom.has(`${r - 1},${c}`)) bottom.set(`${r - 1},${c}`, b.top);
    }
  }

  const colW = [];
  let totalW = HDR_W;
  for (let c = 1; c <= cMax; c++) {
    colW[c] = model.colPx(c);
    totalW += colW[c];
  }

  const grid = model.gridlines ? `1px solid ${GRID}` : '0 solid transparent';
  const out = [];
  out.push(`<table class="xl" style="width:${totalW}px"><colgroup><col style="width:${HDR_W}px">`);
  for (let c = 1; c <= cMax; c++) {
    out.push(colW[c] ? `<col style="width:${colW[c]}px">` : '<col style="width:0;visibility:collapse">');
  }
  out.push(`</colgroup><thead><tr style="height:${HDR_H}px"><th class="xl-corner"></th>`);
  for (let c = 1; c <= cMax; c++) out.push(`<th class="xl-ch">${colName(c)}</th>`);
  out.push('</tr></thead><tbody>');

  for (let r = 1; r <= rMax; r++) {
    const h = model.rowPx(r);
    out.push(h ? `<tr style="height:${h}px">` : '<tr style="visibility:collapse">');
    out.push(`<th class="xl-rh" data-r="${r}">${r}</th>`);
    for (let c = 1; c <= cMax; c++) {
      const key = `${r},${c}`;
      if (covered.has(key)) continue;
      const info = cells.get(key);
      const m = mergeAt.get(key);
      const r2 = m ? m.bottom : r;
      const c2 = m ? m.right : c;
      const span = m ? `${m.bottom > m.top ? ` rowspan="${m.bottom - m.top + 1}"` : ''}${m.right > m.left ? ` colspan="${m.right - m.left + 1}"` : ''}` : '';

      let css = info?.css || '';
      const rb = right.get(`${r},${c2}`) || right.get(`${r2},${c2}`);
      const bb = bottom.get(`${r2},${c}`) || bottom.get(`${r2},${c2}`);
      const gridColor = info?.bg ? `1px solid ${info.bg}` : grid;
      css += `border-right:${rb || gridColor};border-bottom:${bb || gridColor};`;
      if (c === 1 && info?.border.left) css += `border-left:${info.border.left};`;
      if (r === 1 && info?.border.top) css += `border-top:${info.border.top};`;

      let cls = classOf(css);
      let content = '';
      if (info && info.text !== '') {
        const wrap = info.wrap;
        if (wrap) cls += ' w';
        else {
          // 오른쪽 칸이 비어 있으면 엑셀처럼 글자가 넘쳐 보이게 한다.
          const next = cells.get(`${r},${c2 + 1}`);
          if (!m && (!next || next.text === '') && !covered.has(`${r},${c2 + 1}`)) cls += ' ov';
        }
        content = info.html || esc(wrap ? info.text : info.text.replace(/\r?\n/g, ' '));
        if (info.link && /^(https?:|mailto:)/i.test(info.link)) {
          content = `<a href="${esc(info.link)}" target="_blank" rel="noopener noreferrer">${content}</a>`;
        }
      }
      out.push(`<td${span}${cls ? ` class="${cls.trim()}"` : ''}>${content}</td>`);
    }
    out.push('</tr>');
  }
  out.push('</tbody></table>');

  const styles = [...classes].map(([css, k]) => `#${scopeId} .${k}{${css}}`).join('\n');
  return { html: out.join(''), styles };
}

/* ───────────────────────── 뷰어 ───────────────────────── */

// 엑셀 외 프로그램(파이썬 openpyxl, 구글 시트 등)이 만든 파일은 ExcelJS 가 못 읽는 경우가 있다.
//  1) 관계 파일의 절대 경로("/xl/...") → 상대 경로
//  2) 그림 XML 의 접두어 없는 기본 네임스페이스 → "xdr:" 접두어
//  3) (stripDrawings) 그래도 안 되면 그림을 빼고 서식만이라도 살린다.
const XDR_NS = 'http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing';

async function repairXlsx(buffer, { stripDrawings = false } = {}) {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(buffer);
  let changed = false;
  for (const path of Object.keys(zip.files)) {
    if (stripDrawings && /^xl\/worksheets\/[^/]+\.xml$/.test(path)) {
      const xml = await zip.file(path).async('string');
      const fixed = xml.replace(/<(?:\w+:)?drawing\b[^>]*\/>/g, '');
      if (fixed !== xml) {
        zip.file(path, fixed);
        changed = true;
      }
      continue;
    }
    if (/^xl\/drawings\/[^/]+\.xml$/.test(path)) {
      const xml = await zip.file(path).async('string');
      if (xml.includes(`xmlns="${XDR_NS}"`)) {
        const fixed = xml
          .replace(`xmlns="${XDR_NS}"`, `xmlns:xdr="${XDR_NS}"`)
          .replace(/<(\/?)([A-Za-z][\w.-]*)(?=[\s>/])/g, (m, slash, name) => `<${slash}xdr:${name}`);
        zip.file(path, fixed);
        changed = true;
      }
      continue;
    }
    if (!path.endsWith('.rels')) continue;
    const xml = await zip.file(path).async('string');
    // xl/worksheets/_rels/sheet1.xml.rels → 기준 폴더 xl/worksheets/
    const baseDir = path.replace(/_rels\/[^/]+$/, '').split('/').filter(Boolean);
    const fixed = xml.replace(/Target="\/([^"]+)"/g, (_, abs) => {
      changed = true;
      if (!baseDir.length) return `Target="${abs}"`;
      const target = abs.split('/');
      let k = 0;
      while (k < baseDir.length && k < target.length - 1 && baseDir[k] === target[k]) k++;
      const rel = [...Array(baseDir.length - k).fill('..'), ...target.slice(k)].join('/');
      return `Target="${rel}"`;
    });
    if (fixed !== xml) zip.file(path, fixed);
  }
  return changed ? zip.generateAsync({ type: 'arraybuffer' }) : null;
}

async function loadWithExcelJs(buffer) {
  const { default: ExcelJS } = await import('exceljs');
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(buffer);
  return wb;
}

async function loadWorkbook(bytes, ext) {
  const useExcelJs = ['xlsx', 'xlsm', 'xltx', 'xltm'].includes(ext) || (!ext && bytes[0] === 0x50);
  if (useExcelJs) {
    const buffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    let wb = null;
    const attempts = [
      async () => buffer,
      async () => repairXlsx(buffer),
      async () => repairXlsx(buffer, { stripDrawings: true }),
    ];
    for (const prepare of attempts) {
      try {
        const buf = await prepare();
        if (!buf) continue;
        wb = await loadWithExcelJs(buf);
        break;
      } catch (err) {
        console.warn('ExcelJS attempt failed', err);
      }
    }
    if (wb?.worksheets.length) return fromExcelJS(wb);
  }
  let wb;
  if (ext === 'csv' || ext === 'tsv') {
    const text = decodeText(bytes);
    wb = XLSX.read(text, { type: 'string', raw: true, FS: ext === 'tsv' ? '\t' : undefined });
  } else {
    wb = XLSX.read(bytes, { type: 'array', cellStyles: true, cellNF: true });
  }
  return fromSheetJS(wb);
}

let scopeSeq = 0;

export default async function openSheet({ container, scroller, bytes, ext, onLayoutChange }) {
  let sheets;
  try {
    sheets = await loadWorkbook(bytes, ext);
  } catch (err) {
    if (/password|encrypt/i.test(String(err?.message))) {
      throw Object.assign(new Error('암호가 걸린 엑셀 파일은 아직 열 수 없어요.'), { userFacing: true });
    }
    throw err;
  }
  if (!sheets.length) throw Object.assign(new Error('시트가 없는 파일이에요.'), { userFacing: true });

  const scopeId = `xl${++scopeSeq}`;
  container.id = scopeId;
  container.classList.add('sheet-doc');

  const box = createZoomBox(container);
  box.el.classList.add('sheet-box');
  const styleEl = document.createElement('style');
  container.prepend(styleEl);

  const note = document.createElement('div');
  note.className = 'sheet-note';
  note.hidden = true;
  container.append(note);

  const tabs = document.createElement('nav');
  tabs.className = 'sheet-tabs';
  container.append(tabs);

  const imageUrls = [];
  let currentZoom = 1;
  let active = -1;

  function show(i, rowLimit = ROW_LIMIT) {
    active = i;
    for (const b of tabs.children) b.classList.toggle('active', Number(b.dataset.i) === i);
    for (const u of imageUrls.splice(0)) URL.revokeObjectURL(u);
    const model = sheets[i].build(rowLimit);
    const { html, styles } = renderSheetHtml(model, scopeId);
    styleEl.textContent = styles;
    box.el.innerHTML = html;
    if (!model.rMax || !model.cMax) {
      box.el.innerHTML = '<div class="sheet-empty">빈 시트예요</div>';
    }
    placeImages(model);
    note.hidden = model.totalRows <= model.rMax;
    if (!note.hidden) {
      note.innerHTML = '';
      const span = document.createElement('span');
      span.textContent = `행이 많아 앞 ${model.rMax.toLocaleString()}행만 표시했어요 (전체 ${model.totalRows.toLocaleString()}행). `;
      const btn = document.createElement('button');
      btn.textContent = '전체 보기';
      btn.onclick = () => {
        btn.disabled = true;
        btn.textContent = '그리는 중…';
        setTimeout(() => show(i, Infinity), 30);
      };
      note.append(span, btn);
    }
    box.measure();
    box.setZoom(currentZoom);
    scroller.scrollTo(0, 0);
    onLayoutChange?.();
  }

  function placeImages(model) {
    if (!model.images.length) return;
    const table = box.el.querySelector('table');
    if (!table) return;
    box.el.style.position = 'relative';
    const prevZoom = box.el.style.zoom;
    box.el.style.zoom = '1';
    const origin = table.getBoundingClientRect();
    const colX = (c) => {
      // c: 0-based 열 번호
      const th = table.tHead.rows[0].cells[c + 1];
      if (th) return th.getBoundingClientRect().left - origin.left;
      return origin.width;
    };
    const rowY = (r) => {
      const tr = table.tBodies[0].rows[r];
      if (tr) return tr.getBoundingClientRect().top - origin.top;
      return origin.height;
    };
    for (const im of model.images) {
      const x = colX(im.tl.col) + im.tl.colOff / 9525;
      const y = rowY(im.tl.row) + im.tl.rowOff / 9525;
      let w;
      let h;
      if (im.br) {
        w = colX(im.br.col) + im.br.colOff / 9525 - x;
        h = rowY(im.br.row) + im.br.rowOff / 9525 - y;
      } else if (im.ext) {
        w = im.ext.width;
        h = im.ext.height;
      }
      if (!(w > 0 && h > 0)) continue;
      const img = document.createElement('img');
      img.className = 'xl-img';
      img.src = im.url;
      img.style.cssText = `left:${x}px;top:${y}px;width:${w}px;height:${h}px`;
      box.el.append(img);
      imageUrls.push(im.url);
    }
    box.el.style.zoom = prevZoom;
  }

  sheets.forEach((s, i) => {
    if (s.hidden) return;
    const b = document.createElement('button');
    b.textContent = s.name;
    b.dataset.i = String(i);
    b.onclick = () => i !== active && show(i);
    tabs.append(b);
  });
  tabs.hidden = tabs.children.length < 2;
  container.classList.toggle('with-tabs', !tabs.hidden);

  const first = sheets.findIndex((s) => !s.hidden);
  show(first < 0 ? 0 : first);

  return {
    pageCount: 0,
    fit: 'none',
    contentSize: () => box.size(),
    setZoom(z) {
      currentZoom = z;
      box.setZoom(z);
    },
    goToPage() {},
    destroy() {
      for (const u of imageUrls) URL.revokeObjectURL(u);
    },
  };
}

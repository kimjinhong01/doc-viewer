// 숫자·날짜가 열보다 길면 엑셀은 #### 로 보여 주고, 사람이 열을 넓혀서 본다.
// 여기서는 열을 넓힐 일이 없도록 미리 넓혀 둔다. (숫자를 잘라 보여 주면 다른 숫자로 읽힌다)
const PAD = 8; // 엔진이 양옆에 두는 빈틈
const WIDEST = 400;
const MOST_CELLS = 300_000;

const quote = (name) => `"${String(name).replace(/["\\]/g, '')}"`;

export function widenColumns(ws, styles, regional) {
  const format = globalThis.docFormatCell; // 엔진이 숫자를 글자로 바꾸는 함수 (vite.config.js 에서 꺼내 둔다)
  if (!format || !styles?.cellXfs || !ws?.rows) return;
  const ctx = document.createElement('canvas').getContext('2d');
  const px = (pt) => (pt * 96) / 72;
  ctx.font = `${px(ws.defaultFontSize ?? 11)}px ${quote(ws.defaultFontFamily ?? 'Malgun Gothic')}, "Malgun Gothic", sans-serif`;
  const digit = Math.max(1, Math.round(Math.max(...[...'0123456789'].map((d) => ctx.measureText(d).width))));

  const merged = new Set();
  for (const m of ws.mergeCells ?? []) if (m.right > m.left) for (let r = m.top; r <= Math.min(m.bottom, m.top + 5000); r++) merged.add(`${r}:${m.left}`);
  const formats = new Map(styles.numFmts?.map((f) => [f.numFmtId, f]));
  const fonts = new Map(); // 서식 번호 → 글꼴
  const need = new Map(); // 열 → 필요한 너비
  let left = MOST_CELLS;
  for (const row of ws.rows) {
    for (const cell of row.cells) {
      if (cell.value?.type !== 'number') continue;
      if (--left < 0) return;
      const xf = styles.cellXfs[cell.styleIndex ?? 0];
      if (!xf || xf.shrinkToFit || xf.textRotation || xf.alignH === 'fill') continue;
      const width = (ws.colWidths[cell.col] ?? ws.defaultColWidth ?? 8.43) * digit;
      if (width < 3 || merged.has(`${cell.row}:${cell.col}`)) continue; // 숨긴 열
      const shown = format(cell, styles, null, ws.date1904, formats, regional);
      if (shown.general || shown.fill || !shown.text || shown.text.length * digit * 1.8 < width - PAD) continue;
      let font = fonts.get(xf.fontId);
      if (!font) {
        const f = styles.fonts?.[xf.fontId] ?? {};
        font = `${f.italic ? 'italic ' : ''}${f.bold ? 'bold ' : ''}${px(f.size ?? 11)}px ${quote(f.name ?? 'Malgun Gothic')}, "Malgun Gothic", sans-serif`;
        fonts.set(xf.fontId, font);
      }
      ctx.font = font;
      const wanted = ctx.measureText(shown.text).width + PAD + (xf.indent ? xf.indent * 3 * digit : 0);
      if (wanted > width && wanted <= WIDEST) need.set(cell.col, Math.max(need.get(cell.col) ?? 0, wanted + 2));
    }
  }
  for (const [col, width] of need) ws.colWidths[col] = width / digit;
}

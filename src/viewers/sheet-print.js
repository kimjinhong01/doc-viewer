// 엑셀 시트를 A4 쪽으로 나눈다. 열은 되도록 한 쪽 너비에 모두 들어가게 줄인다.
const HEAD = { w: 50, h: 22 }; // 엔진이 왼쪽과 위에 그리는 행·열 이름 칸
const MARGIN = 38; // 10mm
const A4 = { w: 794, h: 1123 };
const SMALLEST = 0.5; // 이보다 작아지면 읽을 수 없으므로 옆 쪽으로 넘긴다
const MAX_PAGES = 500;

const columnNumber = (s) => [...s].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);

// 파일에 인쇄 영역이 정해져 있으면 그대로 쓴다
function printArea(ws) {
  const area = ws.definedNames?.find((d) => d.name === '_xlnm.Print_Area')?.formula;
  if (!area || area.includes(',')) return null;
  const cut = area.lastIndexOf('!');
  if (area.slice(0, cut).replace(/^'|'$/g, '').replace(/''/g, "'") !== ws.name) return null;
  const m = /^\$?([A-Z]+)\$?(\d+):\$?([A-Z]+)\$?(\d+)$/.exec(area.slice(cut + 1));
  return m && { left: columnNumber(m[1]), top: Number(m[2]), right: columnNumber(m[3]), bottom: Number(m[4]) };
}

function usedArea(ws, styles, rect) {
  let right = 0;
  let bottom = 0;
  const grow = (row, col) => {
    bottom = Math.max(bottom, row);
    right = Math.max(right, col);
  };
  const ctx = document.createElement('canvas').getContext('2d');
  ctx.font = `${ws.defaultFontSize ?? 11}pt "Malgun Gothic", sans-serif`;
  const spill = [];
  for (const row of ws.rows) {
    const filled = row.cells.filter((c) => c.value?.type !== 'empty');
    for (const c of row.cells) {
      const xf = styles?.cellXfs?.[c.styleIndex];
      if (c.value?.type !== 'empty' || xf?.borderId > 0) grow(c.row, c.col);
    }
    const last = filled.at(-1);
    const xf = styles?.cellXfs?.[last?.styleIndex];
    if (last?.value.type === 'text' && !xf?.wrapText && !xf?.alignment?.wrapText && !last.value.text.includes('\n')) spill.push(last);
  }
  // 칸보다 긴 글은 옆 빈칸으로 흘러나오므로 그만큼 넓힌다
  const reach = (from, width) => {
    let col = from;
    const start = rect(1, from).x;
    while (col < from + 60 && rect(1, col + 1).x - start < width) col++;
    return col;
  };
  for (const c of spill) right = Math.max(right, reach(c.col, ctx.measureText(c.value.text).width + 6));
  const down = (from, height) => {
    let row = from;
    const start = rect(from, 1).y;
    while (row < from + 400 && rect(row + 1, 1).y - start < height) row++;
    return row;
  };
  for (const a of [...(ws.images ?? []), ...(ws.charts ?? []), ...(ws.shapeGroups ?? []), ...(ws.slicers ?? [])]) {
    const col = a.fromCol + 1;
    const row = a.fromRow + 1;
    if (a.toCol > 0 || a.toRow > 0) grow(a.toRow + 1, a.toCol + 1);
    else grow(down(row, (a.anchorExtCy ?? a.nativeExtCy ?? 0) / 9525), reach(col, (a.anchorExtCx ?? a.nativeExtCx ?? 0) / 9525));
  }
  for (const m of ws.mergeCells ?? []) if (m.top <= bottom && m.left <= right) grow(Math.min(m.bottom, bottom + 200), Math.min(m.right, right + 50));
  return right && bottom ? { left: 1, top: 1, right, bottom } : null;
}

// [처음, 끝] 묶음으로 나눈다. 한 칸이 한 쪽보다 크면 그 칸만 한 쪽이 된다
function split(from, to, at, room) {
  const out = [];
  let start = from;
  for (let i = from; i <= to; i++) {
    if (i > start && at(i + 1) - at(start) > room) {
      out.push([start, i - 1]);
      start = i;
    }
  }
  out.push([start, to]);
  return out;
}

export async function paperFor(workbook, viewer) {
  const sheet = viewer.sheetIndex;
  const ws = await workbook.getWorksheet(sheet);
  const scale = viewer.getScale();
  const zero = viewer.getCellViewportRect({ row: 1, col: 1 });
  if (!zero) return null;
  const sign = ws.rightToLeft ? -1 : 1;
  const rect = (row, col) => {
    const r = viewer.getCellViewportRect({ row, col });
    return { x: (sign * (r.x - zero.x)) / scale, y: (r.y - zero.y) / scale };
  };
  const area = printArea(ws) ?? usedArea(ws, workbook.parsedWorkbook?.styles, rect);
  if (!area) return null;

  const xs = new Map();
  const ys = new Map();
  const x = (c) => xs.get(c) ?? xs.set(c, rect(1, c).x).get(c);
  const y = (r) => ys.get(r) ?? ys.set(r, rect(r, 1).y).get(r);

  const width = x(area.right + 1) - x(area.left);
  const wide = width > (A4.w - MARGIN * 2) / 0.8; // 조금 넘치면 줄이고, 많이 넘치면 가로로
  const page = wide ? { w: A4.h, h: A4.w } : A4;
  const room = { w: page.w - MARGIN * 2, h: page.h - MARGIN * 2 };
  const k = Math.max(SMALLEST, Math.min(1, room.w / width));
  const columns = split(area.left, area.right, x, room.w / k + 0.5);
  const rows = split(area.top, area.bottom, y, room.h / k);
  const pages = [];
  for (const c of columns) for (const r of rows) pages.push({ c, r });

  return {
    sheetName: workbook.sheetNames[sheet],
    pageCount: Math.min(MAX_PAGES, pages.length),
    note: pages.length > MAX_PAGES ? `모두 ${pages.length.toLocaleString()}쪽이라 앞의 ${MAX_PAGES}쪽까지만 인쇄할 수 있어요.` : '',
    pageSize: () => page,
    async draw(i, widthPx) {
      const { c, r } = pages[i];
      const w = Math.min(x(c[1] + 1) - x(c[0]), room.w / k);
      const h = Math.min(y(r[1] + 1) - y(r[0]), room.h / k);
      const dpr = widthPx / page.w;
      const work = document.createElement('canvas');
      const grid = ws.showGridlines;
      ws.showGridlines = false; // 엑셀도 눈금선은 인쇄하지 않는다
      try {
        await workbook.renderViewport(
          work,
          sheet,
          { row: r[0], col: c[0], rows: r[1] - r[0] + 1, cols: c[1] - c[0] + 1 },
          { width: Math.ceil(HEAD.w + w + 1), height: Math.ceil(HEAD.h + h + 1), dpr: dpr * Math.max(k, 0.75), freezeRows: 0, freezeCols: 0 },
        );
      } finally {
        ws.showGridlines = grid;
      }
      const s = work.width / Math.ceil(HEAD.w + w + 1); // 실제로 그려진 배율
      const out = document.createElement('canvas');
      out.width = Math.round(page.w * dpr);
      out.height = Math.round(page.h * dpr);
      const ctx = out.getContext('2d');
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, out.width, out.height);
      const from = ws.rightToLeft ? 0 : HEAD.w * s;
      ctx.drawImage(work, from, HEAD.h * s, (w + 1) * s, (h + 1) * s, MARGIN * dpr, MARGIN * dpr, (w + 1) * k * dpr, (h + 1) * k * dpr);
      work.width = work.height = 0;
      return out;
    },
  };
}

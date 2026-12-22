// 엑셀 엔진의 찾기는 글자를 한 번 칠 때마다 모든 칸의 표시 글자를 새로 만든다(수십만 칸이면 십여 초).
// 볼 때는 내용이 바뀌지 않으므로 칸의 글자를 한 번만 만들어 두고, 찾는 말이 든 칸만 엔진에 넘긴다.
const MOST_CELLS = 2_000_000; // 이만큼까지만 기억해 둔다

export function speedUpFind(viewer) {
  const engine = viewer.engine ?? viewer; // 여기부터는 공개 API 가 아니므로 없으면 엔진 그대로 쓴다
  const control = engine.finder?.controller;
  const collect = control?._collectSheetCells;
  const find = control?.find;
  if (typeof collect !== 'function' || typeof find !== 'function') return;
  const sheets = new Map();
  let room = MOST_CELLS;
  let query = '';
  control.find = function (q, options) {
    query = String(q).toLowerCase();
    return find.call(this, q, options);
  };
  control._collectSheetCells = async function (i) {
    let cells = sheets.get(i);
    if (!cells) {
      cells = await collect.call(this, i);
      if (cells.length <= room) {
        room -= cells.length;
        sheets.set(i, cells);
      }
    }
    const has = (s) => {
      const low = s.toLowerCase();
      return low.length !== s.length || low.includes(query); // 소문자로 바꾸면 길이가 달라지는 글자는 엔진이 판단한다
    };
    return cells.filter((c) => has(c.text) || c.alternates?.some(has));
  };
  markVisibleOnly(engine, control);
  markWholeMerge(engine);
}

// 합친 칸은 첫 칸만이 아니라 합친 넓이 전체를 표시한다
function markWholeMerge(engine) {
  const host = engine.finder.host;
  if (typeof host?.cellRect !== 'function') return;
  const cellRect = (row, col) => {
    const a = host.cellRect(row, col);
    const m = a && engine.currentWorksheet?.mergeCells?.find((x) => x.top === row && x.left === col);
    const b = m && host.cellRect(m.bottom, m.right);
    return b ? { ...a, w: Math.max(a.w, b.x + b.w - a.x), h: Math.max(a.h, b.y + b.h - a.y) } : a;
  };
  engine.finder.host = Object.create(host, { cellRect: { value: cellRect } });
}

// 엔진은 찾은 칸마다 표시 상자를 만든다. 만 곳이 넘으면 "다음"을 누를 때마다 멈추므로 화면에 보이는 줄만 표시한다.
function markVisibleOnly(engine, control) {
  const all = control.sheetHighlights;
  const rect = engine.finder.host?.cellRect;
  if (typeof all !== 'function' || typeof rect !== 'function' || !Array.isArray(control._matches)) return;
  let from = null;
  let bySheet = new Map();
  control.sheetHighlights = function (sheet) {
    const matches = this._matches;
    if (matches.length < 500) return all.call(this, sheet);
    if (from !== matches) {
      from = matches;
      bySheet = new Map();
      matches.forEach((m, i) => {
        if (!bySheet.has(m.sheet)) bySheet.set(m.sheet, []);
        bySheet.get(m.sheet).push({ row: m.row, col: m.col, i }); // 위에서 아래로 차례대로 들어 있다
      });
    }
    const list = bySheet.get(sheet) ?? [];
    const frozen = engine.currentWorksheet?.freezeRows ?? 0;
    const tall = engine.canvasArea?.clientHeight || 4000;
    const first = (from, test) => {
      let lo = from;
      let hi = list.length;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (test(list[mid])) hi = mid;
        else lo = mid + 1;
      }
      return lo;
    };
    const free = first(0, (m) => m.row > frozen);
    const box = (m) => rect(m.row, m.col) ?? { y: Infinity, h: 0 };
    const start = first(free, (m) => box(m).y + box(m).h >= 0);
    const end = first(start, (m) => box(m).y > tall);
    return [...list.slice(0, free), ...list.slice(start, end)].map((m) => ({ row: m.row, col: m.col, active: m.i === this._active }));
  };
}

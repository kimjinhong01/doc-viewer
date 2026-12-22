// 도면: DXF 는 직접 그리고, DWG 는 안에 저장된 미리보기 그림을 보여 준다(형식이 공개돼 있지 않음).
import { PagedView, pagedApi } from '../core/paged.js';
import { decodeText } from '../detect.js';

const fail = (msg) => Object.assign(new Error(msg), { userFacing: true });
const SVG = 'http://www.w3.org/2000/svg';
const MAX_POINTS = 3_000_000;
const SHEET = 1600; // 배율 1 일 때 도면 긴 변의 px

/* ───────────────────────── 읽기 ───────────────────────── */

function pairs(text) {
  const lines = text.split(/\r\n|\r|\n/);
  const out = [];
  for (let i = 0; i + 1 < lines.length; i += 2) {
    if (!lines[i].trim() && lines.slice(i).every((l) => !l.trim())) break; // 끝에 남은 빈 줄
    const code = parseInt(lines[i], 10);
    if (Number.isNaN(code)) throw new Error(`bad group code at line ${i + 1}`);
    out.push([code, lines[i + 1]]);
    if (code === 0 && lines[i + 1].trim() === 'EOF') break;
  }
  return out;
}

const num = (e, code, fallback = 0) => {
  const v = parseFloat(e.first.get(code));
  return Number.isFinite(v) ? v : fallback;
};
const str = (e, code) => (e.first.get(code) ?? '').trim();

function entity(type) {
  return { type, all: [], first: new Map(), children: [] };
}

function parse(text) {
  const list = pairs(text);
  const layers = new Map();
  const blocks = new Map();
  const entities = [];
  let section = '';
  let table = '';
  let block = null;
  let cur = null;
  let parent = null; // POLYLINE / INSERT 뒤에 딸려 오는 VERTEX, ATTRIB

  const finish = () => {
    if (!cur) return;
    const e = cur;
    cur = null;
    if (section === 'TABLES') {
      if (e.type === 'LAYER') layers.set(str(e, 2), { color: num(e, 62, 7), rgb: e.first.has(420) ? num(e, 420) : null, hidden: num(e, 62, 7) < 0 || !!(num(e, 70) & 1) });
      return;
    }
    if (e.type === 'BLOCK') {
      block = { x: num(e, 10), y: num(e, 20), entities: [] };
      blocks.set(str(e, 2), block);
      return;
    }
    if (e.type === 'ENDBLK') {
      block = null;
      return;
    }
    if (section !== 'ENTITIES' && section !== 'BLOCKS') return;
    if (e.type === 'SEQEND') {
      parent = null;
      return;
    }
    if (parent && (e.type === 'VERTEX' || e.type === 'ATTRIB')) {
      parent.children.push(e);
      return;
    }
    parent = e.type === 'POLYLINE' || (e.type === 'INSERT' && num(e, 66) === 1) ? e : null;
    (block ? block.entities : section === 'ENTITIES' ? entities : []).push(e);
  };

  for (let i = 0; i < list.length; i++) {
    const [code, value] = list[i];
    if (code === 0) {
      finish();
      const type = value.trim();
      if (type === 'SECTION') {
        section = list[i + 1]?.[1].trim() ?? '';
        i++;
      } else if (type === 'ENDSEC') section = '';
      else if (type === 'TABLE') {
        table = list[i + 1]?.[1].trim() ?? '';
        i++;
      } else if (type === 'ENDTAB') table = '';
      else if (type === 'EOF') break;
      else if (section === 'ENTITIES' || section === 'BLOCKS' || (section === 'TABLES' && table === 'LAYER')) cur = entity(type);
    } else if (code === 101 && cur) {
      cur.sealed = true; // 뒤에 끼워 넣은 개체(여러 단 글 등)의 값이 앞의 것을 덮지 않게
    } else if (cur && !cur.sealed) {
      cur.all.push([code, value]);
      if (!cur.first.has(code)) cur.first.set(code, value);
    }
  }
  finish();
  return { layers, blocks, entities };
}

/* ───────────────────────── 색 ───────────────────────── */

function aci(i) {
  const base = { 1: [255, 0, 0], 2: [255, 255, 0], 3: [0, 255, 0], 4: [0, 255, 255], 5: [0, 0, 255], 6: [255, 0, 255], 7: [255, 255, 255], 8: [128, 128, 128], 9: [192, 192, 192] };
  if (base[i]) return base[i];
  if (i >= 250) return Array(3).fill([51, 80, 105, 130, 190, 255][i - 250] ?? 255);
  const hue = (Math.floor(i / 10) - 1) * 15;
  const v = [1, 0.8, 0.6, 0.5, 0.3][Math.floor((i % 10) / 2)];
  const s = i % 2 ? 0.5 : 1;
  const f = (n) => {
    const k = (n + hue / 60) % 6;
    return Math.round(255 * v * (1 - s * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  return [f(5), f(3), f(1)];
}

/* ───────────────────────── 도형 → 선 모음 ───────────────────────── */

// 2차원 변환 [a b c d e f]: x' = ax + cy + e, y' = bx + dy + f
const IDENTITY = [1, 0, 0, 1, 0, 0];
const multiply = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];

// 도는 각도. 한 바퀴를 넘거나 거꾸로 적힌 값, 깨진 값도 0 보다 크고 한 바퀴를 넘지 않게 한다
function turnOf(from, to) {
  const full = Math.PI * 2;
  const span = to - from;
  if (!Number.isFinite(span) || Math.abs(span) > 1e6) return full;
  return span > 0 ? span : span + full * (Math.floor(-span / full) + 1);
}

function arcPoints(cx, cy, r, from, to) {
  const span = turnOf(from, to);
  const n = Math.max(6, Math.ceil((span / (Math.PI * 2)) * 128));
  return Array.from({ length: n + 1 }, (_, i) => [cx + r * Math.cos(from + (span * i) / n), cy + r * Math.sin(from + (span * i) / n)]);
}

// 굽은 정도(bulge)가 있는 이어진 선
function polyPoints(vertices, closed) {
  const out = [];
  const n = vertices.length;
  for (let i = 0; i < n; i++) {
    const a = vertices[i];
    out.push([a.x, a.y]);
    const b = vertices[(i + 1) % n];
    if (!a.bulge || (i === n - 1 && !closed)) continue;
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const chord = Math.hypot(dx, dy);
    if (!chord) continue;
    const angle = 4 * Math.atan(a.bulge);
    const r = chord / (2 * Math.sin(angle / 2));
    const h = r * Math.cos(angle / 2);
    const cx = (a.x + b.x) / 2 - (dy / chord) * h;
    const cy = (a.y + b.y) / 2 + (dx / chord) * h;
    const start = Math.atan2(a.y - cy, a.x - cx);
    const steps = Math.max(2, Math.ceil((Math.abs(angle) / (Math.PI * 2)) * 96));
    for (let k = 1; k < steps; k++) out.push([cx + Math.abs(r) * Math.cos(start + (angle * k) / steps), cy + Math.abs(r) * Math.sin(start + (angle * k) / steps)]);
  }
  if (closed && out.length) out.push(out[0]);
  return out;
}

function splinePoints(e) {
  const degree = num(e, 71, 3);
  const knots = e.all.filter(([c]) => c === 40).map(([, v]) => parseFloat(v));
  const weights = e.all.filter(([c]) => c === 41).map(([, v]) => parseFloat(v));
  const take = (cx, cy) => {
    const xs = e.all.filter(([c]) => c === cx).map(([, v]) => parseFloat(v));
    const ys = e.all.filter(([c]) => c === cy).map(([, v]) => parseFloat(v));
    return xs.map((x, i) => [x, ys[i]]);
  };
  const ctrl = take(10, 20);
  if (ctrl.length <= degree || knots.length < ctrl.length + degree + 1) return smooth(take(11, 21).length > 1 ? take(11, 21) : ctrl);
  const lo = knots[degree];
  const hi = knots[ctrl.length];
  const steps = Math.min(2000, Math.max(24, ctrl.length * 10));
  const out = [];
  for (let s = 0; s <= steps; s++) {
    const t = lo + ((hi - lo) * s) / steps;
    let k = degree;
    while (k < ctrl.length - 1 && t >= knots[k + 1]) k++;
    const d = Array.from({ length: degree + 1 }, (_, j) => {
      const i = j + k - degree;
      const w = weights[i] || 1;
      return [ctrl[i][0] * w, ctrl[i][1] * w, w];
    });
    for (let r = 1; r <= degree; r++) {
      for (let j = degree; j >= r; j--) {
        const i = j + k - degree;
        const span = knots[i + degree - r + 1] - knots[i];
        const a = span ? (t - knots[i]) / span : 0;
        d[j] = d[j].map((v, q) => (1 - a) * d[j - 1][q] + a * v);
      }
    }
    out.push([d[degree][0] / d[degree][2], d[degree][1] / d[degree][2]]);
  }
  return out;
}

// 지나가는 점만 있는 곡선: 점들을 부드럽게 잇는다 (Catmull-Rom)
function smooth(p) {
  if (p.length < 3) return p;
  const out = [];
  for (let i = 0; i < p.length - 1; i++) {
    const [a, b, c, d] = [p[i - 1] ?? p[i], p[i], p[i + 1], p[i + 2] ?? p[i + 1]];
    for (let s = 0; s < 16; s++) {
      const t = s / 16;
      out.push([0, 1].map((q) => 0.5 * (2 * b[q] + (c[q] - a[q]) * t + (2 * a[q] - 5 * b[q] + 4 * c[q] - d[q]) * t * t + (3 * b[q] - a[q] - 3 * c[q] + d[q]) * t ** 3)));
    }
  }
  out.push(p.at(-1));
  return out;
}

function ellipsePoints(e) {
  const [cx, cy, mx, my] = [num(e, 10), num(e, 20), num(e, 11), num(e, 21)];
  const ratio = num(e, 40, 1) * (num(e, 230, 1) < 0 ? -1 : 1); // 뒤집힌 타원은 도는 방향이 반대다
  const from = num(e, 41, 0);
  const to = from + turnOf(from, num(e, 42, Math.PI * 2));
  const n = Math.max(12, Math.ceil(((to - from) / (Math.PI * 2)) * 128));
  return Array.from({ length: n + 1 }, (_, i) => {
    const t = from + ((to - from) * i) / n;
    return [cx + mx * Math.cos(t) - my * ratio * Math.sin(t), cy + my * Math.cos(t) + mx * ratio * Math.sin(t)];
  });
}

// 해치의 바깥 테두리들
function hatchLoops(e) {
  const loops = [];
  const it = e.all[Symbol.iterator]();
  const rows = [...it];
  let i = rows.findIndex(([c]) => c === 91);
  if (i < 0) return loops;
  const val = (code) => {
    while (i < rows.length && rows[i][0] !== code) i++;
    return parseFloat(rows[i++]?.[1]);
  };
  const total = val(91);
  for (let n = 0; n < total && i < rows.length; n++) {
    const flags = val(92);
    const points = [];
    if (flags & 2) {
      const bulged = val(72);
      val(73);
      const count = val(93);
      const vs = [];
      for (let k = 0; k < count && i < rows.length; k++) vs.push({ x: val(10), y: val(20), bulge: bulged ? val(42) : 0 });
      for (const p of polyPoints(vs, true)) points.push(p);
    } else {
      const edges = val(93);
      for (let k = 0; k < edges && i < rows.length; k++) {
        const kind = val(72);
        if (kind === 1) points.push([val(10), val(20)], [val(11), val(21)]);
        else if (kind === 2) {
          const [cx, cy, r, a, b, ccw] = [val(10), val(20), val(40), val(50), val(51), val(73)];
          const rad = Math.PI / 180;
          const arc = ccw ? arcPoints(cx, cy, r, a * rad, b * rad) : arcPoints(cx, cy, r, -b * rad, -a * rad).reverse();
          points.push(...arc);
        } else if (kind === 3) {
          const [cx, cy, mx, my, ratio, a, b, ccw] = [val(10), val(20), val(11), val(21), val(40), val(50), val(51), val(73)];
          const sign = ccw ? 1 : -1;
          for (let s = 0; s <= 48; s++) {
            const t = (sign * (a + ((b - a) * s) / 48) * Math.PI) / 180;
            points.push([cx + mx * Math.cos(t) - my * ratio * Math.sin(t), cy + my * Math.cos(t) + mx * ratio * Math.sin(t)]);
          }
        } else if (kind === 4) {
          val(94);
          val(73);
          val(74);
          const nk = val(95);
          const nc = val(96);
          for (let q = 0; q < nk; q++) val(40);
          for (let q = 0; q < nc; q++) points.push([val(10), val(20)]);
        } else break;
      }
    }
    if (points.length > 2) loops.push(points);
  }
  return loops;
}

const unescapeText = (s) =>
  s
    .replace(/\\U\+([0-9A-F]{4})/gi, (_, h) => String.fromCharCode(parseInt(h, 16)))
    .replace(/%%c/gi, 'Ø').replace(/%%d/gi, '°').replace(/%%p/gi, '±').replace(/%%[uok]/gi, '').replace(/%%(\d{3})/g, (_, d) => String.fromCharCode(Number(d))).replace(/%%%/g, '%');

function mtextLines(raw) {
  return unescapeText(raw)
    .replace(/\\\\/g, '\u0001').replace(/\\([{}])/g, (_, b) => (b === '{' ? '\u0002' : '\u0003'))
    .replace(/\\S([^;]*);/g, (_, s) => s.replace(/[#^]/g, '/').trim())
    .replace(/\\[ACcFfHQTWp][^;]*;/g, '')
    .replace(/\^J/g, '\\P').replace(/\^M/g, '').replace(/\^I/g, '    ').replace(/\^ /g, '^')
    .replace(/\\[LlOoKk]/g, '')
    .replace(/\\~/g, ' ')
    .replace(/[{}]/g, '')
    .split(/\\[PNX]/)
    .map((s) => s.replace(/\u0001/g, '\\').replace(/\u0002/g, '{').replace(/\u0003/g, '}'));
}

// 여러 겹 선: 꼭짓점마다 겹별로 얼마나 비켜 그릴지가 적혀 있다
function mlinePaths(e) {
  const points = [];
  let fresh = false;
  for (const [code, value] of e.all) {
    const v = parseFloat(value);
    const p = points.at(-1);
    if (code === 11) points.push({ x: v, y: 0, mx: 0, my: 0, off: [] });
    else if (!p) continue;
    else if (code === 21) p.y = v;
    else if (code === 13) p.mx = v;
    else if (code === 23) p.my = v;
    else if (code === 74) fresh = v > 0 || (p.off.push(0), false);
    else if (code === 41 && fresh) {
      p.off.push(v);
      fresh = false;
    }
  }
  const paths = Array.from({ length: Math.max(1, ...points.map((p) => p.off.length)) }, (_, i) => points.map((p) => [p.x + p.mx * (p.off[i] ?? 0), p.y + p.my * (p.off[i] ?? 0)]));
  if (num(e, 71) & 2) for (const p of paths) if (p.length) p.push(p[0]);
  return paths;
}

// 지시선: 글 하나와 거기로 이어지는 선들
function leaderParts(e) {
  const paths = [];
  const at = [];
  const note = { text: '', x: 0, y: 0, size: 0, width: 0, angle: 0 };
  let leader = null;
  let path = null;
  for (const [code, value] of e.all) {
    const s = value.trim();
    const v = parseFloat(s);
    if ((code === 300 || code === 302 || code === 304) && s.endsWith('{') && /^(CONTEXT_DATA|LEADER|LEADER_LINE)\{$/.test(s)) {
      at.push(s);
      if (s === 'LEADER{') leader = { x: NaN, y: NaN, dx: 0, dy: 0, d: 0, lines: [] };
      if (s === 'LEADER_LINE{') leader?.lines.push((path = []));
    } else if ((code === 301 || code === 303 || code === 305) && s === '}') {
      const closed = at.pop();
      if (closed === 'LEADER{' && leader) {
        const end = [[leader.x, leader.y], [leader.x + leader.dx * leader.d, leader.y + leader.dy * leader.d]];
        for (const l of leader.lines) paths.push([...l, ...(Number.isFinite(leader.x) ? end : [])]);
      }
      if (!at.length) break;
    } else if (at.at(-1) === 'LEADER_LINE{') {
      if (code === 10) path.push([v, 0]);
      else if (code === 20 && path.length) path.at(-1)[1] = v;
    } else if (at.at(-1) === 'LEADER{') {
      if (code === 10) leader.x = v;
      else if (code === 20) leader.y = v;
      else if (code === 11) leader.dx = v;
      else if (code === 21) leader.dy = v;
      else if (code === 40) leader.d = v;
    } else if (at.at(-1) === 'CONTEXT_DATA{') {
      if (code === 304) note.text = value;
      else if (code === 12) note.x = v;
      else if (code === 22) note.y = v;
      else if (code === 41) note.size = v;
      else if (code === 42) note.angle = v;
      else if (code === 43) note.width = v;
    }
  }
  return { paths: paths.filter((p) => p.length > 1), note: note.text && note.size > 0 ? note : null };
}

// 여러 줄 글의 첫 줄 자리와 전체 높이. vertical: 0 기준선, 1 아래, 2 가운데, 3 위
function linesAt(t, count) {
  const step = t.size * 1.6 * (t.spacing ?? 1);
  const block = step * (count - 1);
  return { step, block, first: t.vertical === 3 ? t.size : t.vertical === 2 ? t.size / 2 - block / 2 : -block };
}

function build({ layers, blocks, entities }) {
  const strokes = new Map(); // 색 → [점 배열…]
  const fills = new Map();
  const texts = [];
  const box = { x1: Infinity, y1: Infinity, x2: -Infinity, y2: -Infinity };
  let budget = MAX_POINTS;

  const grow = (x, y) => {
    if (!Number.isFinite(x) || !Number.isFinite(y)) return;
    if (x < box.x1) box.x1 = x;
    if (x > box.x2) box.x2 = x;
    if (y < box.y1) box.y1 = y;
    if (y > box.y2) box.y2 = y;
  };
  const add = (map, color, m, points) => {
    if (points.length < 2 || (budget -= points.length) < 0) return;
    const out = points.map(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
    if (out.some(([x, y]) => !Number.isFinite(x) || !Number.isFinite(y))) return;
    for (const [x, y] of out) grow(x, y);
    if (!map.has(color)) map.set(color, []);
    map.get(color).push(out);
    return out;
  };
  // 채운 면. 하나의 해치 안에서만 구멍이 뚫리도록 해치마다 따로 모은다
  const addFill = (color, m, loops) => {
    const made = new Map();
    for (const loop of loops) add(made, color, m, loop);
    if (!made.size) return;
    if (!fills.has(color)) fills.set(color, []);
    fills.get(color).push(made.get(color));
  };

  const walk = (list, m, inherit, depth) => {
    for (const e of list) {
      if (budget < 0) return;
      const own = str(e, 8) || '0';
      const layer = own === '0' && inherit ? inherit.layer : own;
      const info = layers.get(layer);
      if (info?.hidden || num(e, 60) === 1) continue;
      let color;
      const c = Math.abs(num(e, 62, 256));
      if (e.first.has(420)) color = `#${num(e, 420).toString(16).padStart(6, '0')}`;
      else if (c === 0 && inherit) color = inherit.color;
      else if (c === 256 || c === 0) color = info?.rgb != null ? `#${info.rgb.toString(16).padStart(6, '0')}` : `rgb(${aci(Math.abs(info?.color ?? 7))})`;
      else color = `rgb(${aci(c)})`;
      // 돌출 방향이 뒤집힌 도형은 좌우를 바꿔 그린다
      const flip = num(e, 230, 1) < 0 && !/^(LINE|POINT|SPLINE|ELLIPSE|MTEXT|DIMENSION|3DFACE)$/.test(e.type);
      const t = flip ? multiply(m, [-1, 0, 0, 1, 0, 0]) : m;
      const line = (points) => add(strokes, color, t, points);
      const rad = Math.PI / 180;
      switch (e.type) {
        case 'LINE':
          line([[num(e, 10), num(e, 20)], [num(e, 11), num(e, 21)]]);
          break;
        case 'LWPOLYLINE': {
          const vs = [];
          for (const [code, value] of e.all) {
            if (code === 10) vs.push({ x: parseFloat(value), y: 0, bulge: 0 });
            else if (code === 20 && vs.length) vs.at(-1).y = parseFloat(value);
            else if (code === 42 && vs.length) vs.at(-1).bulge = parseFloat(value);
          }
          line(polyPoints(vs, !!(num(e, 70) & 1)));
          break;
        }
        case 'POLYLINE': {
          const flags = num(e, 70);
          if (flags & 64) break; // 면으로 된 입체
          const vs = e.children.filter((v) => !(num(v, 70) & 16)).map((v) => ({ x: num(v, 10), y: num(v, 20), bulge: num(v, 42) }));
          line(polyPoints(vs, !!(flags & 1)));
          break;
        }
        case 'CIRCLE':
          line(arcPoints(num(e, 10), num(e, 20), num(e, 40), 0, Math.PI * 2));
          break;
        case 'ARC':
          line(arcPoints(num(e, 10), num(e, 20), num(e, 40), num(e, 50) * rad, num(e, 51) * rad));
          break;
        case 'ELLIPSE':
          line(ellipsePoints(e));
          break;
        case 'SPLINE':
          line(splinePoints(e));
          break;
        case 'LEADER': {
          const xs = e.all.filter(([k]) => k === 10).map(([, v]) => parseFloat(v));
          const ys = e.all.filter(([k]) => k === 20).map(([, v]) => parseFloat(v));
          line(xs.map((x, i) => [x, ys[i]]));
          break;
        }
        case 'SOLID':
        case 'TRACE':
        case '3DFACE': {
          const p = [0, 1, 2, 3].map((i) => [num(e, 10 + i), num(e, 20 + i)]);
          if (e.type === '3DFACE') line([p[0], p[1], p[2], p[3], p[0]]);
          else addFill(color, t, [[p[0], p[1], p[3], p[2]]]);
          break;
        }
        case 'HATCH': {
          const solid = num(e, 70) === 1;
          const loops = hatchLoops(e);
          addFill(solid ? color : `pattern ${color}`, t, loops);
          break;
        }
        case 'TEXT':
        case 'ATTRIB': {
          if (e.type === 'ATTRIB' && num(e, 70) & 1) break;
          const h = num(e, 72);
          const v = num(e, 73);
          const aligned = (h || v) && e.first.has(11) && h !== 3 && h !== 5;
          text([unescapeText(e.first.get(1) ?? '')], {
            m: t, color, x: num(e, aligned ? 11 : 10), y: num(e, aligned ? 21 : 20), size: num(e, 40, 1), angle: num(e, 50) * rad, stretch: num(e, 41, 1) || 1,
            anchor: aligned ? ['start', 'middle', 'end', 'start', 'middle'][h] ?? 'start' : 'start', vertical: h === 4 ? 2 : v,
          });
          break;
        }
        case 'MTEXT': {
          const raw = e.all.filter(([k]) => k === 3).map(([, v]) => v).join('') + (e.first.get(1) ?? '');
          const at = num(e, 71, 1);
          const angle = e.first.has(11) ? Math.atan2(num(e, 21), num(e, 11)) : num(e, 50) * rad;
          text(wrapLines(mtextLines(raw), num(e, 41), num(e, 40, 1)), {
            m: t, color, x: num(e, 10), y: num(e, 20), size: num(e, 40, 1), angle, stretch: 1, anchor: ['start', 'middle', 'end'][(at - 1) % 3], vertical: at <= 3 ? 3 : at <= 6 ? 2 : 1, spacing: num(e, 44, 1) || 1,
          });
          break;
        }
        case 'ACAD_TABLE': {
          const table = blocks.get(str(e, 2));
          if (!table || depth > 16) break;
          const a = e.first.has(11) ? Math.atan2(num(e, 21), num(e, 11)) : 0;
          walk(table.entities, multiply(multiply(t, [Math.cos(a), Math.sin(a), -Math.sin(a), Math.cos(a), num(e, 10), num(e, 20)]), [1, 0, 0, 1, -table.x, -table.y]), { layer, color }, depth + 1);
          break;
        }
        case 'MLINE':
          mlinePaths(e).forEach(line);
          break;
        case 'MULTILEADER':
        case 'MLEADER': {
          const { paths, note } = leaderParts(e);
          paths.forEach(line);
          if (note) text(wrapLines(mtextLines(note.text), note.width, note.size), { m: t, color, x: note.x, y: note.y, size: note.size, angle: note.angle, stretch: 1, anchor: 'start', vertical: 3, spacing: 1 });
          break;
        }
        case 'INSERT':
        case 'DIMENSION': {
          const block = blocks.get(str(e, 2));
          if (!block || depth > 16) break;
          if (e.type === 'DIMENSION') {
            walk(block.entities, m, { layer, color }, depth + 1);
            break;
          }
          const a = num(e, 50) * rad;
          const sx = num(e, 41, 1) || 1;
          const sy = num(e, 42, 1) || 1;
          const cols = Math.min(200, Math.max(1, num(e, 70, 1)));
          const rows = Math.min(200, Math.max(1, num(e, 71, 1)));
          for (let r = 0; r < rows; r++) {
            for (let k = 0; k < cols; k++) {
              const ox = k * num(e, 44);
              const oy = r * num(e, 45);
              const place = [Math.cos(a) * sx, Math.sin(a) * sx, -Math.sin(a) * sy, Math.cos(a) * sy, num(e, 10) + ox * Math.cos(a) - oy * Math.sin(a), num(e, 20) + ox * Math.sin(a) + oy * Math.cos(a)];
              walk(block.entities, multiply(multiply(t, place), [1, 0, 0, 1, -block.x, -block.y]), { layer, color }, depth + 1);
            }
          }
          walk(e.children, m, { layer, color }, depth + 1);
          break;
        }
        default:
      }
    }
  };

  function text(lines, o) {
    if (!lines.some((s) => s.trim()) || !(o.size > 0)) return;
    const m = multiply(o.m, [Math.cos(o.angle), Math.sin(o.angle), -Math.sin(o.angle), Math.cos(o.angle), o.x, o.y]);
    const w = Math.max(...lines.map((s) => [...s].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2e7f ? 1.25 : 0.75), 0))) * o.size * o.stretch;
    const left = o.anchor === 'middle' ? -w / 2 : o.anchor === 'end' ? -w : 0;
    const { first, block } = linesAt(o, lines.length);
    const top = o.size - first;
    const bottom = -first - block;
    for (const [x, y] of [[left, bottom], [left + w, bottom], [left, top], [left + w, top]]) grow(m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]);
    texts.push({ ...o, lines, m });
  }

  // 종이 공간(배치)의 것은 빼고 모형 공간만 그린다. 모형이 비어 있으면 배치라도 보여 준다.
  const model = entities.filter((e) => num(e, 67) !== 1 && e.type !== 'VIEWPORT');
  walk(model.length ? model : entities, IDENTITY, null, 0);
  return { strokes, fills, texts, box };
}

const area = (p) => p.reduce((n, [x, y], i) => n + x * p[(i + 1) % p.length][1] - p[(i + 1) % p.length][0] * y, 0);

function wrapLines(lines, width, size) {
  if (!(width > 0)) return lines;
  const max = width / size;
  return lines.flatMap((line) => {
    const out = [''];
    let used = 0;
    for (const word of line.split(/(?<= )/)) {
      const w = [...word].reduce((n, ch) => n + (ch.charCodeAt(0) > 0x2e7f ? 1.3 : 0.8), 0);
      if (used && used + w > max * 1.15) {
        out.push('');
        used = 0;
      }
      out[out.length - 1] += word;
      used += w;
    }
    return out;
  });
}

/* ───────────────────────── 그리기 ───────────────────────── */

export function drawDxf(text) {
  const { strokes, fills, texts, box } = build(parse(text));
  if (!(box.x2 >= box.x1)) return null;
  const w = box.x2 - box.x1 || 1;
  const h = box.y2 - box.y1 || 1;
  const pad = Math.max(w, h) * 0.03;
  const k = SHEET / (Math.max(w, h) + pad * 2);
  const width = Math.max(200, (w + pad * 2) * k);
  const height = Math.max(200, (h + pad * 2) * k);
  const tx = (x) => ((x - box.x1 + pad) * k).toFixed(2);
  const ty = (y) => ((box.y2 - y + pad) * k).toFixed(2);

  const render = (paper) => {
    // 화면에서는 캐드처럼 어두운 바탕, 종이에는 흰 바탕에 흰 선을 검게
    const ink = (c) => {
      const [r, g, b] = c[0] === '#' ? [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16)) : c.match(/\d+/g).map(Number);
      const light = 0.3 * r + 0.59 * g + 0.11 * b;
      if (paper) return light > 235 ? '#000' : light > 170 ? `rgb(${[r, g, b].map((x) => Math.round(x * 0.62))})` : c;
      const k = light < 95 ? (95 - light) / (255 - light) : 0; // 어두운 바탕에 묻히는 색(파랑 등)은 밝게
      return k ? `rgb(${[r, g, b].map((x) => Math.round(x + (255 - x) * k))})` : c;
    };
    const svg = document.createElementNS(SVG, 'svg');
    svg.setAttribute('viewBox', `0 0 ${width} ${height}`);
    const d = (groups) => groups.map((pts) => `M${pts.map(([x, y]) => `${tx(x)} ${ty(y)}`).join('L')}`).join('');
    for (const [key, hatches] of fills) {
      const pattern = key.startsWith('pattern ');
      const paint = (loops, rule) => {
        if (!loops.length) return;
        const path = document.createElementNS(SVG, 'path');
        path.setAttribute('d', d(loops));
        path.setAttribute('fill', ink(pattern ? key.slice(8) : key));
        path.setAttribute('fill-rule', rule);
        if (pattern) path.setAttribute('fill-opacity', '0.18');
        svg.append(path);
      };
      // 구멍이 없는 것은 도는 방향을 맞춰 한 번에 그리고, 구멍이 있는 것은 따로 그린다
      paint(hatches.filter((h) => h.length === 1).map(([loop]) => (area(loop) < 0 ? [...loop].reverse() : loop)), 'nonzero');
      for (const h of hatches) if (h.length > 1) paint(h, 'evenodd');
    }
    for (const [color, groups] of strokes) {
      const path = document.createElementNS(SVG, 'path');
      path.setAttribute('d', d(groups));
      path.setAttribute('fill', 'none');
      path.setAttribute('stroke', ink(color));
      path.setAttribute('stroke-width', '1');
      path.setAttribute('stroke-linejoin', 'round');
      path.setAttribute('vector-effect', 'non-scaling-stroke');
      svg.append(path);
    }
    for (const t of texts) {
      const g = document.createElementNS(SVG, 'g');
      const [a, b, c, dd, e, f] = t.m;
      g.setAttribute('transform', `matrix(${a * k} ${-b * k} ${-c * k} ${dd * k} ${tx(e)} ${ty(f)})`);
      const { step, first } = linesAt(t, t.lines.length);
      t.lines.forEach((s, i) => {
        const el = document.createElementNS(SVG, 'text');
        el.setAttribute('transform', `translate(0 ${first + step * i}) scale(${t.stretch} 1)`);
        el.setAttribute('font-size', t.size * 1.35);
        el.setAttribute('text-anchor', t.anchor);
        el.setAttribute('fill', ink(t.color));
        el.textContent = s;
        g.append(el);
      });
      svg.append(g);
    }
    const wrap = document.createElement('div');
    wrap.className = `svg-page cad${paper ? ' paper' : ''}`;
    wrap.append(svg);
    return wrap;
  };
  return { width, height, render };
}

export async function openDxf({ container, scroller, bytes, onPageChange, setStatus }) {
  if (new TextDecoder('latin1').decode(bytes.subarray(0, 22)).startsWith('AutoCAD Binary DXF')) throw fail('이진 방식으로 저장된 DXF 는 아직 열 수 없어요. 캐드에서 일반 DXF 로 저장하면 볼 수 있어요.');
  setStatus?.('도면 그리는 중…');
  await new Promise((r) => setTimeout(r, 20));
  let drawing;
  try {
    drawing = drawDxf(decodeText(bytes));
  } catch (err) {
    console.warn(err);
    throw fail('도면 파일이 손상됐거나 읽을 수 없는 구성이에요.');
  }
  if (!drawing) throw fail('보여 줄 도형이 없는 도면이에요.');
  const view = new PagedView({
    container,
    scroller,
    onPageChange,
    rerenderOnZoom: false,
    sizes: [{ w: drawing.width, h: drawing.height }],
    renderPage: async (i, el) => el.replaceChildren(drawing.render(false)),
    releasePage: (i, el) => el.replaceChildren(),
  });
  view.root.classList.add('cad-sheet');
  return pagedApi(view, {
    fit: 'page',
    maxZoom: 40,
    picture: true,
    draw: async () => drawing.render(true),
    textRoot: () => view.root,
  });
}

/* ───────────────────────── DWG ───────────────────────── */

const SENTINEL = [0x1f, 0x25, 0x6d, 0x07, 0xd4, 0x36, 0x28, 0x28];

export async function openDwg(o) {
  const { bytes } = o;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let picture = null;
  const at = bytes.length > 0x20 ? v.getUint32(0x0d, true) : 0;
  if (at && at + 21 < bytes.length && SENTINEL.every((b, i) => bytes[at + i] === b)) {
    for (let i = 0, p = at + 21; i < bytes[at + 20] && p + 9 <= bytes.length; i++, p += 9) {
      const from = v.getUint32(p + 1, true);
      const size = v.getUint32(p + 5, true);
      if (!size || from + size > bytes.length) continue;
      const data = bytes.slice(from, from + size);
      if (bytes[p] === 6) picture = { data, ext: 'png' };
      else if (bytes[p] === 2 && !picture) picture = { data: withBmpHeader(data), ext: 'bmp' };
    }
  }
  if (!picture) throw fail('DWG 는 만든 회사가 형식을 공개하지 않아 직접 그릴 수 없고, 이 파일에는 미리보기 그림도 없어요. 캐드에서 DXF 나 PDF 로 저장하면 볼 수 있어요.');
  const { default: openImage } = await import('./image.js');
  const note = document.createElement('p');
  note.className = 'iwork-note';
  note.textContent = 'DWG 는 안에 저장된 미리보기 그림만 보여 줄 수 있어요. 크게 보려면 DXF 나 PDF 로 저장해 주세요.';
  o.container.append(note);
  return openImage({ ...o, bytes: picture.data, ext: picture.ext });
}

// DWG 안의 BMP 는 앞부분(파일 머리 14바이트)이 빠져 있다
function withBmpHeader(dib) {
  const v = new DataView(dib.buffer);
  const head = v.getUint32(0, true);
  const bits = v.getUint16(14, true);
  const colors = v.getUint32(32, true) || (bits <= 8 ? 1 << bits : 0);
  const out = new Uint8Array(14 + dib.length);
  const o = new DataView(out.buffer);
  out[0] = 0x42;
  out[1] = 0x4d;
  o.setUint32(2, out.length, true);
  o.setUint32(10, 14 + head + colors * 4, true);
  out.set(dib, 14);
  return out;
}

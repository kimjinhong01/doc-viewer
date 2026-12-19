// 엑셀이 아닌 프로그램이 만든 파일이나 서식 파일은 수식만 있고 계산 결과가 저장되어 있지 않다.
// 엔진은 저장된 결과만 보여 주므로, 결과가 없는 칸만 여기서 계산해 파일에 채워 넣는다.
import { colName, colNumber, parseFormula, Unsupported } from './formula-parser.js';

const TIME_LIMIT = 6000; // ms
const VALUE = '#VALUE!';

export class CellError {
  constructor(code) {
    this.code = code;
  }
}
const err = (code) => new CellError(code);
const isErr = (v) => v instanceof CellError;
const isMatrix = Array.isArray;
const isRef = (v) => v?.ref === true;
const raise = (e) => {
  throw e;
};
const unsupported = (what) => raise(new Unsupported(what));

const decode = (s) =>
  s.replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (m, d, x, name) =>
    d ? String.fromCodePoint(+d) : x ? String.fromCodePoint(parseInt(x, 16)) : ({ lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" }[name] ?? m),
  );
// eslint-disable-next-line no-control-regex
const encode = (s) => s.replace(/[\0-\x08\x0b\x0c\x0e-\x1f]/g, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const attr = (tag, name) => new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag)?.slice(1).find((v) => v !== undefined);

// ── 날짜: 엑셀은 1899-12-30 부터 센 날수로 적는다 (옛 맥용 파일은 1904-01-01) ──
let epoch = Date.UTC(1899, 11, 30);
const serial = (y, m, d) => (Date.UTC(y >= 0 && y < 1900 ? y + 1900 : y, m - 1, d) - epoch) / 864e5;
const dateOf = (n) => new Date(epoch + Math.floor(n) * 864e5);
const localSerial = (d) => serial(d.getFullYear(), d.getMonth() + 1, d.getDate()) + (d.getHours() * 3600 + d.getMinutes() * 60 + d.getSeconds()) / 86400;

// ── 값 바꾸기 ──
function toNumber(v) {
  if (typeof v === 'number' || isErr(v)) return v;
  if (v === null || v === undefined) return 0;
  if (typeof v === 'boolean') return v ? 1 : 0;
  const s = String(v).trim();
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(s)) return Number(s);
  if (/^[+-]?\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(s)) return Number(s.replace(/,/g, ''));
  if (/^[+-]?(?:\d+\.?\d*|\.\d+)%$/.test(s)) return Number(s.slice(0, -1)) / 100;
  const date = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
  return date ? serial(+date[1], +date[2], +date[3]) : err(VALUE);
}
function toText(v) {
  if (isErr(v) || typeof v === 'string') return v;
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
  const a = Math.abs(v);
  if (a !== 0 && (a >= 1e21 || a < 1e-9)) return v.toExponential().replace(/e([+-])(\d)$/, 'E$10$2').replace('e', 'E');
  return String(Number(v.toPrecision(15)));
}
function toBool(v) {
  if (isErr(v) || typeof v === 'boolean') return v;
  if (v === null || v === undefined) return false;
  if (typeof v === 'number') return v !== 0;
  return /^true$/i.test(v) ? true : /^false$/i.test(v) ? false : err(VALUE);
}

const rank = (v) => (typeof v === 'number' ? 0 : typeof v === 'string' ? 1 : 2);
const blankLike = (other) => (typeof other === 'string' ? '' : typeof other === 'boolean' ? false : 0);
function compare(a, b) {
  a ??= blankLike(b);
  b ??= blankLike(a);
  if (rank(a) !== rank(b)) return rank(a) - rank(b);
  if (typeof a === 'string') {
    a = a.toLowerCase();
    b = b.toLowerCase();
  }
  return a < b ? -1 : a > b ? 1 : 0;
}
const COMPARE = { '=': (c) => c === 0, '<>': (c) => c !== 0, '<': (c) => c < 0, '>': (c) => c > 0, '<=': (c) => c <= 0, '>=': (c) => c >= 0 };
function binary(op, a, b) {
  if (isErr(a)) return a;
  if (isErr(b)) return b;
  if (op === '&') return toText(a) + toText(b);
  if (COMPARE[op]) return COMPARE[op](compare(a, b));
  const x = toNumber(a);
  const y = toNumber(b);
  if (isErr(x)) return x;
  if (isErr(y)) return y;
  if (op === '/' && y === 0) return err('#DIV/0!');
  let r = op === '+' ? x + y : op === '-' ? x - y : op === '*' ? x * y : op === '/' ? x / y : x ** y;
  // 엑셀처럼 0.1+0.2-0.3 은 0 으로
  if ((op === '+' || op === '-') && Math.abs(r) < Math.max(Math.abs(x), Math.abs(y)) * 1e-15) r = 0;
  return Number.isFinite(r) ? r : err('#NUM!');
}
// 범위끼리 계산할 때는 칸끼리 짝을 맞춘다 (한 줄짜리는 되풀이)
function broadcast(list, f) {
  if (!list.some(isMatrix)) return f(...list);
  const all = list.map((v) => (isMatrix(v) ? v : [[v]]));
  const rows = Math.max(...all.map((m) => m.length));
  const cols = Math.max(...all.map((m) => m[0]?.length ?? 1));
  const at = (m, r, c) => {
    const row = m[m.length === 1 ? 0 : r];
    const v = row?.[row.length === 1 ? 0 : c];
    return v === undefined ? err('#N/A') : v;
  };
  return Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => f(...all.map((m) => at(m, r, c)))));
}

const escapeWild = (s, star) =>
  s.replace(/~([*?~])|([*?])|[.+^${}()|[\]\\]/g, (m, kept, wild) => (kept ? (kept === '~' ? '~' : `\\${kept}`) : wild ? (wild === '*' ? star : '[\\s\\S]') : `\\${m}`));

// SUMIF 의 조건: ">=10", "<>", "서울*"
function condition(want) {
  if (isErr(want)) return (v) => isErr(v) && v.code === want.code;
  if (typeof want === 'boolean' || typeof want === 'number') return (v) => v === want;
  const [, op, body] = /^(<=|>=|<>|=|<|>)?([\s\S]*)$/.exec(want ?? '0');
  if (body === '') {
    if (op === '<>') return (v) => v !== null;
    if (op === '=') return (v) => v === null;
    if (!op) return (v) => v === null || v === '';
  }
  const n = /^(?:true|false)$/i.test(body) ? err(VALUE) : toNumber(body);
  if (op && op !== '=' && op !== '<>') {
    const target = isErr(n) ? body : n;
    return (v) => v !== null && !isErr(v) && rank(v) === rank(target) && binary(op, v, target);
  }
  const wild = new RegExp(`^${escapeWild(body, '[\\s\\S]*')}$`, 'i');
  const same = (v) => {
    if (typeof v === 'string') return wild.test(v) || (!isErr(n) && toNumber(v) === n);
    if (typeof v === 'number') return v === n;
    return typeof v === 'boolean' && toText(v) === body.toUpperCase();
  };
  return op === '<>' ? (v) => !same(v) : same;
}

function roundTo(x, digits, how) {
  const n = Math.trunc(digits);
  const a = Math.abs(x);
  const near = Number((n >= 0 ? a * 10 ** n : a / 10 ** -n).toPrecision(15));
  const whole = how === 'up' ? Math.ceil(near) : how === 'down' ? Math.floor(near) : Math.floor(near + 0.5);
  return Math.sign(x) * (n >= 0 ? whole / 10 ** n : whole * 10 ** -n);
}

// ── 계산 ──
class Book {
  constructor(parts) {
    Object.assign(this, parts);
    this.until = Date.now() + TIME_LIMIT;
    this.trees = new Map();
  }

  tree(text) {
    let t = this.trees.get(text);
    if (!t) this.trees.set(text, (t = parseFormula(text, err)));
    return t;
  }

  sheet(name, here) {
    if (name === undefined) return here;
    return this.sheets.find((s) => s.name.toLowerCase() === name.toLowerCase()) ?? unsupported(name);
  }

  // 한 칸의 값. 저장된 값이 있으면 그것을, 없으면 계산한 값을 쓴다
  cell(sheet, r, c) {
    const cell = sheet.rows.get(r)?.get(c);
    if (!cell) return null;
    if (cell.value !== undefined) return cell.value;
    if (cell.failed) throw cell.failed;
    if (cell.busy) return 0; // 자기 자신을 돌아서 참조
    if (Date.now() > this.until) unsupported('time');
    cell.busy = true;
    try {
      const ctx = { sheet, r, c, array: cell.array };
      let v = this.run(this.tree(cell.formula), ctx);
      if (isRef(v)) v = cell.array ? this.matrix(v) : this.single(v, ctx);
      if (isMatrix(v)) v = v[0]?.[0];
      return (cell.value = v ?? 0);
    } catch (e) {
      cell.failed = e;
      throw e;
    } finally {
      cell.busy = false;
    }
  }

  matrix(v) {
    if (isMatrix(v)) return v;
    if (!isRef(v)) return [[v]];
    const r2 = Math.min(v.r2, Math.max(v.r1, v.sheet.lastRow));
    const c2 = Math.min(v.c2, Math.max(v.c1, v.sheet.lastCol));
    const out = [];
    for (let r = v.r1; r <= r2; r++) {
      const row = [];
      for (let c = v.c1; c <= c2; c++) row.push(this.cell(v.sheet, r, c));
      out.push(row);
    }
    return out;
  }

  // 범위를 한 값 자리에 쓰면 같은 줄(칸)의 값을 쓴다
  single(v, { r, c }) {
    if (isMatrix(v)) return v[0]?.[0] ?? null;
    if (!isRef(v)) return v;
    const row = v.r1 === v.r2 ? v.r1 : r >= v.r1 && r <= v.r2 ? r : 0;
    const col = v.c1 === v.c2 ? v.c1 : c >= v.c1 && c <= v.c2 ? c : 0;
    return row && col ? this.cell(v.sheet, row, col) : err(VALUE);
  }

  value(node, ctx) {
    const v = this.run(node, ctx);
    if (!isRef(v)) return v;
    if (!ctx.array) return this.single(v, ctx);
    const m = this.matrix(v);
    return m.length === 1 && m[0].length === 1 ? m[0][0] : m;
  }

  scalar(node, ctx) {
    const v = this.value(node, ctx);
    if (!isMatrix(v)) return v;
    if (ctx.array && (v.length > 1 || v[0].length > 1)) unsupported('array');
    return v[0]?.[0] ?? null;
  }

  // 표1[[#This Row],[금액]]
  table(name, inner, ctx) {
    const { r, c } = ctx;
    const t = name
      ? this.tables.find((x) => x.name.toLowerCase() === name.toLowerCase())
      : this.tables.find((x) => x.sheet === ctx.sheet && r >= x.r1 && r <= x.r2 && c >= x.c1 && c <= x.c2);
    if (!t) unsupported(name || '[]');
    let parts = [inner];
    if (/^\s*\[/.test(inner)) parts = [...inner.matchAll(/\[((?:'.|[^\]'])*)\]/g)].map((m) => m[1]);
    else if (inner.startsWith('@')) parts = ['#This Row', ...(inner[1] === '[' ? [...inner.matchAll(/\[((?:'.|[^\]'])*)\]/g)].map((m) => m[1]) : [inner.slice(1)])];
    parts = parts.filter((p) => p !== '');
    const items = parts.filter((p) => p[0] === '#').map((p) => p.toLowerCase());
    const cols = parts.filter((p) => p[0] !== '#').map((p) => {
      const plain = p.replace(/'(.)/g, '$1').trim().toLowerCase();
      const at = t.columns.findIndex((x) => x.trim().toLowerCase() === plain);
      return at < 0 ? unsupported(p) : t.c1 + at;
    });
    const first = t.r1 + t.head;
    const last = t.r2 - t.totals;
    let [r1, r2] = [first, last];
    if (items.includes('#all')) [r1, r2] = [t.r1, t.r2];
    else if (items.includes('#this row')) {
      if (r < first || r > last) return err(VALUE);
      r1 = r2 = r;
    } else if (items.length) {
      const spans = { '#headers': t.head && [t.r1, t.r1], '#totals': t.totals && [t.r2, t.r2], '#data': [first, last] };
      const used = items.map((i) => spans[i] ?? unsupported(i)).filter(Boolean);
      if (!used.length) return err('#REF!');
      r1 = Math.min(...used.map((s) => s[0]));
      r2 = Math.max(...used.map((s) => s[1]));
    }
    return { ref: true, sheet: t.sheet, r1, r2, c1: cols.length ? Math.min(...cols) : t.c1, c2: cols.length ? Math.max(...cols) : t.c2 };
  }

  run(node, ctx) {
    switch (node.kind) {
      case 'value':
        return node.value;
      case 'ref':
        return { ref: true, sheet: this.sheet(node.sheet, ctx.sheet), r1: node.r1, r2: node.r2, c1: node.c1, c2: node.c2 };
      case 'name': {
        const key = node.name.toLowerCase();
        const text = this.sheet(node.sheet, ctx.sheet).names.get(key) ?? this.names.get(key);
        if (text !== undefined) return this.run(this.tree(text), ctx);
        return this.tables.some((t) => t.name.toLowerCase() === key) ? this.table(node.name, '', ctx) : unsupported(node.name);
      }
      case 'table':
        return this.table(node.name, node.inner, ctx);
      case 'single':
        return this.single(this.run(node.of, ctx), ctx);
      case 'span': {
        const a = this.run(node.a, ctx);
        const b = this.run(node.b, ctx);
        if (!isRef(a) || !isRef(b) || a.sheet !== b.sheet) return err('#REF!');
        return { ref: true, sheet: a.sheet, r1: Math.min(a.r1, b.r1), r2: Math.max(a.r2, b.r2), c1: Math.min(a.c1, b.c1), c2: Math.max(a.c2, b.c2) };
      }
      case 'sign':
        if (!node.minus) return this.value(node.of, ctx);
        return broadcast([this.value(node.of, ctx)], (v) => binary('-', 0, v));
      case 'percent':
        return broadcast([this.value(node.of, ctx)], (v) => binary('/', v, 100));
      case 'binary':
        return broadcast([this.value(node.a, ctx), this.value(node.b, ctx)], (a, b) => binary(node.op, a, b));
      case 'call':
        return this.call(node, ctx);
    }
    return unsupported(node.kind);
  }

  call({ name, args }, ctx) {
    const own = Object.hasOwn(FUNCTIONS, name) && FUNCTIONS[name];
    if (!own) return this.borrowed(name, args, ctx);
    const go = (nodes) => {
      try {
        return own(new Args(this, nodes, ctx, name));
      } catch (e) {
        if (isErr(e)) return e;
        throw e;
      }
    };
    // 배열 수식: 한 값을 받는 함수는 칸마다 되풀이한다
    if (ctx.array && EACH.has(name) && args.length) {
      const values = args.map((a) => this.value(a, ctx));
      if (values.some(isMatrix)) return broadcast(values, (...one) => this.single(go(one.map((value, i) => ({ kind: 'value', value, missing: args[i].missing }))), ctx));
    }
    return go(args);
  }

  // 직접 만들지 않은 함수(재무·통계·공학 등)는 formulajs 의 것을 쓴다
  borrowed(name, args, ctx) {
    const f = (SAME[name] ?? name).split('.').reduce((o, k) => o?.[k], this.library);
    if (typeof f !== 'function' || !BORROW.test(name)) return unsupported(name);
    const plain = args.map((a) => {
      const v = this.run(a, ctx);
      if (a.missing) return undefined;
      if (!isRef(v) && !isMatrix(v)) return v;
      const m = this.matrix(v);
      return m.length === 1 && m[0].length === 1 ? m[0][0] : m;
    });
    const bad = plain.flat(2).find(isErr);
    if (bad) return bad;
    if (/^(?:FACT|MULTINOMIAL|COMBINA?)$/.test(name) && plain.flat(2).some((v) => toNumber(v) < 0)) return err('#NUM!');
    const out = f(...plain);
    const convert = (v) => {
      if (typeof v === 'string' && /^(?:BASE|DEC2HEX)$/.test(name)) return v.toUpperCase();
      if (v instanceof Error) return err(/^#[A-Z/0?!]+$/.test(v.message) ? v.message : VALUE);
      if (v instanceof Date) return localSerial(v);
      if (typeof v === 'number') return Number.isFinite(v) ? v : err('#NUM!');
      return typeof v === 'string' || typeof v === 'boolean' ? v : unsupported(name);
    };
    return isMatrix(out) ? (isMatrix(out[0]) ? out : [out]).map((row) => row.map(convert)) : convert(out);
  }
}

// 옛 이름과 새 이름이 같은 함수
const SAME = { STDEV: 'STDEV.S', VAR: 'VAR.S', STDEVP: 'STDEV.P', VARP: 'VAR.P', MODE: 'MODE.SNGL', 'FORECAST.LINEAR': 'FORECAST' };

// formulajs 에서 빌려 쓰는 함수. 값만 받아 값을 돌려주는, 뜻이 분명한 것만 적는다
const BORROW = new RegExp(
  `^(?:${[
    'PMT|PPMT|IPMT|PV|FV|NPV|IRR|MIRR|XIRR|XNPV|NPER|RATE|SLN|SYD|DB|DDB|EFFECT|NOMINAL|CUMIPMT|CUMPRINC|RRI|PDURATION|FVSCHEDULE|DOLLARDE|DOLLARFR',
    'MEDIAN|MODE|MODE\\.SNGL|STDEV|STDEVP|STDEV\\.[SP]|VAR|VARP|VAR\\.[SP]|CORREL|PEARSON|SLOPE|INTERCEPT|RSQ|FORECAST|FORECAST\\.LINEAR|STEYX|AVEDEV|DEVSQ|GEOMEAN|HARMEAN|KURT|SKEW|TRIMMEAN|STANDARDIZE|QUARTILE\\.(?:INC|EXC)|PERCENTILE\\.(?:INC|EXC)|COVARIANCE\\.[PS]|RANK\\.AVG',
    'NORM\\.(?:DIST|INV|S\\.DIST|S\\.INV)|T\\.(?:INV|TEST|DIST\\.2T|DIST\\.RT|INV\\.2T)|F\\.(?:DIST|INV|DIST\\.RT)|CHISQ\\.(?:DIST|INV|DIST\\.RT|INV\\.RT)|BINOM\\.DIST|POISSON\\.DIST|EXPON\\.DIST|CONFIDENCE\\.(?:NORM|T)',
    'SIN|COS|TAN|ASIN|ACOS|ATAN|ATAN2|SINH|COSH|TANH|DEGREES|RADIANS|FACT|COMBIN|COMBINA|PERMUT|GCD|LCM|QUOTIENT|SUMSQ|SUMXMY2|SUMX2MY2|SUMX2PY2|MROUND|EVEN|ODD|ISEVEN|ISODD|CEILING|FLOOR|CEILING\\.MATH|FLOOR\\.MATH|SQRTPI|MULTINOMIAL|ROMAN|ARABIC|BASE|DECIMAL',
    'NETWORKDAYS|WORKDAY|WEEKNUM|ISOWEEKNUM|DAYS360|YEARFRAC|CLEAN|UNICHAR|UNICODE|CODE|DEC2BIN|DEC2HEX|DEC2OCT|BIN2DEC|HEX2DEC|OCT2DEC|TRANSPOSE',
  ].join('|')})$`,
);

class Args {
  constructor(book, nodes, ctx, name) {
    Object.assign(this, { book, nodes, ctx, name, length: nodes.length });
  }
  has(i) {
    return i < this.nodes.length && !this.nodes[i].missing;
  }
  node(i) {
    return this.nodes[i] ?? unsupported(this.name);
  }
  raw(i) {
    return this.book.run(this.node(i), this.ctx);
  }
  one(i) {
    return this.book.scalar(this.node(i), this.ctx);
  }
  many(i) {
    return this.book.matrix(this.book.run(this.node(i), { ...this.ctx, array: true }));
  }
  num(i, other) {
    if (!this.has(i) && other !== undefined) return other;
    const n = toNumber(this.one(i));
    return isErr(n) ? raise(n) : n;
  }
  text(i, other) {
    if (!this.has(i) && other !== undefined) return other;
    const s = toText(this.one(i));
    return isErr(s) ? raise(s) : s;
  }
  // 합계류: 범위 안의 글자·참거짓은 건너뛰고, 직접 적은 값은 숫자로 바꾼다
  *numbers() {
    for (let i = 0; i < this.nodes.length; i++) {
      const v = this.raw(i);
      if (isRef(v) || isMatrix(v)) {
        for (const x of this.book.matrix(v).flat()) {
          if (isErr(x)) throw x;
          if (typeof x === 'number') yield x;
        }
      } else {
        const n = toNumber(v);
        if (isErr(n)) throw n;
        yield n;
      }
    }
  }
  *values(from = 0) {
    for (let i = from; i < this.nodes.length; i++) {
      const v = this.raw(i);
      if (isRef(v) || isMatrix(v)) yield* this.book.matrix(v).flat();
      else yield v;
    }
  }
  // (범위, 조건) 짝을 모두 만족하는 자리
  matches(from) {
    const tests = [];
    for (let i = from; i + 1 < this.nodes.length; i += 2) tests.push([this.many(i).flat(), condition(this.one(i + 1))]);
    if (!tests.length || tests.some(([m]) => m.length !== tests[0][0].length)) throw err(VALUE);
    const out = [];
    for (let k = 0; k < tests[0][0].length; k++) if (tests.every(([m, f]) => f(m[k]))) out.push(k);
    return out;
  }
}

function total(list) {
  let sum = 0;
  let lost = 0; // 작은 오차가 쌓이지 않게 (Kahan)
  for (const n of list) {
    const y = n - lost;
    const t = sum + y;
    lost = t - sum - y;
    sum = t;
  }
  return sum;
}
function finish(list, how) {
  const a = [...list];
  if (how === 'sum') return total(a);
  if (how === 'count') return a.length;
  if (how === 'average') return a.length ? total(a) / a.length : err('#DIV/0!');
  if (!a.length) return 0;
  if (how === 'product') return a.reduce((x, y) => x * y, 1);
  return a.reduce((x, y) => (how === 'max' ? Math.max(x, y) : Math.min(x, y)));
}
const simple = (how) => (a) => finish(a.numbers(), how);
const numeric = (f) => (a) => {
  const r = f(...a.nodes.map((n, i) => (n.missing ? undefined : a.num(i))));
  return isErr(r) || Number.isFinite(r) ? r : err('#NUM!');
};
const conditional = (how) => (a) => {
  const pick = a.many(0).flat();
  const found = a.matches(1).map((k) => pick[k]);
  return found.find(isErr) ?? finish(found.filter((v) => typeof v === 'number'), how);
};
// SUMIF(범위, 조건, 더할 범위): 더할 범위는 왼쪽 위 칸만 본다
const pairIf = (how) => (a) => {
  const base = a.raw(0);
  const pick = a.has(2) ? a.raw(2) : base;
  if (!isRef(base) || !isRef(pick)) return unsupported(a.name);
  const ok = condition(a.one(1));
  const found = [];
  const { sheet } = base;
  for (let r = base.r1; r <= Math.min(base.r2, sheet.lastRow); r++) {
    for (let c = base.c1; c <= Math.min(base.c2, sheet.lastCol); c++) {
      if (!ok(a.book.cell(sheet, r, c))) continue;
      const v = a.book.cell(pick.sheet, pick.r1 + r - base.r1, pick.c1 + c - base.c1);
      if (isErr(v)) return v;
      if (typeof v === 'number') found.push(v);
    }
  }
  return finish(found, how);
};
const logic = (f) => (a) => {
  const list = [...a.values()].filter((v) => v !== null && typeof v !== 'string').map(toBool);
  return list.find(isErr) ?? (list.length ? f(list) : err(VALUE));
};
const numbersIn = (a, i) => {
  const list = a.many(i).flat();
  const bad = list.find(isErr);
  return bad ? raise(bad) : list.filter((v) => typeof v === 'number');
};

// 찾은 자리(0부터), 없으면 -1
function lookup(list, want, mode) {
  if (isErr(want)) throw want;
  if (mode === 0) {
    const ok = typeof want === 'string' && /[*?~]/.test(want) ? condition(`=${want}`) : (v) => v !== null && !isErr(v) && compare(v, want) === 0;
    return list.findIndex(ok);
  }
  let at = -1;
  for (let i = 0; i < list.length; i++) {
    const v = list[i];
    if (v === null || isErr(v) || rank(v) !== rank(want ?? 0)) continue;
    const c = compare(v, want);
    if (mode > 0 ? c > 0 : c < 0) break;
    at = i;
  }
  return at;
}
const tableLookup = (across) => (a) => {
  const want = a.one(0);
  let m = a.many(1);
  if (across) m = m[0].map((_, c) => m.map((row) => row[c]));
  const col = Math.trunc(a.num(2));
  const near = a.length < 4 ? true : toBool(a.one(3));
  const at = lookup(m.map((row) => row[0]), want, near ? 1 : 0);
  if (at < 0) return err('#N/A');
  return col < 1 ? err(VALUE) : col > m[0].length ? err('#REF!') : m[at][col - 1];
};

const datePart = (f) => (a) => {
  const n = a.num(0);
  return n < 0 ? err('#NUM!') : f(dateOf(n), n);
};
const clock = (n) => Math.round((n - Math.floor(n)) * 86400);
function monthsAfter(n, months, end) {
  const d = dateOf(n);
  const y = d.getUTCFullYear();
  const m = d.getUTCMonth() + Math.trunc(months);
  const last = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  return serial(y, m + 1, end ? last : Math.min(d.getUTCDate(), last));
}

const cut = (f) => (a) => {
  const n = Math.trunc(a.num(1, 1));
  return n < 0 ? err(VALUE) : f(a.text(0), n);
};
const search = (exact) => (a) => {
  const what = a.text(0);
  const where = a.text(1);
  const from = Math.trunc(a.num(2, 1)) - 1;
  if (from < 0 || from > where.length) return err(VALUE);
  const at = exact ? where.slice(from).indexOf(what) : where.slice(from).search(new RegExp(escapeWild(what, '[\\s\\S]*?'), 'i'));
  return at < 0 ? err(VALUE) : at + from + 1;
};
const test = (f) => (a) => f(a.one(0));
const DAYS = '일월화수목금토';

const SUBTOTALS = { 1: 'average', 2: 'count', 3: 'counta', 4: 'max', 5: 'min', 6: 'product', 9: 'sum' };

const FUNCTIONS = {
  SUM: simple('sum'),
  AVERAGE: simple('average'),
  MIN: simple('min'),
  MAX: simple('max'),
  PRODUCT: simple('product'),
  COUNT(a) {
    let n = 0;
    for (let i = 0; i < a.length; i++) {
      const v = a.raw(i);
      if (isRef(v) || isMatrix(v)) n += a.book.matrix(v).flat().filter((x) => typeof x === 'number').length;
      else if (!isErr(toNumber(v))) n++;
    }
    return n;
  },
  COUNTA: (a) => [...a.values()].filter((v) => v !== null).length,
  COUNTBLANK: (a) => [...a.values()].filter((v) => v === null || v === '').length,
  SUBTOTAL(a) {
    const code = a.num(0);
    const how = SUBTOTALS[code % 100] ?? unsupported('SUBTOTAL');
    const found = [];
    for (let i = 1; i < a.length; i++) {
      const v = a.raw(i);
      if (isErr(v)) return v;
      if (!isRef(v)) unsupported('SUBTOTAL');
      const { sheet } = v;
      for (let r = v.r1; r <= Math.min(v.r2, sheet.lastRow); r++) {
        if (sheet.hidden.has(r) && (code > 100 || sheet.filtered)) continue;
        for (let c = v.c1; c <= Math.min(v.c2, sheet.lastCol); c++) {
          if (/\bSUBTOTAL\(/i.test(sheet.rows.get(r)?.get(c)?.formula ?? '')) continue; // 소계끼리는 두 번 더하지 않는다
          const x = a.book.cell(sheet, r, c);
          if (how === 'counta') {
            if (x !== null) found.push(x);
          } else if (isErr(x)) return x;
          else if (typeof x === 'number') found.push(x);
        }
      }
    }
    return finish(found, how === 'counta' ? 'count' : how);
  },
  SUMPRODUCT(a) {
    const flat = a.nodes.map((_, i) => a.many(i).flat());
    if (flat.some((m) => m.length !== flat[0].length)) return err(VALUE);
    return flat.flat().find(isErr) ?? total(flat[0].map((_, k) => flat.reduce((p, m) => p * (typeof m[k] === 'number' ? m[k] : 0), 1)));
  },
  SUMIF: pairIf('sum'),
  AVERAGEIF: pairIf('average'),
  SUMIFS: conditional('sum'),
  AVERAGEIFS: conditional('average'),
  MAXIFS: conditional('max'),
  MINIFS: conditional('min'),
  COUNTIF: (a) => a.matches(0).length,
  COUNTIFS: (a) => a.matches(0).length,
  ROUND: numeric((x, n = 0) => roundTo(x, n)),
  ROUNDUP: numeric((x, n = 0) => roundTo(x, n, 'up')),
  ROUNDDOWN: numeric((x, n = 0) => roundTo(x, n, 'down')),
  TRUNC: numeric((x, n = 0) => roundTo(x, n, 'down')),
  INT: numeric((x) => Math.floor(x)),
  ABS: numeric((x) => Math.abs(x)),
  SIGN: numeric((x) => Math.sign(x)),
  SQRT: numeric((x) => Math.sqrt(x)),
  POWER: numeric((x, y) => x ** y),
  EXP: numeric((x) => Math.exp(x)),
  LN: numeric((x) => Math.log(x)),
  LOG10: numeric((x) => Math.log10(x)),
  LOG: numeric((x, b = 10) => (b === 10 ? Math.log10(x) : Math.log(x) / Math.log(b))),
  PI: () => Math.PI,
  ATAN2: numeric((x, y) => (x || y ? Math.atan2(y, x) : err('#DIV/0!'))), // 엑셀은 x 가 먼저다
  MOD: numeric((x, y) => (y ? x - y * Math.floor(x / y) : err('#DIV/0!'))),
  IF(a) {
    const c = toBool(a.one(0));
    if (isErr(c)) return c;
    if (c) return a.length > 1 ? a.raw(1) : true;
    return a.length > 2 ? a.raw(2) : false;
  },
  IFS(a) {
    for (let i = 0; i + 1 < a.length; i += 2) {
      const c = toBool(a.one(i));
      if (isErr(c)) return c;
      if (c) return a.raw(i + 1);
    }
    return err('#N/A');
  },
  SWITCH(a) {
    const v = a.one(0);
    if (isErr(v)) return v;
    let i = 1;
    for (; i + 1 < a.length; i += 2) if (compare(v, a.one(i)) === 0) return a.raw(i + 1);
    return i < a.length ? a.raw(i) : err('#N/A');
  },
  CHOOSE(a) {
    const i = Math.trunc(a.num(0));
    return i >= 1 && i < a.length ? a.raw(i) : err(VALUE);
  },
  IFERROR(a) {
    const v = a.one(0);
    return isErr(v) ? a.raw(1) : v;
  },
  IFNA(a) {
    const v = a.one(0);
    return isErr(v) && v.code === '#N/A' ? a.raw(1) : v;
  },
  AND: logic((l) => l.every(Boolean)),
  OR: logic((l) => l.some(Boolean)),
  XOR: logic((l) => l.filter(Boolean).length % 2 === 1),
  NOT(a) {
    const v = toBool(a.one(0));
    return isErr(v) ? v : !v;
  },
  TRUE: () => true,
  FALSE: () => false,
  NA: () => err('#N/A'),
  ISBLANK: test((v) => v === null),
  ISERROR: test(isErr),
  ISERR: test((v) => isErr(v) && v.code !== '#N/A'),
  ISNA: test((v) => isErr(v) && v.code === '#N/A'),
  ISNUMBER: test((v) => typeof v === 'number'),
  ISTEXT: test((v) => typeof v === 'string'),
  ISNONTEXT: test((v) => typeof v !== 'string'),
  ISLOGICAL: test((v) => typeof v === 'boolean'),
  N: test((v) => (typeof v === 'number' || isErr(v) ? v : v === true ? 1 : 0)),
  T: test((v) => (typeof v === 'string' || isErr(v) ? v : '')),
  ROW: (a) => (a.length ? (a.raw(0).r1 ?? err(VALUE)) : a.ctx.r),
  COLUMN: (a) => (a.length ? (a.raw(0).c1 ?? err(VALUE)) : a.ctx.c),
  ROWS(a) {
    const v = a.raw(0);
    return isRef(v) ? v.r2 - v.r1 + 1 : a.book.matrix(v).length;
  },
  COLUMNS(a) {
    const v = a.raw(0);
    return isRef(v) ? v.c2 - v.c1 + 1 : a.book.matrix(v)[0].length;
  },
  INDEX(a) {
    const v = a.raw(0);
    if (isErr(v)) return v;
    const m = isRef(v) ? null : a.book.matrix(v);
    const h = m ? m.length : v.r2 - v.r1 + 1;
    const w = m ? m[0].length : v.c2 - v.c1 + 1;
    let r = Math.trunc(a.num(1, 0));
    let c = Math.trunc(a.num(2, 0));
    if (a.length < 3 && h === 1) [r, c] = [0, r];
    if (r < 0 || c < 0 || r > h || c > w) return err('#REF!');
    if (m) return (r ? [m[r - 1]] : m).map((row) => (c ? [row[c - 1]] : row));
    return { ...v, r1: r ? v.r1 + r - 1 : v.r1, r2: r ? v.r1 + r - 1 : v.r2, c1: c ? v.c1 + c - 1 : v.c1, c2: c ? v.c1 + c - 1 : v.c2 };
  },
  MATCH(a) {
    const at = lookup(a.many(1).flat(), a.one(0), Math.sign(a.num(2, 1)));
    return at < 0 ? err('#N/A') : at + 1;
  },
  VLOOKUP: tableLookup(false),
  HLOOKUP: tableLookup(true),
  LOOKUP(a) {
    const m = a.many(1);
    const wide = m[0].length > m.length;
    const keys = a.length > 2 ? m.flat() : wide ? m[0] : m.map((row) => row[0]);
    const values = a.length > 2 ? a.many(2).flat() : wide ? m.at(-1) : m.map((row) => row.at(-1));
    const at = lookup(keys, a.one(0), 1);
    return at < 0 ? err('#N/A') : (values[at] ?? null);
  },
  XLOOKUP(a) {
    const want = a.one(0);
    const keys = a.many(1).flat();
    const values = a.many(2);
    const mode = a.num(4, 0);
    let at = lookup(keys, want, 0);
    if (at < 0 && Math.abs(mode) === 1) {
      keys.forEach((k, i) => {
        if (k === null || isErr(k) || rank(k) !== rank(want) || compare(k, want) * mode < 0) return;
        if (at < 0 || compare(k, keys[at]) * mode < 0) at = i;
      });
    }
    if (at < 0) return a.has(3) ? a.one(3) : err('#N/A');
    return values.length === keys.length ? [values[at]] : values.map((row) => [row[at]]);
  },
  OFFSET(a) {
    const v = a.raw(0);
    if (!isRef(v)) return err(VALUE);
    const r1 = v.r1 + Math.trunc(a.num(1, 0));
    const c1 = v.c1 + Math.trunc(a.num(2, 0));
    const h = Math.trunc(a.num(3, v.r2 - v.r1 + 1));
    const w = Math.trunc(a.num(4, v.c2 - v.c1 + 1));
    return r1 < 1 || c1 < 1 || h < 1 || w < 1 ? err('#REF!') : { ...v, r1, c1, r2: r1 + h - 1, c2: c1 + w - 1 };
  },
  INDIRECT(a) {
    const node = a.book.tree(a.text(0));
    return /^(?:ref|name|table)$/.test(node.kind) ? a.book.run(node, a.ctx) : err('#REF!');
  },
  ADDRESS(a) {
    const kind = a.num(2, 1);
    const sheet = a.text(4, '');
    const prefix = !sheet ? '' : /^[\p{L}_][\p{L}\p{N}_]*$/u.test(sheet) ? `${sheet}!` : `'${sheet.replace(/'/g, "''")}'!`;
    return `${prefix}${kind === 1 || kind === 3 ? '$' : ''}${colName(a.num(1))}${kind <= 2 ? '$' : ''}${a.num(0)}`;
  },
  HYPERLINK: (a) => a.one(a.has(1) ? 1 : 0),
  TEXT(a) {
    const v = a.one(0);
    if (isErr(v)) return v;
    const n = typeof v === 'string' ? toNumber(v) : v;
    if (isErr(n) || v === '') return v;
    const day = DAYS[dateOf(Math.max(0, Number(n) || 0)).getUTCDay()];
    const format = a
      .text(1)
      .replace(/"[^"]*"|\\.|aaaa|aaa|[^\x20-\x7e"]+/gi, (m) => (/^aaaa$/i.test(m) ? `"${day}요일"` : /^aaa$/i.test(m) ? `"${day}"` : m[0] === '"' || m[0] === '\\' ? m : `"${m}"`));
    try {
      return a.book.ssf.format(format, n, { date1904: a.book.date1904 });
    } catch {
      return unsupported('TEXT');
    }
  },
  VALUE(a) {
    const v = a.one(0);
    return v === '' ? err(VALUE) : toNumber(v);
  },
  DATEVALUE: (a) => toNumber(a.text(0)),
  LEN: (a) => a.text(0).length,
  LEFT: cut((s, n) => s.slice(0, n)),
  RIGHT: cut((s, n) => (n ? s.slice(-n) : '')),
  MID(a) {
    const from = Math.trunc(a.num(1)) - 1;
    const n = Math.trunc(a.num(2));
    return from < 0 || n < 0 ? err(VALUE) : a.text(0).slice(from, from + n);
  },
  TRIM: (a) => a.text(0).replace(/ +/g, ' ').replace(/^ | $/g, ''),
  UPPER: (a) => a.text(0).toUpperCase(),
  LOWER: (a) => a.text(0).toLowerCase(),
  PROPER: (a) => a.text(0).toLowerCase().replace(/(^|[^\p{L}])(\p{L})/gu, (_, p, c) => p + c.toUpperCase()),
  CONCATENATE: (a) => a.nodes.map((_, i) => a.text(i)).join(''),
  CONCAT: (a) => [...a.values()].map((v) => (isErr(v) ? raise(v) : toText(v))).join(''),
  TEXTJOIN(a) {
    const skip = toBool(a.one(1));
    const list = [...a.values(2)].map((v) => (isErr(v) ? raise(v) : toText(v)));
    return (skip === true ? list.filter((s) => s !== '') : list).join(a.text(0));
  },
  SUBSTITUTE(a) {
    const s = a.text(0);
    const from = a.text(1);
    const to = a.text(2);
    if (!from) return s;
    if (!a.has(3)) return s.split(from).join(to);
    const parts = s.split(from);
    const n = Math.trunc(a.num(3));
    return n >= 1 && n < parts.length ? parts.slice(0, n).join(from) + to + parts.slice(n).join(from) : s;
  },
  REPLACE(a) {
    const s = a.text(0);
    const from = Math.trunc(a.num(1)) - 1;
    return s.slice(0, from) + a.text(3) + s.slice(from + Math.trunc(a.num(2)));
  },
  REPT(a) {
    const s = a.text(0);
    const n = Math.trunc(a.num(1));
    return n < 0 || n * s.length > 32767 ? err(VALUE) : s.repeat(n);
  },
  EXACT: (a) => a.text(0) === a.text(1),
  FIND: search(true),
  SEARCH: search(false),
  CHAR: (a) => String.fromCharCode(a.num(0)),
  DATE(a) {
    const n = serial(Math.trunc(a.num(0)), Math.trunc(a.num(1)), Math.trunc(a.num(2)));
    return n < 0 ? err('#NUM!') : n;
  },
  TIME: (a) => ((a.num(0) * 3600 + a.num(1) * 60 + a.num(2)) / 86400) % 1,
  TODAY: () => Math.floor(localSerial(new Date())),
  NOW: () => localSerial(new Date()),
  YEAR: datePart((d) => d.getUTCFullYear()),
  MONTH: datePart((d, n) => (n < 1 ? 1 : d.getUTCMonth() + 1)),
  DAY: datePart((d, n) => (n < 1 ? 0 : d.getUTCDate())),
  HOUR: datePart((_, n) => Math.floor(clock(n) / 3600) % 24),
  MINUTE: datePart((_, n) => Math.floor(clock(n) / 60) % 60),
  SECOND: datePart((_, n) => clock(n) % 60),
  WEEKDAY(a) {
    const day = dateOf(a.num(0)).getUTCDay(); // 일요일 0
    const type = a.num(1, 1);
    if (type === 1) return day + 1;
    if (type === 2) return ((day + 6) % 7) + 1;
    if (type === 3) return (day + 6) % 7;
    return type >= 11 && type <= 17 ? ((day - (type - 10) + 7) % 7) + 1 : err('#NUM!');
  },
  EDATE: (a) => monthsAfter(a.num(0), a.num(1)),
  EOMONTH: (a) => monthsAfter(a.num(0), a.num(1), true),
  DAYS: (a) => Math.floor(a.num(0)) - Math.floor(a.num(1)),
  DATEDIF(a) {
    const from = Math.floor(a.num(0));
    const to = Math.floor(a.num(1));
    if (from > to) return err('#NUM!');
    const [p, q] = [dateOf(from), dateOf(to)];
    const months = (q.getUTCFullYear() - p.getUTCFullYear()) * 12 + q.getUTCMonth() - p.getUTCMonth() - (q.getUTCDate() < p.getUTCDate() ? 1 : 0);
    switch (a.text(2).toUpperCase()) {
      case 'D':
        return to - from;
      case 'M':
        return months;
      case 'Y':
        return Math.floor(months / 12);
      case 'YM':
        return months % 12;
      case 'MD':
        return to - monthsAfter(from, months);
      case 'YD':
        return to - monthsAfter(from, months - (months % 12));
    }
    return err('#NUM!');
  },
  LARGE: (a) => numbersIn(a, 0).sort((x, y) => y - x)[Math.ceil(a.num(1)) - 1] ?? err('#NUM!'),
  SMALL: (a) => numbersIn(a, 0).sort((x, y) => x - y)[Math.ceil(a.num(1)) - 1] ?? err('#NUM!'),
  RANK(a) {
    const n = a.num(0);
    const list = numbersIn(a, 1);
    return list.includes(n) ? list.filter((v) => (a.num(2, 0) ? v < n : v > n)).length + 1 : err('#N/A');
  },
};
FUNCTIONS['RANK.EQ'] = FUNCTIONS.RANK;

const EACH = new Set(
  ('IF IFERROR IFNA NOT ISBLANK ISERROR ISERR ISNA ISNUMBER ISTEXT ISNONTEXT ISLOGICAL N T VALUE TEXT LEN LEFT RIGHT MID TRIM UPPER LOWER SUBSTITUTE EXACT FIND SEARCH ' +
    'ROUND ROUNDUP ROUNDDOWN TRUNC INT ABS SIGN SQRT POWER EXP LN LOG LOG10 MOD YEAR MONTH DAY HOUR MINUTE SECOND WEEKDAY DATE EDATE EOMONTH').split(' '),
);

// 함께 쓰는 수식을 다른 칸으로 옮겨 적는다 ($ 가 붙은 것은 그대로)
export function shiftFormula(text, dr, dc) {
  if (!dr && !dc) return text;
  return text.replace(/"(?:[^"]|"")*"|'(?:[^']|'')*'!|(?<![\p{L}\p{N}_.$[])(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})(?![\p{L}\p{N}_.(\]!])/gu, (m, fc, c, fr, r) =>
    c === undefined ? m : `${fc}${fc ? c : colName(Math.max(1, colNumber(c) + dc))}${fr}${fr ? r : Math.max(1, +r + dr)}`,
  );
}

// ── 파일 ──
const NO_RESULT = /<(?:\w+:)?f\b[^>]*?(?:\/>|>[^<]*<\/(?:\w+:)?f>)\s*(?!\s|<(?:\w+:)?v(?:\s[^>]*)?>[^<])/;
const CELL = /<((?:\w+:)?)c(\s[^>]*?)?(?:\/>|>([\s\S]*?)<\/\1c>)/g;

function readSheet(sheet, xml, strings) {
  sheet.filtered = /<(?:\w+:)?filterColumn\b/.test(xml);
  const shared = new Map();
  let r = 0;
  for (const m of xml.matchAll(/<(?:\w+:)?row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/(?:\w+:)?row>)/g)) {
    r = Number(attr(m[1], 'r')) || r + 1;
    if (/\shidden="(?:1|true)"/.test(m[1])) sheet.hidden.add(r);
    if (!m[2]) continue;
    const row = new Map();
    let c = 0;
    for (const [, , tag = '', inside = ''] of m[2].matchAll(CELL)) {
      const at = /^([A-Z]+)\d+$/.exec(attr(tag, 'r') ?? '');
      c = at ? colNumber(at[1]) : c + 1;
      const type = attr(tag, 't') ?? 'n';
      const raw = /<(?:\w+:)?v\b[^>]*>([^<]*)<\//.exec(inside)?.[1] || undefined;
      const f = /<(?:\w+:)?f\b([^>]*?)(?:\/>|>([^<]*)<\/)/.exec(inside);
      let value;
      if (type === 'inlineStr') value = decode([...inside.matchAll(/<(?:\w+:)?t\b[^>]*>([^<]*)</g)].map((t) => t[1]).join(''));
      else if (raw !== undefined) {
        if (type === 's') value = strings()[+raw] ?? '';
        else if (type === 'str') value = decode(raw);
        else if (type === 'b') value = raw === '1' || raw === 'true';
        else if (type === 'e') value = err(decode(raw));
        else value = type === 'd' ? toNumber(raw.slice(0, 10)) : Number(raw);
      }
      const cell = { value };
      if (f) {
        const text = decode(f[2] ?? '');
        const id = attr(f[1], 't') === 'shared' ? attr(f[1], 'si') : undefined;
        if (id !== undefined && text) shared.set(id, { text, r, c });
        const from = id !== undefined && !text ? shared.get(id) : null;
        cell.formula = from ? shiftFormula(from.text, r - from.r, c - from.c) : text;
        cell.array = attr(f[1], 't') === 'array';
        if (value === undefined) {
          if (type === 'str' && /<(?:\w+:)?v\b/.test(inside)) cell.value = ''; // 결과가 빈 글자로 저장된 칸
          else if (cell.formula) sheet.todo.push({ r, c, cell });
          else cell.value = null;
        }
      } else if (value === undefined) continue;
      row.set(c, cell);
      sheet.lastCol = Math.max(sheet.lastCol, c);
    }
    if (row.size) {
      sheet.rows.set(r, row);
      sheet.lastRow = Math.max(sheet.lastRow, r);
    }
  }
}

function writeSheet(sheet, xml) {
  const done = new Map(sheet.todo.map((t) => [`${colName(t.c)}${t.r}`, t.out]));
  return xml.replace(CELL, (whole, p, tag = '', inside = '') => {
    const out = done.get(attr(tag, 'r'));
    if (!out) return whole;
    const attrs = tag.replace(/\st=(?:"[^"]*"|'[^']*')/, '') + (out.t === 'n' ? '' : ` t="${out.t}"`);
    const rest = inside.replace(/<(?:\w+:)?v\b[^>]*?(?:\/>|>[^<]*<\/(?:\w+:)?v>)/g, '');
    const f = /<(?:\w+:)?f\b[^>]*?(?:\/>|>[^<]*<\/(?:\w+:)?f>)/.exec(rest);
    const at = f.index + f[0].length;
    return `<${p}c${attrs}>${rest.slice(0, at)}<${p}v>${encode(out.v)}</${p}v>${rest.slice(at)}</${p}c>`;
  });
}

function joinPath(base, target) {
  const out = target.startsWith('/') ? [] : base.split('/').slice(0, -1);
  for (const p of target.split('/')) {
    if (p === '..') out.pop();
    else if (p && p !== '.') out.push(p);
  }
  return out.join('/');
}
async function relations(zip, part) {
  const at = part.lastIndexOf('/');
  const xml = (await zip.file(`${part.slice(0, at)}/_rels/${part.slice(at + 1)}.rels`)?.async('string')) ?? '';
  return new Map([...xml.matchAll(/<(?:\w+:)?Relationship\s[^>]*>/g)].map(([t]) => [attr(t, 'Id'), { type: attr(t, 'Type') ?? '', path: joinPath(part, decode(attr(t, 'Target') ?? '')) }]));
}

const plainText = (xml) =>
  decode([...xml.replace(/<(?:\w+:)?rPh\b[\s\S]*?<\/(?:\w+:)?rPh>/g, '').matchAll(/<(?:\w+:)?t(?:\s[^>]*)?>([^<]*)</g)].map((t) => t[1]).join(''));

function readTable(xml, sheet) {
  const tag = /<(?:\w+:)?table\s[^>]*>/.exec(xml)?.[0] ?? '';
  const m = /^([A-Z]+)(\d+):([A-Z]+)(\d+)$/.exec(attr(tag, 'ref') ?? '');
  return (
    m && {
      name: decode(attr(tag, 'displayName') ?? attr(tag, 'name') ?? ''),
      sheet,
      c1: colNumber(m[1]),
      r1: +m[2],
      c2: colNumber(m[3]),
      r2: +m[4],
      head: Number(attr(tag, 'headerRowCount') ?? 1),
      totals: Number(attr(tag, 'totalsRowCount') ?? 0),
      columns: [...xml.matchAll(/<(?:\w+:)?tableColumn\s[^>]*>/g)].map(([t]) => decode(attr(t, 'name') ?? '').replace(/_x000a_/gi, '\n')),
    }
  );
}

/** 결과가 없는 수식 칸을 계산해 채운다. 바뀐 것이 있으면 true. */
export async function fillFormulas(zip) {
  const xmls = new Map();
  let needed = false;
  for (const { name } of zip.file(/^xl\/worksheets\/[^/]+\.xml$/)) {
    const xml = await zip.file(name).async('string');
    xmls.set(name, xml);
    needed ||= NO_RESULT.test(xml);
  }
  const main = 'xl/workbook.xml';
  const workbook = needed && (await zip.file(main)?.async('string'));
  if (!workbook) return false;

  const rels = await relations(zip, main);
  const date1904 = /<(?:\w+:)?workbookPr\b[^>]*\sdate1904="(?:1|true)"/.test(workbook);
  const sheets = [...workbook.matchAll(/<(?:\w+:)?sheet\s[^>]*>/g)].map(([t]) => ({
    name: decode(attr(t, 'name') ?? ''),
    path: rels.get(attr(t, '\\w+:id'))?.path ?? '',
    names: new Map(),
    rows: new Map(),
    hidden: new Set(),
    todo: [],
    lastRow: 1,
    lastCol: 1,
  }));
  const names = new Map();
  for (const m of workbook.matchAll(/<(?:\w+:)?definedName\b([^>]*)>([^<]*)</g)) {
    const own = attr(m[1], 'localSheetId');
    (sheets[own]?.names ?? names).set(decode(attr(m[1], 'name') ?? '').toLowerCase(), decode(m[2]));
  }

  const stringPart = [...rels.values()].find((r) => r.type.endsWith('/sharedStrings'))?.path ?? 'xl/sharedStrings.xml';
  const stringXml = (await zip.file(stringPart)?.async('string')) ?? '';
  let list;
  const strings = () => (list ??= [...stringXml.matchAll(/<(?:\w+:)?si\b[^>]*?(?:\/>|>([\s\S]*?)<\/(?:\w+:)?si>)/g)].map((m) => plainText(m[1] ?? '')));

  epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const tables = [];
  for (const s of sheets) {
    if (!xmls.has(s.path)) continue;
    readSheet(s, xmls.get(s.path), strings);
    for (const { type, path } of (await relations(zip, s.path)).values()) {
      const xml = type.endsWith('/table') && (await zip.file(path)?.async('string'));
      const table = xml && readTable(xml, s);
      if (table) tables.push(table);
    }
  }
  if (!sheets.some((s) => s.todo.length)) return false;

  const [library, { SSF }] = await Promise.all([import('@formulajs/formulajs'), import('xlsx')]);
  epoch = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30); // 기다리는 사이 다른 파일이 바꿨을 수 있다
  const book = new Book({ sheets, names, tables, date1904, library, ssf: SSF });
  for (const s of sheets) {
    for (const t of s.todo) {
      let v;
      try {
        v = book.cell(s, t.r, t.c);
      } catch (e) {
        // 모르는 함수는 빈칸으로 숨기지 않고 수식을 그대로 보여 준다
        if (!(e instanceof Unsupported)) console.warn(`${s.name}!${colName(t.c)}${t.r}`, t.cell.formula, e);
        v = `=${t.cell.formula}`;
      }
      if (isErr(v)) t.out = { t: 'e', v: v.code };
      else if (typeof v === 'boolean') t.out = { t: 'b', v: v ? '1' : '0' };
      else t.out = { t: typeof v === 'string' ? 'str' : 'n', v: String(v) };
    }
    if (s.todo.length) zip.file(s.path, writeSheet(s, xmls.get(s.path)));
  }
  return true;
}

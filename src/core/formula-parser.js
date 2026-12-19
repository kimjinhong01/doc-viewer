// 엑셀 수식 글자를 나무 모양으로 읽는다. 읽을 수 없는 것은 Unsupported 로 알린다.
export class Unsupported extends Error {}
const unsupported = (what) => {
  throw new Unsupported(what);
};

export const colNumber = (s) => [...s.toUpperCase()].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0);
export const colName = (n) => (n > 26 ? colName(Math.floor((n - 1) / 26)) : '') + String.fromCharCode(65 + ((n - 1) % 26));

const REF = String.raw`\$?[A-Za-z]{1,3}\$?\d{1,7}`;
const END = String.raw`(?![\p{L}\p{N}_.(\[!])`;
const TOKENS = new RegExp(
  [
    String.raw`(?<space>\s+)`,
    String.raw`(?<string>"(?:[^"]|"")*")`,
    String.raw`(?<error>#(?:NULL!|DIV/0!|VALUE!|REF!|NAME\?|NUM!|N/A|SPILL!|CALC!))`,
    String.raw`(?<sheet>'(?:[^']|'')+'!|[\p{L}_][\p{L}\p{N}_.]*!)`,
    `(?<area>${REF}:${REF}${END})`,
    String.raw`(?<cols>\$?[A-Za-z]{1,3}:\$?[A-Za-z]{1,3}${END})`,
    String.raw`(?<rows>\$?\d{1,7}:\$?\d{1,7}(?!\d))`,
    `(?<cell>${REF}${END})`,
    String.raw`(?<number>(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?)`,
    String.raw`(?<call>[\p{L}_][\p{L}\p{N}_.]*\()`,
    String.raw`(?<table>[\p{L}_\\][\p{L}\p{N}_.\\]*(?=\[)|(?=\[))`,
    String.raw`(?<name>[\p{L}_\\][\p{L}\p{N}_.\\?]*)`,
    String.raw`(?<op><=|>=|<>|[-+*/^&=<>%(),;{}:@])`,
  ].join('|'),
  'uy',
);

function tokenize(text) {
  const out = [];
  for (let at = 0; at < text.length; ) {
    TOKENS.lastIndex = at;
    const m = TOKENS.exec(text);
    if (!m) unsupported(text.slice(at, at + 10));
    const [type, value] = Object.entries(m.groups).find(([, v]) => v !== undefined);
    at = TOKENS.lastIndex;
    if (type === 'table') {
      // 표1[[#This Row],[금액]] — 대괄호 짝을 맞춰 통째로 읽는다
      const from = at;
      let depth = 0;
      do {
        const c = text[at++];
        if (c === undefined) unsupported('[');
        if (c === "'") at++;
        else if (c === '[') depth++;
        else if (c === ']') depth--;
      } while (depth);
      out.push({ type, value, inner: text.slice(from + 1, at - 1) });
    } else if (type !== 'space') out.push({ type, value });
  }
  return out;
}

const POWER = { '=': 1, '<>': 1, '<': 1, '>': 1, '<=': 1, '>=': 1, '&': 2, '+': 3, '-': 3, '*': 4, '/': 4, '^': 5 };
const ADDRESS = new Set(['area', 'cols', 'rows', 'cell']);

function place({ type, value }, sheet) {
  const [a, b = a] = value.replace(/\$/g, '').split(':');
  let [p, q] = [a, b].map((s) => {
    const m = /^([A-Z]*)(\d*)$/i.exec(s);
    return { c: m[1] && colNumber(m[1]), r: +m[2] };
  });
  if (type === 'cols') [p.r, q.r] = [1, 1048576];
  if (type === 'rows') [p.c, q.c] = [1, 16384];
  return { kind: 'ref', sheet, r1: Math.min(p.r, q.r), r2: Math.max(p.r, q.r), c1: Math.min(p.c, q.c), c2: Math.max(p.c, q.c) };
}

/** 수식(맨 앞 = 는 빼고)을 읽는다. error(코드) 는 #N/A 같은 값을 만드는 함수다. */
export function parseFormula(text, error) {
  const tokens = tokenize(text);
  let i = 0;
  const is = (v) => tokens[i]?.type === 'op' && tokens[i].value === v;
  const take = (v) => is(v) && !!++i;
  const need = (v) => take(v) || unsupported(text);
  const constant = (value) => ({ kind: 'value', value });
  const unquote = (s) => s.slice(1, -1).replace(/""/g, '"');

  const list = () => {
    const rows = [[]];
    for (;;) {
      const minus = take('-');
      const t = tokens[i++];
      if (t?.type === 'number') rows.at(-1).push(minus ? -Number(t.value) : Number(t.value));
      else if (t?.type === 'string') rows.at(-1).push(unquote(t.value));
      else if (t?.type === 'error') rows.at(-1).push(error(t.value));
      else if (/^(?:true|false)$/i.test(t?.value)) rows.at(-1).push(/^t/i.test(t.value));
      else unsupported(text);
      if (take('}')) return constant(rows);
      if (take(';')) rows.push([]);
      else need(',');
    }
  };

  const primary = () => {
    const t = tokens[i++];
    if (!t) unsupported(text);
    if (ADDRESS.has(t.type)) return place(t);
    switch (t.type) {
      case 'number':
        return constant(Number(t.value));
      case 'string':
        return constant(unquote(t.value));
      case 'error':
        return constant(error(t.value));
      case 'sheet': {
        const sheet = t.value.slice(0, -1).replace(/^'|'$/g, '').replace(/''/g, "'");
        const next = tokens[i++];
        if (ADDRESS.has(next?.type)) return place(next, sheet);
        if (next?.type === 'name') return { kind: 'name', name: next.value, sheet };
        return next?.type === 'error' ? constant(error(next.value)) : unsupported(text);
      }
      case 'table':
        return { kind: 'table', name: t.value, inner: t.inner };
      case 'name':
        return /^(?:true|false)$/i.test(t.value) ? constant(/^t/i.test(t.value)) : { kind: 'name', name: t.value };
      case 'call': {
        const args = [];
        if (!take(')')) {
          do args.push(is(',') || is(')') ? { ...constant(null), missing: true } : expression(0));
          while (take(','));
          need(')');
        }
        return { kind: 'call', name: t.value.slice(0, -1).toUpperCase().replace(/^(?:_XLFN\.|_XLWS\.)+/, ''), args };
      }
    }
    if (t.value === '(') {
      const e = expression(0);
      need(')');
      return e;
    }
    if (t.value === '-' || t.value === '+') return { kind: 'sign', minus: t.value === '-', of: operand() };
    if (t.value === '@') return { kind: 'single', of: operand() };
    if (t.value === '{') return list();
    return unsupported(text);
  };
  const operand = () => {
    let e = primary();
    for (;;) {
      if (take('%')) e = { kind: 'percent', of: e };
      else if (take(':')) e = { kind: 'span', a: e, b: primary() }; // A1:INDEX(…)
      else return e;
    }
  };
  const expression = (level) => {
    let left = operand();
    for (;;) {
      const t = tokens[i];
      const power = t?.type === 'op' && POWER[t.value];
      if (!power || power <= level) return left;
      i++;
      left = { kind: 'binary', op: t.value, a: left, b: expression(power) };
    }
  };

  const tree = expression(0);
  if (i < tokens.length) unsupported(text);
  return tree;
}

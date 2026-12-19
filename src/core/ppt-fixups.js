// 옛 파워포인트(.ppt)의 글 서식은 "윗단계와 다른 점"만 적혀 있다.
//  - 2단계 글머리는 1단계를, 부제(CenterBody)는 본문을 이어받는다.
// 엔진은 적힌 것만 읽어서 점이 사라지거나 가운데 정렬이 풀린다. 이어받은 값을 모두 적어 넣은 파일로 바꿔 준다.
const PF_FIELDS = [
  ['flags', 0x0000000f, 2], ['char', 0x80, 2], ['font', 0x10, 2], ['size', 0x40, 2], ['color', 0x20, 4],
  ['align', 0x800, 2], ['line', 0x1000, 2], ['before', 0x2000, 2], ['after', 0x4000, 2], ['left', 0x100, 2], ['indent', 0x400, 2],
  ['tab', 0x8000, 2], ['tabs', 0x100000, -1], ['fontAlign', 0x10000, 2], ['wrap', 0xe0000, 2], ['dir', 0x200000, 2],
];
const CF_FIELDS = [
  ['style', 0x0000ffff, 2], ['font', 0x10000, 2], ['ea', 0x200000, 2], ['ansi', 0x400000, 2], ['symbol', 0x800000, 2],
  ['size', 0x20000, 2], ['color', 0x40000, 4], ['position', 0x80000, 2],
];
// 여러 켬/끔이 한 칸에 모인 값: [칸, 마스크의 비트 → 값의 비트]
const BITS = { flags: (m) => m & 0xf, wrap: (m) => (m >> 17) & 7, style: (m) => m & 0xffff };
const KNOWN = { pf: 0x3ffdff, cf: 0xefffff };

const TYPE = { document: 0x3e8, master: 0x3f8, slide: 0x3ee, style: 0xfa3, persist: 0x1772, edit: 0xff5, textType: 0xf9f, paragraphs: 0xfa1, ruler: 0xfa6 };

function readProps(view, at, fields, known) {
  const mask = view.getUint32(at, true);
  if (mask & ~known) throw new Error('unknown text property');
  const out = { mask };
  let p = at + 4;
  for (const [name, bits, size] of fields) {
    if (!(mask & bits)) continue;
    const len = size < 0 ? 2 + 4 * view.getUint16(p, true) : size;
    out[name] = size === 2 ? view.getUint16(p, true) : new Uint8Array(view.buffer, view.byteOffset + p, len).slice();
    p += len;
  }
  return [out, p];
}

function merge(base, own, fields) {
  if (!base) return own;
  const out = { mask: base.mask | own.mask };
  for (const [name, bits] of fields) {
    if (BITS[name]) {
      const m = BITS[name](own.mask & bits);
      if (out.mask & bits) out[name] = ((base[name] ?? 0) & ~m) | ((own[name] ?? 0) & m);
    } else out[name] = own.mask & bits ? own[name] : base[name];
  }
  return out;
}

// "한글 낱말 잘림 허용"(2)을 엔진이 읽는 칸(1)에 옮겨 적는다: 1 = 낱말 유지
const cutFlag = (props) => {
  if (!(props.mask & 0x40000) || props.wrap === undefined) return props;
  return { ...props, mask: props.mask | 0x20000, wrap: (props.wrap & ~1) | (props.wrap & 2 ? 0 : 1) };
};

function writeProps(props, fields, out) {
  if (fields === PF_FIELDS) props = cutFlag(props);
  const u16 = (v) => out.push(v & 255, (v >> 8) & 255);
  u16(props.mask);
  u16(props.mask >>> 16);
  for (const [name, bits] of fields) {
    if (!(props.mask & bits)) continue;
    if (typeof props[name] === 'number') u16(props[name]);
    else out.push(...props[name]);
  }
}

function readStyle(view, at, len, kind) {
  const count = view.getUint16(at, true);
  const levels = [];
  let p = at + 2;
  for (let i = 0; i < count; i++) {
    let level = i;
    if (kind >= 5) {
      level = view.getUint16(p, true);
      p += 2;
    }
    let pf;
    let cf;
    [pf, p] = readProps(view, p, PF_FIELDS, KNOWN.pf);
    [cf, p] = readProps(view, p, CF_FIELDS, KNOWN.cf);
    if (level !== i) throw new Error('levels out of order');
    levels.push({ pf, cf });
  }
  if (p !== at + len) throw new Error('style size');
  return levels;
}

function writeStyle(levels, kind) {
  const out = [levels.length, 0];
  levels.forEach(({ pf, cf }, i) => {
    if (kind >= 5) out.push(i, 0);
    writeProps(pf, PF_FIELDS, out);
    writeProps(cf, CF_FIELDS, out);
  });
  return Uint8Array.from(out);
}

function* records(view, from, to) {
  for (let p = from; p + 8 <= to; ) {
    const head = view.getUint16(p, true);
    const len = view.getUint32(p + 4, true);
    if (p + 8 + len > to) throw new Error('record size');
    yield { at: p, body: p + 8, len, end: p + 8 + len, type: view.getUint16(p + 2, true), inst: head >> 4, box: (head & 15) === 15 };
    p += 8 + len;
  }
}

const join = (base, levels) => {
  const out = [];
  levels.forEach((own, i) => {
    const from = base ? base[Math.min(i, base.length - 1)] : out[i - 1];
    out.push({ pf: merge(from?.pf, own.pf, PF_FIELDS), cf: merge(from?.cf, own.cf, CF_FIELDS) });
  });
  return out;
};

// 제목(6)은 제목(0)을, 부제·반쪽 본문(5, 7, 8)은 본문(1)을 이어받는다.
const PARENT = { 5: 1, 6: 0, 7: 1, 8: 1 };

const atom = (type, data) => {
  const out = new Uint8Array(8 + data.length);
  const v = new DataView(out.buffer);
  v.setUint16(2, type, true);
  v.setUint32(4, data.length, true);
  out.set(data, 8);
  return out;
};

const MARGINS = 0x100 | 0x400 | 0x8000 | 0x100000; // 문단이 아니라 눈금자에 적는 값
const without = (props, bits) => ({ ...props, mask: props.mask & ~bits });

// 부제·반쪽 본문의 글: 마스터가 그 자리에만 준 서식(가운데 정렬, 점 없음 …)을 글에 직접 적는다.
function* spellOut(view, list, styles) {
  for (let i = 0; i < list.length; i++) {
    const kind = list[i].type === TYPE.textType && view.getUint32(list[i].body, true);
    const own = kind >= 5 && kind <= 8 && kind !== 6 && styles.get(kind)?.levels;
    if (!own) continue;
    let end = i + 1;
    while (end < list.length && ![TYPE.textType, 0x3f3].includes(list[end].type)) end++;
    const mine = list.slice(i + 1, end);
    const text = mine.find((r) => r.type === 0xfa0 || r.type === 0xfa8);
    if (!text) continue;
    const chars = (text.type === 0xfa0 ? text.len / 2 : text.len) + 1;
    const old = mine.find((r) => r.type === TYPE.paragraphs);
    const paras = [];
    const runs = [];
    if (old) {
      let p = old.body;
      for (let n = 0; n < chars; ) {
        const count = view.getUint32(p, true);
        const level = view.getUint16(p + 4, true);
        let pf;
        [pf, p] = readProps(view, p + 6, PF_FIELDS, KNOWN.pf);
        paras.push({ count, level, pf });
        if (!count) throw new Error('empty run');
        n += count;
      }
      for (let n = 0; n < chars && p < old.end; ) {
        const count = view.getUint32(p, true);
        let cf;
        [cf, p] = readProps(view, p + 4, CF_FIELDS, KNOWN.cf);
        runs.push({ count, cf });
        if (!count) throw new Error('empty run');
        n += count;
      }
      if (p !== old.end) throw new Error('run size');
    } else {
      paras.push({ count: chars, level: 0, pf: { mask: 0 } });
      runs.push({ count: chars, cf: { mask: 0 } });
    }
    const levels = new Set(paras.map((x) => x.level));
    const out = [];
    const u32 = (v) => out.push(v & 255, (v >> 8) & 255, (v >> 16) & 255, (v >>> 24) & 255);
    for (const { count, level, pf } of paras) {
      u32(count);
      out.push(level, 0);
      writeProps(merge(without(own[level]?.pf ?? { mask: 0 }, MARGINS), pf, PF_FIELDS), PF_FIELDS, out);
    }
    const letters = levels.size === 1 ? own[[...levels][0]]?.cf : null;
    for (const { count, cf } of runs) {
      u32(count);
      writeProps(letters ? merge(letters, cf, CF_FIELDS) : cf, CF_FIELDS, out);
    }
    if (old) yield { from: old.body, to: old.end, record: old.at, data: Uint8Array.from(out) };
    const extra = old ? [] : [...atom(TYPE.paragraphs, Uint8Array.from(out))];
    if (!mine.some((r) => r.type === TYPE.ruler)) {
      let flags = 0;
      const data = [];
      for (const level of [...levels].sort()) {
        const pf = own[level]?.pf;
        for (const [name, bit, shift] of [['left', 0x100, 3], ['indent', 0x400, 8]]) {
          if (!pf || !(pf.mask & bit) || level > 4) continue;
          flags |= 1 << (shift + level);
          data.push(pf[name] & 255, pf[name] >> 8);
        }
      }
      if (flags) extra.push(...atom(TYPE.ruler, Uint8Array.from([flags & 255, flags >> 8, 0, 0, ...data])));
    }
    const last = old ?? text;
    if (extra.length) yield { from: last.end, to: last.end, record: -1, data: Uint8Array.from(extra) };
  }
}

// 저장할 때마다 덧붙는 목록을 차례로 읽어 "번호 → 지금 위치"를 만든다.
function persistMap(view) {
  const map = new Map();
  for (const r of records(view, 0, view.byteLength)) {
    if (r.type !== TYPE.persist) continue;
    for (let k = r.body; k < r.end; ) {
      const head = view.getUint32(k, true);
      const n = head >>> 20;
      for (let i = 0; i < n; i++) map.set((head & 0xfffff) + i, view.getUint32(k + 4 + i * 4, true));
      k += 4 + n * 4;
    }
  }
  return map;
}

/** 파워포인트 문서 스트림에서 바꿀 자리를 모은다: [{ from, to, data }] */
function plan(view) {
  const edits = [];
  const where = persistMap(view);
  const top = new Map([...records(view, 0, view.byteLength)].map((r) => [r.at, r]));
  const styles = new Map(); // 마스터 위치 → 자리별 서식
  for (const master of records(view, 0, view.byteLength)) {
    if (master.type !== TYPE.master || !master.box) continue;
    const found = new Map();
    for (const r of records(view, master.body, master.end)) if (r.type === TYPE.style) found.set(r.inst, { r, levels: readStyle(view, r.body, r.len, r.inst) });
    styles.set(master.at, found);
    const done = new Map();
    for (const inst of [...found.keys()].sort((a, b) => a - b)) {
      const { r, levels } = found.get(inst);
      const full = join(done.get(PARENT[inst]), levels);
      done.set(inst, full);
      edits.push({ from: r.body, to: r.end, record: r.at, data: writeStyle(full, inst) });
    }
  }
  const document = [...top.values()].filter((r) => r.type === TYPE.document).at(-1);
  if (!document) return edits;
  const lists = [...records(view, document.body, document.end)].filter((r) => r.type === 0xff0).map((r) => ({ inst: r.inst, items: [...records(view, r.body, r.end)] }));
  const masters = new Map(); // 마스터 번호 → 위치
  for (const r of lists.find((l) => l.inst === 1)?.items ?? []) if (r.type === 0x3f3) masters.set(view.getUint32(r.body + 12, true), where.get(view.getUint32(r.body, true)));
  let mine = null;
  const outline = [];
  for (const r of lists.find((l) => l.inst === 0)?.items ?? []) {
    if (r.type === 0x3f3) {
      const slide = top.get(where.get(view.getUint32(r.body, true)));
      const info = slide && [...records(view, slide.body, slide.end)].find((x) => x.type === 0x3ef);
      mine = info ? styles.get(masters.get(view.getUint32(info.body + 12, true))) : null;
      outline.push({ styles: mine, items: [] });
      if (!mine) continue;
      const dig = (from, to) => {
        const items = [...records(view, from, to)];
        edits.push(...spellOut(view, items, mine));
        for (const x of items) if (x.box) dig(x.body, x.end);
      };
      for (const x of records(view, slide.body, slide.end)) if (x.type === 0x40c) dig(x.body, x.end);
    } else outline.at(-1)?.items.push(r);
  }
  for (const o of outline) if (o.styles) edits.push(...spellOut(view, o.items, o.styles));
  return edits;
}

/** 길이가 달라진 자리를 반영해 스트림을 새로 짜고, 옛 위치 → 새 위치 함수를 돌려준다. */
function rebuild(bytes, view, edits) {
  edits.sort((a, b) => a.from - b.from || a.to - b.to);
  const move = (p) => edits.reduce((s, e) => (e.to <= p ? s + e.data.length - (e.to - e.from) : s), p);
  const out = new Uint8Array(bytes.length + edits.reduce((s, e) => s + e.data.length - (e.to - e.from), 0));
  let p = 0;
  let q = 0;
  for (const e of edits) {
    out.set(bytes.subarray(p, e.from), q);
    q += e.from - p;
    out.set(e.data, q);
    q += e.data.length;
    p = e.to;
  }
  out.set(bytes.subarray(p), q);
  const to = new DataView(out.buffer);
  const visit = (from, end) => {
    for (const r of records(view, from, end)) {
      const inner = edits.filter((e) => e.from >= r.body && e.to <= r.end && (r.box || e.record === r.at));
      if (inner.length) to.setUint32(move(r.at) + 4, r.len + inner.reduce((s, e) => s + e.data.length - (e.to - e.from), 0), true);
      if (r.box && inner.some((e) => e.record !== r.at)) visit(r.body, r.end);
      if (r.type === TYPE.persist) {
        for (let k = r.body; k < r.end; ) {
          const n = view.getUint32(k, true) >>> 20;
          for (let i = 1; i <= n; i++) to.setUint32(move(k) + i * 4, move(view.getUint32(k + i * 4, true)), true);
          k += 4 + n * 4;
        }
      } else if (r.type === TYPE.edit) {
        for (const field of [8, 12]) {
          const old = view.getUint32(r.body + field, true);
          if (old) to.setUint32(move(r.body) + field, move(old), true);
        }
      }
    }
  };
  visit(0, bytes.length);
  return { out, move };
}

/** 고칠 것이 없거나 구조가 낯설면 받은 bytes 를 그대로 돌려준다. */
export async function fixPpt(bytes) {
  if (bytes[0] !== 0xd0 || bytes[1] !== 0xcf) return bytes;
  try {
    const CFB = await import('cfb');
    const cfb = CFB.read(bytes, { type: 'array' });
    const doc = CFB.find(cfb, 'PowerPoint Document');
    const user = CFB.find(cfb, 'Current User');
    if (!doc || !user) return bytes;
    const stream = Uint8Array.from(doc.content);
    const view = new DataView(stream.buffer);
    const edits = plan(view);
    if (!edits.length) return bytes;
    const { out, move } = rebuild(stream, view, edits);
    const current = Uint8Array.from(user.content);
    const cv = new DataView(current.buffer);
    cv.setUint32(16, move(cv.getUint32(16, true)), true);
    doc.content = out;
    doc.size = out.length;
    user.content = current;
    return Uint8Array.from(CFB.write(cfb, { type: 'array' }));
  } catch (err) {
    console.warn('ppt fixups skipped', err);
    return bytes;
  }
}

// 머리말에 "지금 쪽의 장 제목"을 보여 주는 STYLEREF 필드.
// 엔진은 이 필드를 몰라 저장할 때의 글을 모든 쪽에 똑같이 쓴다. 쪽마다 다시 계산되는 쪽 번호 필드로 바꿔 두고,
// 한 번 배치해 제목이 몇 쪽에 있는지 알아낸 다음, 그 쪽의 제목을 돌려준다. (vite.config.js 의 FIELD_FIXES 가 docField 를 부른다.)
const W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const tables = new Map();
let serial = 0;

const NUMBERED = /\\(?:n|r|w|p|s|t)\b/i; // 제목 글이 아니라 번호·위치를 묻는 필드는 저장된 값을 그대로 둔다

/** 엔진이 쪽 번호 필드를 그릴 때 부른다. undefined 면 엔진이 하던 대로 한다. */
globalThis.docField = (instruction, page, number) => {
  const mark = /STYLEREF_(\d+)_(\d+)/.exec(instruction);
  if (mark) return tables.get(Number(mark[1]))?.value(Number(mark[2]), page);
  // PAGE \# "00" 같은 숫자 모양
  const picture = /\\#\s*"?([0#]+)"?/.exec(instruction)?.[1];
  if (!picture || !Number.isFinite(number)) return undefined;
  const digits = picture.includes('0') ? picture.length - picture.indexOf('0') : 1;
  return String(number).padStart(digits, '0');
};

const attr = (el, name) => el.getAttributeNS(W, name) ?? el.getAttribute(`w:${name}`);
const all = (el, name) => [...el.getElementsByTagNameNS(W, name)];
// 글상자가 매달린 문단에서는 글상자 속 글을 뺀다
const ownerOf = (el) => {
  while (el && el.localName !== 'p') el = el.parentNode;
  return el;
};
const parse = (xml) => new DOMParser().parseFromString(xml.replace(/^\ufeff/, ''), 'application/xml');

// 필드 안의 스타일 이름. 한국어 워드의 "제목 1" 은 파일 안에서 "heading 1" 이다.
function styleName(instr) {
  const m = /STYLEREF\s+(?:["“”]([^"“”]+)["“”]|(\S+))/i.exec(instr);
  const name = (m?.[1] ?? m?.[2] ?? '').trim().toLowerCase();
  const heading = /^(?:제목|heading)?\s*([1-9])$/.exec(name);
  return heading ? `heading ${heading[1]}` : name === '제목' ? 'title' : name === '부제' ? 'subtitle' : name;
}

function replaceFields(xml, refs, id) {
  if (!/STYLEREF/i.test(xml)) return xml;
  const doc = parse(xml);
  const fields = []; // { runs, instr }
  for (const p of all(doc, 'p')) {
    let open = null;
    let depth = 0;
    for (const r of all(p, 'r')) {
      const type = all(r, 'fldChar')[0] && attr(all(r, 'fldChar')[0], 'fldCharType');
      if (type === 'begin' && depth++ === 0) open = { p, runs: [], instr: '', result: null, shown: false };
      if (!open) continue;
      open.runs.push(r);
      for (const t of all(r, 'instrText')) open.instr += t.textContent;
      if (type === 'separate' && depth === 1) open.shown = true;
      if (open.shown && all(r, 't').length) open.result ??= r;
      if (type === 'end' && --depth === 0) {
        fields.push(open);
        open = null;
      }
    }
  }
  const make = (instr, rPr, saved) => {
    refs.push({ style: styleName(instr), last: /\\l\b/i.test(instr), saved });
    const run = (child) => {
      const r = doc.createElementNS(W, 'w:r');
      if (rPr) r.append(rPr.cloneNode(true));
      r.append(child);
      return r;
    };
    const el = (name, value, attrs = {}) => {
      const e = doc.createElementNS(W, `w:${name}`);
      for (const [k, v] of Object.entries(attrs)) e.setAttributeNS(W, `w:${k}`, v);
      if (value) e.textContent = value;
      return e;
    };
    return [
      run(el('fldChar', '', { fldCharType: 'begin' })),
      run(el('instrText', ` PAGE \\* STYLEREF_${id}_${refs.length - 1} `)),
      run(el('fldChar', '', { fldCharType: 'separate' })),
      run(el('t', saved || ' ')),
      run(el('fldChar', '', { fldCharType: 'end' })),
    ];
  };
  let count = 0;
  for (const f of fields) {
    if (!/STYLEREF/i.test(f.instr) || NUMBERED.test(f.instr)) continue;
    const shown = f.runs.filter((r, i) => i >= f.runs.indexOf(f.result ?? f.runs.at(-1)));
    const saved = shown.flatMap((r) => all(r, 't')).map((t) => t.textContent).join('');
    const rPr = all(f.result ?? f.runs[0], 'rPr')[0];
    f.runs[0].before(...make(f.instr, rPr, saved));
    for (const r of f.runs) r.remove();
    count++;
  }
  for (const f of all(doc, 'fldSimple')) {
    const instr = attr(f, 'instr') ?? '';
    if (!/STYLEREF/i.test(instr) || NUMBERED.test(instr)) continue;
    const saved = all(f, 't').map((t) => t.textContent).join('');
    f.replaceWith(...make(instr, all(f, 'rPr')[0], saved));
    count++;
  }
  return count ? new XMLSerializer().serializeToString(doc) : xml;
}

/** 머리말·꼬리말의 STYLEREF 를 바꾼다. 하나도 없으면 null. */
export async function markStyleRefs(zip, styles, body) {
  const refs = [];
  const id = ++serial;
  const parts = Object.keys(zip.files).filter((n) => /^word\/(header|footer)\d*\.xml$/.test(n));
  let wanted = false;
  for (const name of parts) {
    const xml = await zip.file(name).async('string');
    const next = replaceFields(xml, refs, id);
    if (next !== xml) {
      zip.file(name, next);
      wanted = true;
    }
  }
  if (!wanted) return null;
  // 스타일마다 그 스타일을 쓴 문단의 글을 차례로
  const ids = new Map(all(parse(styles), 'style').map((s) => [attr(s, 'styleId'), (all(s, 'name')[0] ? attr(all(s, 'name')[0], 'val') : '').toLowerCase()]));
  const list = [];
  for (const p of all(parse(body), 'p')) {
    const style = all(p, 'pStyle')[0];
    const sid = style && attr(style, 'val');
    const name = ids.get(sid);
    const text = all(p, 't').filter((t) => ownerOf(t) === p).map((t) => t.textContent).join('').trim();
    if (text && refs.some((r) => r.style === name || r.style === sid?.toLowerCase())) list.push({ name, sid: sid.toLowerCase(), text, page: -1 });
  }
  return { id, refs, list };
}

/** 첫 배치 결과로 제목이 놓인 쪽을 찾아, 쪽마다 보여 줄 글을 정한다. */
export async function resolveStyleRefs(marks, doc) {
  const squash = (s) => s.replace(/\s+/g, '');
  let next = 0;
  for (let i = 0; i < doc.pageCount && next < marks.list.length; i++) {
    const paragraphs = new Map();
    for (const run of await doc.collectPageRuns(i)) {
      if (run.source?.story !== 'body') continue;
      const key = run.source.path.join('.');
      paragraphs.set(key, (paragraphs.get(key) ?? '') + run.text);
    }
    for (const text of paragraphs.values()) {
      const t = squash(text);
      // 배치되지 않은 제목(숨은 글 등)은 건너뛰고 맞는 다음 제목을 찾는다
      const at = marks.list.findIndex((h, n) => n >= next && t && t.endsWith(squash(h.text)) && t.length < squash(h.text).length + 12);
      if (at < 0) continue;
      marks.list[at].page = i;
      next = at + 1;
    }
  }
  const found = marks.list.filter((h) => h.page >= 0);
  tables.set(marks.id, {
    value(n, page) {
      const ref = marks.refs[n];
      const mine = found.filter((h) => h.name === ref.style || h.sid === ref.style);
      const here = mine.filter((h) => h.page === page);
      const pick = here.length ? (ref.last ? here.at(-1) : here[0]) : (mine.filter((h) => h.page < page).at(-1) ?? mine[0]);
      return pick?.text ?? ref.saved;
    },
  });
  return () => tables.delete(marks.id);
}

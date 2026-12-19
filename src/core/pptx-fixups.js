import { fixCharts } from './chart-fixups.js';
import { drawSmartArt } from './smartart-draw.js';

// 파워포인트 파일을 화면에 그리기 전에, 엔진이 이어받지 못하는 설정을 슬라이드 쪽에 직접 적어 준다.
const child = (el, name) => [...(el?.children ?? [])].find((c) => c.localName === name) ?? null;
const serialize = (el) => new XMLSerializer().serializeToString(el);

// 레이아웃의 자리 이름 → 마스터의 자리 이름
const PARENT = { ctrTitle: 'title', subTitle: 'body' };
const ATTRS = ['vert', 'anchor', 'anchorCtr', 'lIns', 'tIns', 'rIns', 'bIns', 'wrap'];

const parse = (xml) => new DOMParser().parseFromString(xml.replace(/^\ufeff/, ''), 'application/xml');

function placeholders(doc) {
  return [...doc.getElementsByTagNameNS('*', 'sp')].flatMap((sp) => {
    const ph = child(child(child(sp, 'nvSpPr'), 'nvPr'), 'ph');
    return ph ? [{ sp, type: ph.getAttribute('type') ?? 'obj', idx: ph.getAttribute('idx') ?? '0' }] : [];
  });
}

const bodyPr = (sp) => child(child(sp, 'txBody'), 'bodyPr');

// 제목 슬라이드의 제목(ctrTitle)은 마스터의 제목(title) 설정을 이어받는다. 엔진은 이름이 달라 못 찾는다.
function inheritBody(layout, master) {
  let changed = false;
  const parents = placeholders(master);
  for (const { sp, type } of placeholders(layout)) {
    const from = PARENT[type] && bodyPr(parents.find((p) => p.type === PARENT[type])?.sp);
    const to = bodyPr(sp);
    if (!from || !to) continue;
    for (const name of ATTRS) {
      if (to.hasAttribute(name) || !from.hasAttribute(name)) continue;
      to.setAttribute(name, from.getAttribute(name));
      changed = true;
    }
  }
  return changed;
}

// 레이아웃의 자리에 걸린 도형 스타일(채우기·글자색)을 슬라이드의 자리에도 적는다.
function inheritStyle(slide, layout) {
  let changed = false;
  const parents = placeholders(layout).filter((p) => child(p.sp, 'style'));
  if (!parents.length) return false;
  for (const { sp, type, idx } of placeholders(slide)) {
    if (child(sp, 'style')) continue;
    const parent = parents.find((p) => p.idx === idx && idx !== '0') ?? parents.find((p) => p.type === type && p.idx === idx);
    if (!parent) continue;
    const body = child(sp, 'txBody');
    sp.insertBefore(slide.importNode(child(parent.sp, 'style'), true), body);
    // 도형 스타일은 레이아웃에 직접 적힌 선·채우기·효과보다 약하다. 순서가 뒤바뀌지 않게 같이 적는다.
    const own = child(sp, 'spPr');
    for (const el of child(parent.sp, 'spPr')?.children ?? []) {
      if (!own || !/^(?:ln|noFill|solidFill|gradFill|pattFill|effectLst)$/.test(el.localName) || child(own, el.localName)) continue;
      if (/Fill$/.test(el.localName) && [...own.children].some((c) => /Fill$/.test(c.localName))) continue;
      const rank = (n) => ['xfrm', 'custGeom', 'prstGeom', 'noFill', 'solidFill', 'gradFill', 'blipFill', 'pattFill', 'grpFill', 'ln', 'effectLst'].indexOf(n.localName);
      const next = [...own.children].find((c) => rank(c) > rank(el) || rank(c) < 0);
      own.insertBefore(slide.importNode(el, true), next ?? null);
    }
    changed = true;
  }
  return changed;
}

// 스마트아트에서 도형은 눕히고 글은 바로 세운 경우(세로 상자 목록 등). 엔진은 글도 같이 눕히므로 글만 따로 떼어 얹는다.
function uprightText(drawing) {
  let changed = false;
  for (const sp of [...drawing.getElementsByTagNameNS('*', 'sp')]) {
    const frame = child(sp, 'txXfrm');
    const own = child(child(sp, 'spPr'), 'xfrm');
    const body = child(sp, 'txBody');
    const turn = Number(frame?.getAttribute('rot') ?? 0);
    if (!turn || !own || !body?.textContent.trim()) continue;
    const text = sp.cloneNode(true);
    const spPr = child(text, 'spPr');
    const make = (name, attrs = {}) => {
      const el = drawing.createElementNS(own.namespaceURI, `a:${name}`);
      for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
      return el;
    };
    const total = (((Number(own.getAttribute('rot') ?? 0) + turn) % 21600000) + 21600000) % 21600000;
    const xfrm = make('xfrm', total ? { rot: total } : {});
    for (const c of frame.children) xfrm.append(c.cloneNode(true));
    const geom = make('prstGeom', { prst: 'rect' });
    geom.append(make('avLst'));
    const line = make('ln');
    line.append(make('noFill'));
    spPr.replaceChildren(xfrm, geom, make('noFill'), line, make('effectLst'));
    child(text, 'txXfrm').removeAttribute('rot');
    body.replaceChildren(...[...body.children].filter((c) => c.localName !== 'p'), make('p'));
    sp.after(text);
    changed = true;
  }
  return changed;
}

// 한글을 낱말 단위로 넘길지는 latinLnBrk 가 정한다(없으면 낱말 유지). 엔진은 이 값을 버리고,
// 파워포인트가 한글에 쓰지 않는 eaLnBrk 만 전해 주므로 그 자리에 옮겨 적는다(true = 낱말 유지).
const lineBreaks = (xml) =>
  xml.replace(/<a:(?:pPr|lvl\dpPr|defPPr)\b[^>]*>/g, (tag) => {
    const cut = /\slatinLnBrk="([^"]*)"/.exec(tag)?.[1];
    if (!cut && !/\seaLnBrk=/.test(tag)) return tag;
    const bare = tag.replace(/\seaLnBrk="[^"]*"/, '');
    return cut ? bare.replace(/(\/?>)$/, ` eaLnBrk="${/^(?:1|true|on)$/.test(cut) ? 0 : 1}"$1`) : bare;
  });

// 글 상자와 표는 발표 전체의 기본 글 설정을 이어받는데, 엔진은 이 값을 거기까지 전하지 않는다.
const breakInBoxes = (xml) =>
  xml.replace(/<p:sp>[\s\S]*?<\/p:sp>|<a:tbl>[\s\S]*?<\/a:tbl>/g, (box) => {
    if (/<p:ph\b/.test(box) || /<a:lvl1pPr\b[^>]*\seaLnBrk=/.test(box)) return box;
    return box.replace(/<a:p>(?:\s*<a:pPr\b([^>]*?)(\/?)>)?/g, (p, attrs, end) => {
      if (attrs === undefined) return '<a:p><a:pPr eaLnBrk="0"/>';
      return /\seaLnBrk=/.test(attrs) ? p : `<a:p><a:pPr${attrs} eaLnBrk="0"${end}>`;
    });
  });

const relTarget = async (zip, part, kind) => {
  const rels = (await zip.file(part.replace(/([^/]+)$/, '_rels/$1.rels'))?.async('string')) ?? '';
  const tag = [...rels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => m[0]).find((r) => new RegExp(`relationships/${kind}"`).test(r));
  const target = tag?.match(/Target="([^"]*)"/)?.[1];
  if (!target) return null;
  return target.startsWith('/') ? target.slice(1) : `${part.replace(/[^/]+$/, '')}${target}`.replace(/[^/]+\/\.\.\//g, '');
};

/** 고칠 것이 없으면 받은 bytes 를 그대로 돌려준다. */
export async function fixPptx(bytes) {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes.length > 300e6) return bytes;
  try {
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(bytes);
    if (!zip.file('ppt/presentation.xml')) return bytes;
    const docs = new Map();
    const read = async (name) => {
      if (!docs.has(name)) {
        const xml = await zip.file(name)?.async('string');
        docs.set(name, xml ? parse(xml) : null);
      }
      return docs.get(name);
    };
    const dirty = new Set();
    for (const { name } of zip.file(/^ppt\/slideLayouts\/[^/]+\.xml$/)) {
      const xml = await zip.file(name).async('string');
      if (!/type="(?:ctrTitle|subTitle)"/.test(xml)) continue;
      const master = await relTarget(zip, name, 'slideMaster');
      if (master && (await read(master)) && inheritBody(await read(name), await read(master))) dirty.add(name);
    }
    for (const { name } of zip.file(/^ppt\/diagrams\/drawing[^/]*\.xml$/)) {
      if (/txXfrm[^>]* rot="/.test(await zip.file(name).async('string')) && uprightText(await read(name))) dirty.add(name);
    }
    let drawn = false;
    for (const { name } of zip.file(/^ppt\/slides\/[^/]+\.xml$/)) {
      if (zip.file(/^ppt\/diagrams\/data/).length) drawn = (await drawSmartArt(zip, name, await zip.file(name).async('string'))) || drawn;
      const layout = await relTarget(zip, name, 'slideLayout');
      const xml = layout && (await zip.file(layout)?.async('string'));
      if (!xml || !/<p:style>/.test(xml)) continue;
      if (inheritStyle(await read(name), await read(layout))) dirty.add(name);
    }
    const defaults = lineBreaks((await zip.file('ppt/presentation.xml').async('string')).match(/<p:defaultTextStyle>[\s\S]*?<\/p:defaultTextStyle>/)?.[0] ?? '');
    const cutBoxes = /<a:lvl1pPr\b[^>]*\seaLnBrk="0"/.test(defaults);
    let changed = (await fixCharts(zip)) || drawn;
    for (const { name } of zip.file(/^ppt\/(?:presentation\.xml|(?:slides|slideLayouts|slideMasters)\/[^/]+\.xml|diagrams\/drawing[^/]*\.xml)$/)) {
      const xml = dirty.has(name) ? serialize(docs.get(name)) : await zip.file(name).async('string');
      let fixed = lineBreaks(xml);
      if (cutBoxes && /^ppt\/slide/.test(name)) fixed = breakInBoxes(fixed);
      if (fixed === xml && !dirty.has(name)) continue;
      zip.file(name, fixed);
      changed = true;
    }
    if (!changed) return bytes;
    return await zip.generateAsync({ type: 'uint8array' });
  } catch (err) {
    console.warn('pptx fixups skipped', err);
    return bytes;
  }
}

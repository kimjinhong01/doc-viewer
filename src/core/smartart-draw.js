import { colorOf, themeColors, toHex, toHsl } from './smartart.js';

// 2007 버전 오피스가 만든 스마트아트에는 "마지막으로 그린 모양"이 들어 있지 않다. 엔진은 글자만 줄줄이 적는다.
// 내용(상자 글과 위아래 관계)과 종류를 읽어, 오피스와 비슷한 모양을 만들어 파일에 넣어 준다.
const DSP = 'http://schemas.microsoft.com/office/drawing/2008/diagram';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
const REL_DRAWING = 'http://schemas.microsoft.com/office/2007/relationships/diagramDrawing';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const kid = (el, name) => [...(el?.children ?? [])].find((c) => c.localName === name) ?? null;
const all = (el, name) => [...(el?.getElementsByTagNameNS('*', name) ?? [])];
const parse = (xml) => new DOMParser().parseFromString(xml.replace(/^\ufeff/, ''), 'application/xml');

// 내용 파일 → 나무 구조
function readTree(data) {
  const nodes = new Map();
  let root = null;
  for (const pt of all(kid(data.documentElement, 'ptLst'), 'pt')) {
    const type = pt.getAttribute('type') ?? 'node';
    if (!/^(?:doc|node|asst)$/.test(type)) continue;
    const lines = all(kid(pt, 't'), 'p').map((p) => all(p, 't').map((t) => t.textContent).join('')).filter((s) => s.trim());
    const node = { lines, children: [], bold: all(pt, 'rPr').some((r) => /^(?:1|true)$/.test(r.getAttribute('b') ?? '')) };
    nodes.set(pt.getAttribute('modelId'), node);
    if (type === 'doc') root = node;
  }
  const links = all(kid(data.documentElement, 'cxnLst'), 'cxn').filter((c) => /^(?:|parOf)$/.test(c.getAttribute('type') ?? ''));
  links.sort((a, b) => a.getAttribute('srcOrd') - b.getAttribute('srcOrd'));
  for (const c of links) {
    const to = nodes.get(c.getAttribute('destId'));
    if (to) nodes.get(c.getAttribute('srcId'))?.children.push(to);
  }
  return root;
}

const em = (s) => [...s].reduce((w, ch) => w + (/[\u1100-\u11ff\u2e80-\ud7ff\uf900-\ufaff\uff00-\uff60]/.test(ch) ? 1 : /[mwMW@]/.test(ch) ? 0.9 : 0.58), 0);

// 낱말 단위로 줄을 나눈다. 한 낱말이 폭을 넘으면 null.
function wrap(line, width) {
  const rows = [];
  for (const word of line.split(/\s+/).filter(Boolean)) {
    if (em(word) > width) return null;
    if (rows.length && em(`${rows.at(-1)} ${word}`) <= width) rows[rows.length - 1] += ` ${word}`;
    else rows.push(word);
  }
  return rows.length ? rows : [''];
}

const inside = (box, size) => ((box.w * (box.inner ? box.inner : box.ellipse ? 0.6 : box.geom === 'chevron' ? 0.5 : box.plain ? 0.92 : 0.8)) / 12700) / size;

// 상자 안에 글이 들어가는 가장 큰 글자 크기(pt). 조금만 줄여서 한 줄에 들어가면 줄을 나누지 않는다.
function fitSize(box, leading) {
  const height = (box.h * (box.ellipse ? 0.62 : 0.84)) / 12700;
  let wrapped = 0;
  for (let size = 65; size > 5; size -= 1) {
    const rows = box.lines.map((l) => wrap(l, inside(box, size)));
    if (!rows.every(Boolean) || rows.flat().length * size * leading > height) continue;
    if (rows.every((r) => r.length === 1)) return size;
    wrapped ||= size;
    if (size < wrapped * 0.6) return wrapped;
  }
  return wrapped || 5;
}

const bulleted = (node) => [...node.lines, ...node.children.flatMap((c) => bulleted(c).map((l) => `• ${l.replace(/^(?:• )+/, '')}`))];

function arrange(root, kind, id, W, H) {
  const boxes = [];
  const top = root.children;
  const n = top.length;
  const box = (x, y, w, h, node, o = {}) => boxes.push({ x, y, w, h, lines: node ? (o.alone ? node.lines : bulleted(node)) : [], bold: node?.bold, level: 1, index: 0, geom: 'rect', ...o });

  const hub = n === 1 ? top[0] : null; // 가운데 하나와 그 둘레
  if (hub?.children.length === 4 && /matrix/.test(id)) {
    const g = W * 0.006;
    hub.children.forEach((c, i) => box((i % 2) * (W / 2 + g), Math.floor(i / 2) * (H / 2 + g), W / 2 - g, H / 2 - g, c, { level: 2, geom: 'rect' }));
    box(W * 0.35, H * 0.375, W * 0.3, H * 0.25, hub, { alone: true, geom: 'roundRect', pale: true, dark: true });
  } else if (hub?.children.length > 1 && (/radial/.test(id) || kind === 'cycle')) {
    const m = hub.children.length;
    const d = Math.min(W, H) / Math.max(3.2, 1.2 + 1.3 / Math.sin(Math.PI / m));
    const r = (Math.min(W, H) - d) / 2;
    const line = d * 0.03;
    hub.children.forEach((c, i) => {
      const t = (2 * Math.PI * i) / m;
      const [x, y] = [W / 2 + r * Math.sin(t), H / 2 - r * Math.cos(t)];
      box((W / 2 + x) / 2 - (r - d) / 2, (H / 2 + y) / 2 - line / 2, r - d, line, null, { wire: true, rot: (360 * i) / m - 90 });
      box(x - d / 2, y - d / 2, d, d, c, { geom: 'ellipse', ellipse: true });
    });
    box((W - d) / 2, (H - d) / 2, d, d, hub, { alone: true, geom: 'ellipse', ellipse: true });
  } else if (/venn1/.test(id) && n > 1) {
    const d = Math.min(W, H) / (1 + (n > 2 ? 0.67 : 0));
    const r = d * (n > 2 ? 0.36 : 0.36);
    top.forEach((c, i) => {
      const t = (2 * Math.PI * i) / n - (n === 2 ? Math.PI / 2 : 0);
      const y0 = n === 3 ? H / 2 + r * 0.25 : H / 2;
      box(W / 2 + r * Math.sin(t) - d / 2, y0 - r * Math.cos(t) - d / 2, d, d, c, { index: i, geom: 'ellipse', ellipse: true, glass: true, dark: true });
    });
  } else if (/hList1/.test(id)) {
    const w = W / (n * 1.14 - 0.14);
    const body = top.some((c) => c.children.length);
    const h = Math.min(H * (body ? 0.25 : 1), w * 0.4);
    const full = body ? Math.min(H, h + w * 0.8) : h;
    top.forEach((c, i) => {
      const x = i * w * 1.14;
      const y = (H - full) / 2;
      if (body) box(x, y + h, w, full - h, { lines: bulleted({ lines: [], children: c.children }), children: [] }, { index: i, light: true, dark: true, list: true });
      box(x, y, w, h, c, { alone: true, index: i });
    });
  } else if (/vList2/.test(id) && top.some((c) => c.children.length)) {
    const rows = top.reduce((s, c) => s + 1.3 + (c.children.length ? 0.35 + 0.65 * bulleted({ lines: [], children: c.children }).length : 0.15), 0);
    const h = H / rows;
    let y = 0;
    top.forEach((c, i) => {
      box(0, y, W, h * 1.3, c, { alone: true, index: i, geom: 'roundRect', left: true });
      y += h * 1.3;
      const lines = bulleted({ lines: [], children: c.children });
      if (lines.length) box(W * 0.03, y, W * 0.97, h * (0.35 + 0.65 * lines.length), { lines, children: [] }, { index: i, plain: true });
      y += h * (lines.length ? 0.35 + 0.65 * lines.length : 0.15);
    });
  } else if (/hierarchy4/.test(id)) {
    const depth = (list) => (list.length ? 1 + Math.max(...list.map((c) => depth(c.children))) : 0);
    const gap = H * 0.04;
    const rowH = (H - gap * (depth(top) - 1)) / depth(top);
    const row = (list, x, w, level) => {
      const each = (w - gap * 0.5 * (list.length - 1)) / list.length;
      list.forEach((c, i) => {
        const left = x + i * (each + gap * 0.5);
        box(left, level * (rowH + gap), each, rowH, c, { alone: true, level, geom: 'roundRect' });
        row(c.children, left, each, level + 1);
      });
    };
    row(top, 0, W, 0);
  } else if (kind === 'hierarchy') {
    const leaves = (c) => (c.children.length ? c.children.reduce((s, k) => s + leaves(k), 0) : 1);
    const depth = (c) => 1 + Math.max(0, ...c.children.map(depth));
    const cols = top.reduce((s, c) => s + leaves(c), 0);
    const rows = Math.max(...top.map(depth));
    const w = Math.min(W / (cols * 1.2 - 0.2), (H / (rows * 1.45 - 0.45)) * 2);
    const h = w / 2;
    const left0 = (W - w * (cols * 1.2 - 0.2)) / 2;
    const top0 = (H - h * (rows * 1.45 - 0.45)) / 2;
    const line = Math.max(9525, w * 0.008);
    const wire = (x, y, ww, hh) => box(x - line / 2, y - line / 2, ww + line, hh + line, null, { wire: true });
    const place = (c, col, level) => {
      const span = leaves(c);
      const cx = left0 + w * (col * 1.2 + (span * 1.2 - 0.2) / 2);
      const y = top0 + level * h * 1.45;
      let at = col;
      const centers = c.children.map((k) => {
        const x = place(k, at, level + 1);
        at += leaves(k);
        return x;
      });
      if (centers.length) {
        wire(cx, y + h, 0, h * 0.225);
        wire(centers[0], y + h * 1.225, centers.at(-1) - centers[0], 0);
        for (const x of centers) wire(x, y + h * 1.225, 0, h * 0.225);
      }
      box(cx - w / 2, y, w, h, c, { alone: true, level });
      return cx;
    };
    let col = 0;
    for (const c of top) {
      place(c, col, 0);
      col += leaves(c);
    }
    boxes.sort((a, b) => !!b.wire - !!a.wire);
  } else if (kind === 'cycle' && n > 1) {
    const s = Math.sin(Math.PI / n);
    const r = Math.min(W, H) / 2 / (1 + s / 1.5);
    const d = Math.min((2 * r * s) / 1.5, r * 0.95);
    const at = (i, radius = r) => [W / 2 + radius * Math.sin((2 * Math.PI * i) / n), H / 2 - radius * Math.cos((2 * Math.PI * i) / n)];
    top.forEach((c, i) => {
      const [x, y] = at(i);
      const h = /cycle2|venn|radial/.test(id) ? d : d * 0.65;
      box(x - d / 2, y - h / 2, d, h, c, /cycle2|venn|radial/.test(id) ? { index: i, geom: 'ellipse', ellipse: true } : { index: i, geom: 'roundRect' });
      const [ax, ay] = at(i + 0.5, r * Math.cos(Math.PI / n));
      const aw = d * 0.265;
      const ah = d * 0.34;
      box(ax - aw / 2, ay - ah / 2, aw, ah, null, { index: i, geom: 'rightArrow', arrow: true, rot: ((i + 0.5) * 360) / n });
    });
  } else if (kind === 'process' && !/\/v|vertical/i.test(id)) {
    const chevron = /chevron|hChevron/i.test(id);
    const w = W / (n * (chevron ? 0.9 : 1.4) - (chevron ? -0.1 : 0.4));
    const h = Math.min(H, w * (top.some((c) => c.children.length) ? 1 : chevron ? 0.4 : 0.6));
    if (/hProcess9/.test(id)) {
      box(W * 0.075, 0, W * 0.85, H, null, { geom: 'rightArrow', pale: true });
      const each = W / (n * 1.06 - 0.06);
      return top.forEach((c, i) => box(i * each * 1.06, H * 0.3, each, H * 0.4, c, { index: i, geom: 'roundRect' })), boxes;
    }
    top.forEach((c, i) => {
      const x = i * w * (chevron ? 0.9 : 1.4);
      box(x, (H - h) / 2, w, h, c, { index: i, geom: chevron ? 'chevron' : 'roundRect' });
      if (!chevron && i < n - 1) box(x + w * 1.1, H / 2 - w * 0.124, w * 0.212, w * 0.248, null, { index: i, geom: 'rightArrow', arrow: true });
    });
  } else if (kind === 'pyramid') {
    top.forEach((c, i) => {
      const down = /pyramid3|invert/i.test(id);
      const at = down ? n - i : i + 1;
      const w = (W * at) / n;
      const tip = at === 1;
      // 사다리꼴의 빗변: 한 층에 폭이 W/2n 씩 줄어든다 (adj 는 짧은 변에 대한 비율)
      const adj = Math.round((W / 2 / n / Math.min(w, H / n)) * 100000);
      box((W - w) / 2, (H * i) / n, w, H / n, c, { index: i, geom: tip ? 'triangle' : 'trapezoid', adj: tip ? null : adj, flip: down, alone: true, inner: tip ? 0.45 : 0.7 });
    });
  } else if (/\/v[A-Z]|vertical|\/list1|\/bList/.test(id)) {
    const gap = (H / n) * 0.12;
    const h = (H - gap * (n - 1)) / n;
    top.forEach((c, i) => {
      const y = i * (h + gap);
      if (!c.children.length) return box(0, y, W, h, c, { index: i, geom: 'roundRect' });
      box(0, y, W * 0.36, h, c, { alone: true, index: i, geom: 'roundRect' });
      box(W * 0.36, y + h * 0.1, W * 0.64, h * 0.8, { lines: bulleted({ lines: [], children: c.children }), children: [] }, { index: i, plain: true });
    });
  } else {
    let best = { w: 0 };
    for (let cols = 1; cols <= n; cols++) {
      const rows = Math.ceil(n / cols);
      const w = Math.min(W / (cols * 1.1 - 0.1), H / (rows * 0.7 - 0.1));
      if (w > best.w) best = { w, cols, rows };
    }
    const { w, cols, rows } = best;
    const y0 = (H - w * (rows * 0.7 - 0.1)) / 2;
    top.forEach((c, i) => {
      const row = Math.floor(i / cols);
      const count = row === rows - 1 ? n - row * cols : cols;
      const x0 = (W - w * (count * 1.1 - 0.1)) / 2;
      box(x0 + (i % cols) * w * 1.1, y0 + row * w * 0.7, w, w * 0.6, c, { index: i });
    });
  }
  return boxes;
}

function palette(colors, theme, count) {
  const scheme = themeColors(theme);
  const labels = new Map(all(colors, 'styleLbl').map((l) => [l.getAttribute('name'), kid(l, 'fillClrLst')]));
  return (level, index, tree, label) => {
    // 조직도는 단계마다 색 묶음이 다르다: 맨 위 node0, 그다음 node2, node3 …
    const list = [label && labels.get(label), tree && labels.get(level ? `node${Math.min(4, level + 1)}` : 'node0'), labels.get('node1')].find((l) => l && l.children.length);
    if (!list) return `<a:schemeClr xmlns:a="${A}" val="accent1"/>`;
    const pick = list.children[index % list.children.length];
    if (/repeat|cycle/.test(list.getAttribute('meth') ?? '') || list.children.length < 2 || count < 2) return new XMLSerializer().serializeToString(pick);
    // 첫 색에서 끝 색으로 고르게 바뀌어 간다
    const [from, to] = [list.firstElementChild, list.lastElementChild].map((c) => colorOf({ firstElementChild: c }, scheme)).map((hex) => hex && toHsl(hex));
    if (!from || !to) return new XMLSerializer().serializeToString(pick);
    return `<a:srgbClr xmlns:a="${A}" val="${toHex(from.map((v, i) => v + ((to[i] - v) * index) / (count - 1)))}"/>`;
  };
}

function draw(root, kind, id, colors, theme, W, H, leading) {
  const color = palette(colors, theme, root.children.length);
  const boxes = arrange(root, kind, id, W, H);
  // 같은 단계의 상자는 글자 크기가 같다
  const sizes = new Map();
  const group = (b) => `${b.level}${b.plain ? 'p' : b.list ? 'l' : ''}`;
  for (const b of boxes) if (b.lines.length) sizes.set(group(b), Math.min(sizes.get(group(b)) ?? 99, fitSize(b, leading)));
  const num = Math.round;
  const shapes = boxes.map((b, i) => {
    const fill = b.plain ? '<a:noFill/>' : `<a:solidFill>${b.wire ? '<a:schemeClr val="accent1"/>' : color(b.level, b.index, kind === 'hierarchy', b.arrow && 'sibTrans2D1')}</a:solidFill>`;
    const change = b.pale ? '<a:tint val="60000"/>' : b.light ? '<a:alpha val="25000"/>' : b.glass ? '<a:alpha val="50000"/>' : '';
    const pale = change ? fill.replace(/<a:(schemeClr|srgbClr)([^>]*?)\/>/, `<a:$1$2>${change}</a:$1>`) : fill;
    const border = b.plain || b.wire ? '<a:ln><a:noFill/></a:ln>' : '<a:ln w="25400"><a:solidFill><a:schemeClr val="lt1"/></a:solidFill></a:ln>';
    const many = b.lines.length > 1 || b.plain || b.list || b.left;
    const text = b.lines.length
      ? b.lines.map((l) => {
        const props = `<a:rPr lang="ko-KR" sz="${sizes.get(group(b)) * 100}"${b.bold ? ' b="1"' : ''}><a:solidFill><a:schemeClr val="${b.plain || b.dark ? 'dk1' : 'lt1'}"/></a:solidFill></a:rPr>`;
        return `<a:p><a:pPr algn="${many ? 'l' : 'ctr'}"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc></a:pPr><a:r>${props}<a:t>${(wrap(l, inside(b, sizes.get(group(b)))) ?? [l]).map(esc).join(`</a:t></a:r><a:br>${props}</a:br><a:r>${props}<a:t>`)}</a:t></a:r></a:p>`;
      }).join('')
      : '<a:p><a:endParaRPr lang="ko-KR" sz="800"/></a:p>';
    const frame = `<a:off x="${num(b.x)}" y="${num(b.y)}"/><a:ext cx="${num(b.w)}" cy="${num(b.h)}"/>`;
    const inset = Math.round(Math.min(b.w, b.h) * 0.04);
    return `<dsp:sp modelId="{00000000-0000-0000-0000-${String(i + 1).padStart(12, '0')}}"><dsp:nvSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvSpPr/></dsp:nvSpPr><dsp:spPr><a:xfrm${b.rot ? ` rot="${num(b.rot * 60000)}"` : ''}${b.flip ? ' flipV="1"' : ''}>${frame}</a:xfrm><a:prstGeom prst="${b.geom}"><a:avLst>${b.adj ? `<a:gd name="adj" fmla="val ${b.adj}"/>` : b.geom === 'roundRect' ? '<a:gd name="adj" fmla="val 10000"/>' : ''}</a:avLst></a:prstGeom>${pale}${border}</dsp:spPr><dsp:txBody><a:bodyPr lIns="${inset}" tIns="${inset}" rIns="${inset}" bIns="${inset}" anchor="ctr"><a:noAutofit/></a:bodyPr><a:lstStyle/>${text}</dsp:txBody></dsp:sp>`;
  });
  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><dsp:drawing xmlns:dsp="${DSP}" xmlns:a="${A}"><dsp:spTree><dsp:nvGrpSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvGrpSpPr/></dsp:nvGrpSpPr><dsp:grpSpPr/>${shapes.join('')}</dsp:spTree></dsp:drawing>`;
}

/** part(슬라이드나 본문) 안의, 그린 모양이 빠진 스마트아트를 채운다. 파일을 바꿨으면 true. */
export async function drawSmartArt(zip, part, xml) {
  if (!/<dgm:relIds\b/.test(xml)) return false;
  const read = (name) => zip.file(name)?.async('string');
  const dir = part.replace(/[^/]+$/, '');
  const relsName = `${dir}_rels/${part.slice(dir.length)}.rels`;
  let rels = (await read(relsName)) ?? '';
  const path = (target) => (target.startsWith('/') ? target.slice(1) : `${dir}${target}`.replace(/[^/]+\/\.\.\//g, ''));
  const targets = new Map(all(parse(rels || '<x/>'), 'Relationship').map((r) => [r.getAttribute('Id'), path(r.getAttribute('Target') ?? '')]));
  const themePart = zip.file(/^(?:ppt|word)\/theme\/theme1\.xml$/)[0];
  const theme = themePart ? parse(await themePart.async('string')) : null;
  let changed = false;
  for (const m of xml.matchAll(/<dgm:relIds\b[^>]*>/g)) {
    const of = (k) => targets.get(new RegExp(`r:${k}="([^"]*)"`).exec(m[0])?.[1]);
    const dataName = of('dm');
    const dataXml = dataName && (await read(dataName));
    if (!dataXml) continue;
    const saved = targets.get(/relId="([^"]*)"/.exec(dataXml)?.[1]);
    const drawingName = dataName.replace(/data([^/]*\.xml)$/, 'drawing$1');
    if ((saved && zip.file(saved)) || zip.file(drawingName) || drawingName === dataName) continue;
    const ext = [...xml.slice(Math.max(0, m.index - 3000), m.index).matchAll(/<(?:a:ext|wp:extent)\b[^>]*cx="(\d+)"[^>]*cy="(\d+)"/g)].at(-1);
    const root = readTree(parse(dataXml));
    if (!ext || !root?.children.length) continue;
    const layout = parse((await read(of('lo') ?? '')) ?? '<x/>');
    const kind = all(layout, 'cat')[0]?.getAttribute('type') ?? /loCatId="([^"]*)"/.exec(dataXml)?.[1] ?? 'list';
    const id = layout.documentElement.getAttribute('uniqueId') ?? /loTypeId="([^"]*)"/.exec(dataXml)?.[1] ?? '';
    const colors = parse((await read(of('cs') ?? '')) ?? '<x/>');
    zip.file(drawingName, draw(root, kind, id.split('/').length > 1 ? `/${id.split('/').at(-1)}` : id, colors, theme, Number(ext[1]), Number(ext[2]), part.startsWith('word/') ? 1.65 : 1.25));
    const relId = `rIdDraw${/([^/]*)\.xml$/.exec(dataName)[1]}`;
    rels = rels.replace('</Relationships>', `<Relationship Id="${relId}" Type="${REL_DRAWING}" Target="/${drawingName}"/></Relationships>`);
    const extension = `<a:ext uri="${DSP}" xmlns:a="${A}"><dsp:dataModelExt xmlns:dsp="${DSP}" relId="${relId}" minVer="http://schemas.openxmlformats.org/drawingml/2006/diagram"/></a:ext>`;
    const bare = dataXml.replace(/<dgm:extLst>[\s\S]*?<\/dgm:extLst>|<dgm:extLst\/>/g, '');
    zip.file(dataName, bare.replace(/<\/dgm:dataModel>\s*$/, `<dgm:extLst>${extension}</dgm:extLst></dgm:dataModel>`));
    const types = await read('[Content_Types].xml');
    zip.file('[Content_Types].xml', types.replace('</Types>', `<Override PartName="/${drawingName}" ContentType="application/vnd.ms-office.drawingml.diagramDrawing+xml"/></Types>`));
    changed = true;
  }
  if (changed) zip.file(relsName, rels);
  return changed;
}

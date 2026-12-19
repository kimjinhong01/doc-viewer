// 2007 버전 오피스의 차트는 선 색이나 계열 색을 적지 않고 "차트 스타일 번호"만 적어 둔다.
// 엔진의 기본값은 오피스와 다르므로(눈금선이 까맣고 굵게 나온다) 오피스의 기본값을 파일에 직접 적어 준다.
const C = 'http://schemas.openxmlformats.org/drawingml/2006/chart';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';

const kid = (el, name) => [...(el?.children ?? [])].find((c) => c.localName === name) ?? null;
const all = (el, name) => [...el.getElementsByTagNameNS(C, name)];

// 같은 색을 진하게 → 옅게 나눈 계열 색 (양수: shade, 음수: tint). 계열이 몇 개인지에 따라 정해져 있다.
const STEPS = { 1: [100], 2: [76, -77], 3: [65, 100, -65], 4: [58, 86, -86, -58], 5: [53, 76, 100, -77, -54], 6: [50, 70, 90, -90, -70, -50] };
const step = (n, i) => STEPS[n]?.[i] ?? (i < n / 2 ? 45 + (110 * i) / n : -(45 + (110 * (n - 1 - i)) / n));

const solid = (name, change = '') => `<a:solidFill xmlns:a="${A}"><a:schemeClr val="${name}">${change}</a:schemeClr></a:solidFill>`;
const lineOf = (tint) => `<a:ln xmlns:a="${A}" w="9525">${solid('tx1', `<a:tint val="${tint}"/>`)}</a:ln>`;

function piece(doc, xml) {
  return doc.importNode(new DOMParser().parseFromString(xml, 'application/xml').documentElement, true);
}

function shapeProps(doc, owner, before) {
  let spPr = kid(owner, 'spPr');
  if (!spPr) {
    spPr = doc.createElementNS(C, `${owner.prefix ? `${owner.prefix}:` : ''}spPr`);
    owner.insertBefore(spPr, [...owner.children].find((c) => before.includes(c.localName)) ?? null);
  }
  return spPr;
}

const FILLS = /^(?:noFill|solidFill|gradFill|blipFill|pattFill|grpFill)$/;
const hasFill = (spPr) => [...(spPr?.children ?? [])].some((c) => FILLS.test(c.localName));

export function fixChart(xml) {
  if (!/<(?:\w+:)?chartSpace\b/.test(xml)) return xml;
  const doc = new DOMParser().parseFromString(xml.replace(/^\ufeff/, ''), 'application/xml');
  const space = doc.documentElement;
  if (space.localName !== 'chartSpace' || space.namespaceURI !== C) return xml;
  const style = Number(all(space, 'style')[0]?.getAttribute('val') ?? 2);
  let changed = false;

  const setLine = (owner, tint, before) => {
    const spPr = shapeProps(doc, owner, before);
    if (kid(spPr, 'ln')) return;
    const after = [...spPr.children].find((c) => /^(?:effectLst|effectDag|scene3d|sp3d|extLst)$/.test(c.localName));
    spPr.insertBefore(piece(doc, lineOf(tint)), after ?? null);
    changed = true;
  };
  if (style <= 32) {
    for (const g of all(space, 'majorGridlines')) setLine(g, 75000, []);
    for (const g of all(space, 'minorGridlines')) setLine(g, 50000, []);
    for (const name of ['catAx', 'valAx', 'dateAx', 'serAx']) for (const axis of all(space, name)) setLine(axis, 75000, ['txPr', 'crossAx']);
  }

  // 백분율만 적는 이름표의 "일반" 서식은 24% 처럼 나온다
  for (const labels of [...all(space, 'dLbls'), ...all(space, 'dLbl')]) {
    const on = (name) => kid(labels, name) && kid(labels, name).getAttribute('val') !== '0';
    const format = kid(labels, 'numFmt');
    if (!on('showPercent') || on('showVal') || format?.getAttribute('formatCode') !== 'General') continue;
    format.setAttribute('formatCode', '0%');
    format.setAttribute('sourceLinked', '0');
    changed = true;
  }

  // 한 가지 색으로 된 스타일(3~8, 11~16, …)
  const column = (style - 1) % 8;
  if (column >= 2 && style <= 48) {
    const color = `accent${column - 1}`;
    const series = all(space, 'ser').filter((s) => /^(?:bar|bar3D|area|area3D|line|radar)Chart$/.test(s.parentNode.localName));
    const n = series.length;
    const varied = (s) => kid(s.parentNode, 'varyColors')?.getAttribute('val') === '1' && n === 1;
    series.sort((a, b) => Number(kid(a, 'order')?.getAttribute('val')) - Number(kid(b, 'order')?.getAttribute('val')));
    series.forEach((s, i) => {
      if (varied(s)) return;
      const v = step(n, i);
      const fill = solid(color, v === 100 ? '' : v > 0 ? `<a:shade val="${Math.round(v * 1000)}"/>` : `<a:tint val="${Math.round(-v * 1000)}"/>`);
      const own = kid(s, 'spPr');
      const spPr = () => own ?? shapeProps(doc, s, ['invertIfNegative', 'pictureOptions', 'marker', 'dPt', 'dLbls', 'trendline', 'errBars', 'cat', 'val', 'smooth', 'shape', 'extLst']);
      if (/^(?:line|radar)Chart$/.test(s.parentNode.localName)) {
        if (kid(own, 'ln')) return;
        spPr().append(piece(doc, `<a:ln xmlns:a="${A}" w="28575" cap="rnd">${fill}<a:round/></a:ln>`));
      } else {
        if (hasFill(own)) return;
        spPr().prepend(piece(doc, fill));
      }
      changed = true;
    });
  }
  return changed ? new XMLSerializer().serializeToString(doc) : xml;
}

/** zip 안의 차트를 모두 고친다. 바뀐 것이 있으면 true. */
export async function fixCharts(zip) {
  let changed = false;
  for (const { name } of zip.file(/^(?:word|ppt|xl)\/charts\/chart[^/]*\.xml$/)) {
    const xml = await zip.file(name).async('string');
    const fixed = fixChart(xml);
    if (fixed === xml) continue;
    zip.file(name, fixed);
    changed = true;
  }
  return changed;
}

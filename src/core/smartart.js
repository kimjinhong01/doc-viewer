// 워드 문서의 스마트아트(조직도·절차도 등)를 일반 도형 묶음으로 바꾼다.
// 엔진은 스마트아트를 모르고 비워 두지만, 문서 안에는 워드가 마지막으로 그린 모양(drawing 파트)이 함께 들어 있다.
const WPG = 'http://schemas.microsoft.com/office/word/2010/wordprocessingGroup';
const WPS = 'http://schemas.microsoft.com/office/word/2010/wordprocessingShape';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS_W = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const kids = (el, name) => [...(el?.children ?? [])].filter((c) => c.localName === name);
const kid = (el, name) => kids(el, name)[0] ?? null;
const inner = (el) => (el ? new XMLSerializer().serializeToString(el) : '');
const attr = (el, name, fallback = 0) => Number(el?.getAttribute(name) ?? el?.getAttribute(`w14:${name}`) ?? fallback) || 0;

// 테마 색 이름 → RRGGBB
export function themeColors(theme) {
  const colors = {};
  const scheme = theme?.getElementsByTagNameNS('*', 'clrScheme')[0];
  for (const el of scheme?.children ?? []) colors[el.localName] = el.firstElementChild?.getAttribute('lastClr') ?? el.firstElementChild?.getAttribute('val') ?? '000000';
  const alias = { tx1: 'dk1', bg1: 'lt1', tx2: 'dk2', bg2: 'lt2' };
  return (name) => colors[alias[name] ?? name];
}

export const toHsl = (hex) => {
  const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  const l = max - d / 2;
  const h = !d ? 0 : max === r ? ((g - b) / d + 6) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, d ? d / (1 - Math.abs(2 * l - 1)) : 0, l];
};
export const toHex = ([h, s, l]) => [0, 8, 4].map((n) => {
  const k = (n + h / 30) % 12;
  return Math.round((l - s * Math.min(l, 1 - l) * Math.max(-1, Math.min(k - 3, 9 - k, 1))) * 255).toString(16).padStart(2, '0');
}).join('');

const linear = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const gamma = (c) => (c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055);
const rgbOf = (hex) => [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
const hexOf = (rgb) => rgb.map((c) => Math.round(Math.max(0, Math.min(1, c)) * 255).toString(16).padStart(2, '0')).join('').toUpperCase();

export function colorOf(box, scheme) {
  const el = box?.firstElementChild;
  if (!el) return null;
  const val = el.getAttribute('val') ?? el.getAttribute('w14:val');
  let hex = el.localName === 'srgbClr' ? val : el.localName === 'sysClr' ? el.getAttribute('lastClr') : el.localName === 'schemeClr' ? scheme(val) : null;
  if (!/^[0-9a-f]{6}$/i.test(hex ?? '')) return null;
  for (const m of el.children) {
    const v = attr(m, 'val') / 100000;
    const each = (f) => (hex = hexOf(rgbOf(hex).map((c) => gamma(f(linear(c))))));
    const light = (f) => {
      const [h, sat, l] = toHsl(hex);
      hex = toHex([h, sat, Math.max(0, Math.min(1, f(l)))]);
    };
    if (m.localName === 'lumMod') light((l) => l * v);
    else if (m.localName === 'lumOff') light((l) => l + v);
    else if (m.localName === 'shade') each((c) => c * v);
    else if (m.localName === 'tint') each((c) => c * v + 1 - v);
  }
  return hex.toUpperCase();
}

// 테마 색을 엷게·짙게(tint·shade) 한 색은 엔진과 오피스의 계산이 다르다. 오피스 방식으로 계산한 색을 직접 적는다.
export function exactColors(xml, scheme) {
  return xml.replace(/<a:schemeClr val="(?!phClr)\w+"\s*>((?:<a:\w+(?:\s[^>]*)?\/>\s*)*)<\/a:schemeClr>/g, (all, mods) => {
    if (!/<a:(?:tint|shade)\b/.test(mods) || /<a:(?!tint|shade|lumMod|lumOff|alpha|\w+Off val="0")/.test(mods)) return all;
    const hex = colorOf(new DOMParser().parseFromString(`<x xmlns:a="a">${all}</x>`, 'application/xml').documentElement, scheme);
    return hex ? `<a:srgbClr val="${hex}">${(mods.match(/<a:alpha\b[^>]*\/>/g) ?? []).join('')}</a:srgbClr>` : all;
  });
}

// DrawingML 문단 → 워드 문단
function paragraphs(body, style, scheme) {
  const fit = kid(kid(body, 'bodyPr'), 'normAutofit');
  const scale = attr(fit, 'fontScale', 100000) / 100000 || 1;
  const base = colorOf(kid(style, 'fontRef'), scheme);
  return kids(body, 'p').map((p) => {
    const pPr = kid(p, 'pPr');
    const jc = { ctr: 'center', r: 'right', just: 'both' }[pPr?.getAttribute('algn')] ?? 'left';
    const marL = Math.round(attr(pPr, 'marL') / 635);
    const indent = Math.round(attr(pPr, 'indent') / 635);
    const runs = [];
    let size = 18;
    const rPr = (r) => {
      const pr = kid(r, 'rPr');
      size = (attr(pr, 'sz', 1800) / 100) * scale;
      const latin = kid(pr, 'latin')?.getAttribute('typeface');
      const ea = kid(pr, 'ea')?.getAttribute('typeface');
      const font = (s) => s && s[0] !== '+';
      const on = (name) => /^(1|true)$/.test(pr?.getAttribute(name) ?? '');
      const color = colorOf(kid(pr, 'solidFill'), scheme) ?? base;
      return `<w:rPr>${font(latin) || font(ea) ? `<w:rFonts${font(latin) ? ` w:ascii="${esc(latin)}" w:hAnsi="${esc(latin)}"` : ''}${font(ea) ? ` w:eastAsia="${esc(ea)}"` : ''}/>` : ''}${on('b') ? '<w:b/>' : ''}${on('i') ? '<w:i/>' : ''}${color ? `<w:color w:val="${color}"/>` : ''}<w:sz w:val="${Math.max(2, Math.round(size * 2))}"/></w:rPr>`;
    };
    const bullet = kid(pPr, 'buChar')?.getAttribute('char');
    for (const r of p.children) {
      if (r.localName === 'r' || r.localName === 'fld') {
        const props = rPr(r);
        if (bullet && !runs.length) runs.push(`<w:r>${props}<w:t xml:space="preserve">${esc(/[\uf000-\uf0ff]/.test(bullet) ? '•' : bullet)} </w:t></w:r>`);
        runs.push(`<w:r>${props}<w:t xml:space="preserve">${esc(kid(r, 't')?.textContent ?? '')}</w:t></w:r>`);
      } else if (r.localName === 'br') runs.push(`<w:r>${rPr(r)}<w:br/></w:r>`);
    }
    if (!runs.length) rPr({ children: kids(p, 'endParaRPr').map((e) => ({ localName: 'rPr', getAttribute: (n) => e.getAttribute(n), children: e.children })) });
    const pct = (name, fallback) => attr(kid(kid(pPr, name), 'spcPct'), 'val', fallback) / 100000;
    const after = Math.round(size * 20 * pct('spcAft', 0));
    const before = Math.round(size * 20 * pct('spcBef', 0));
    return `<w:p><w:pPr><w:spacing w:before="${before}" w:after="${after}" w:line="${Math.round(240 * (pct('lnSpc', 100000) || 1))}" w:lineRule="auto"/><w:ind w:left="${marL}"${indent < 0 ? ` w:hanging="${-indent}"` : indent ? ` w:firstLine="${indent}"` : ''}/><w:jc w:val="${jc}"/></w:pPr>${runs.join('')}</w:p>`;
  }).join('');
}

const hasText = (body) => !!body && [...body.getElementsByTagNameNS('*', 't')].some((t) => t.textContent.trim());

function group(drawing, cx, cy, scheme, imageId) {
  const shapes = [];
  let id = 900000;
  const wrap = (name, text, spPr, style, body, bodyPr) =>
    `<wps:wsp><wps:cNvPr id="${++id}" name="${name}"/><wps:cNvSpPr${text ? ' txBox="1"' : ''}/>${spPr}${style ? `<wps:style>${[...style.children].map(inner).join('')}</wps:style>` : ''}${body ? `<wps:txbx><w:txbxContent>${body}</w:txbxContent></wps:txbx>` : ''}${bodyPr}</wps:wsp>`;
  for (const sp of drawing.getElementsByTagNameNS('*', 'sp')) {
    const spPr = kid(sp, 'spPr');
    const style = kid(sp, 'style');
    const body = kid(sp, 'txBody');
    if (!spPr) continue;
    for (const blip of spPr.getElementsByTagNameNS('*', 'blip')) {
      const to = imageId(blip.getAttributeNS(REL, 'embed'));
      if (to) blip.setAttributeNS(REL, 'r:embed', to);
    }
    shapes.push(wrap('shape', false, `<wps:spPr>${[...spPr.children].map(inner).join('')}</wps:spPr>`, style, '', '<wps:bodyPr/>'));
    if (!hasText(body)) continue;
    // 글이 들어갈 자리는 도형과 다를 수 있어 글 상자를 따로 얹는다
    const frame = kid(sp, 'txXfrm') ?? kid(spPr, 'xfrm');
    // txXfrm 의 회전은 도형의 회전에 더해지는 값이다
    const own = kid(spPr, 'xfrm');
    const turn = attr(own, 'rot') + (frame === own ? 0 : attr(frame, 'rot'));
    const rot = ((turn % 21600000) + 21600000) % 21600000;
    const pr = kid(body, 'bodyPr');
    const inset = ['lIns', 'tIns', 'rIns', 'bIns', 'vert', 'wrap', 'anchor'].filter((k) => pr?.hasAttribute(k)).map((k) => ` ${k}="${pr.getAttribute(k)}"`).join('');
    shapes.push(wrap('text', true, `<wps:spPr><a:xfrm${rot ? ` rot="${rot}"` : ''}>${[...frame.children].map(inner).join('')}</a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom><a:noFill/><a:ln><a:noFill/></a:ln></wps:spPr>`, null, paragraphs(body, style, scheme), `<wps:bodyPr${inset}><a:noAutofit/></wps:bodyPr>`));
  }
  if (!shapes.length) return null;
  return `<a:graphicData xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" uri="${WPG}"><wpg:wgp xmlns:wpg="${WPG}" xmlns:wps="${WPS}" xmlns:w="${NS_W}" xmlns:r="${REL}"><wpg:cNvGrpSpPr/><wpg:grpSpPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/><a:chOff x="0" y="0"/><a:chExt cx="${cx}" cy="${cy}"/></a:xfrm></wpg:grpSpPr>${shapes.join('')}</wpg:wgp></a:graphicData>`;
}

/** zip 을 직접 고치고, 바뀐 본문을 돌려준다. */
export async function flattenSmartArt(zip, body) {
  const DIAGRAM = /<a:graphicData\b[^>]*uri="http:\/\/schemas\.openxmlformats\.org\/drawingml\/2006\/diagram"[^>]*>[\s\S]*?<\/a:graphicData>/g;
  if (!DIAGRAM.test(body)) return body;
  DIAGRAM.lastIndex = 0;
  const xml = async (name) => {
    const s = await zip.file(name)?.async('string');
    return s ? new DOMParser().parseFromString(s.replace(/^\ufeff/, ''), 'application/xml') : null;
  };
  const relsOf = (doc) => new Map([...(doc?.getElementsByTagNameNS('*', 'Relationship') ?? [])].map((r) => [r.getAttribute('Id'), r.getAttribute('Target')]));
  const at = (target) => (target.startsWith('/') ? target.slice(1) : `word/${target}`.replace(/[^/]+\/\.\.\//g, ''));
  const relsPath = 'word/_rels/document.xml.rels';
  const rels = relsOf(await xml(relsPath));
  const themePath = [...rels.values()].find((t) => /theme\/theme\d*\.xml$/.test(t));
  const scheme = themeColors(themePath && (await xml(at(themePath))));
  const added = [];
  const parts = [];
  let last = 0;
  for (const m of body.matchAll(DIAGRAM)) {
    const data = rels.get(/\br:dm="([^"]*)"/.exec(m[0])?.[1]);
    const relId = data && /relId="([^"]*)"/.exec((await zip.file(at(data))?.async('string')) ?? '')?.[1];
    const target = rels.get(relId) ?? data?.replace(/data(\d*\.xml)$/, 'drawing$1');
    const drawing = target && (await xml(at(target)));
    const size = [...body.slice(Math.max(0, m.index - 4000), m.index).matchAll(/<wp:extent\b[^>]*cx="(\d+)"[^>]*cy="(\d+)"/g)].at(-1);
    if (!drawing || !size) continue;
    const own = relsOf(await xml(at(target).replace(/([^/]+)$/, '_rels/$1.rels')));
    const made = group(drawing, size[1], size[2], scheme, (id) => {
      const image = own.get(id);
      if (!image) return null;
      added.push({ id: `rIdSa${added.length + 1}`, target: image.startsWith('/') ? image : image.replace(/^\.\.\//, '') });
      return added.at(-1).id;
    });
    if (!made) continue;
    parts.push(body.slice(last, m.index), made);
    last = m.index + m[0].length;
  }
  if (!last) return body;
  if (added.length) {
    const s = await zip.file(relsPath).async('string');
    zip.file(relsPath, s.replace('</Relationships>', `${added.map((r) => `<Relationship Id="${r.id}" Type="${REL}/image" Target="${r.target}"/>`).join('')}</Relationships>`));
  }
  parts.push(body.slice(last));
  return parts.join('');
}

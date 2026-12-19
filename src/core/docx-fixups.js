// 워드 문서를 엔진에 넘기기 전에, 엔진이 워드와 다르게 해석하는 부분을 바로잡는다. 고칠 것이 없으면 받은 그대로 돌려준다.
import JSZip from 'jszip';
import { markStyleRefs } from './docx-styleref.js';
import { fixCharts } from './chart-fixups.js';
import { drawSmartArt } from './smartart-draw.js';
import { colorOf, exactColors, flattenSmartArt, themeColors } from './smartart.js';

const OFF = '<w:keepNext w:val="0"/>';
const isOn = (props) => {
  const m = /<w:keepNext\b([^>]*)>/.exec(props);
  return m ? !/w:val="(0|false|off)"/.test(m[1]) : null;
};
const outlined = (props) => /<w:outlineLvl\b[^>]*w:val="[0-8]"/.test(props);
const styleIdOf = (props) => /<w:pStyle\b[^>]*w:val="([^"]*)"/.exec(props)?.[1];
// 문단 속성의 맨 앞(스타일 이름 바로 뒤)이 이 항목의 자리다
const inject = (props) => (/<w:pStyle\b[^>]*\/>/.test(props) ? props.replace(/<w:pStyle\b[^>]*\/>/, (m) => m + OFF) : props.replace(/^<w:pPr\b[^>]*>/, (m) => m + OFF));

// 엔진은 "개요 수준"이 있는 문단을 모두 다음 문단과 같은 쪽에 묶는다. 워드는 "다음 단락과 함께"를 켠 것만 묶는다.
// 개요 수준만 있는 문단이 이어지는 문서(계약서 등)는 통째로 다음 쪽으로 밀리므로, 묶지 않는다고 적어 준다.
function unchainOutlines(styles, body) {
  const info = new Map();
  for (const [block] of styles.matchAll(/<w:style\b[\s\S]*?<\/w:style>/g)) {
    const id = /w:styleId="([^"]*)"/.exec(block)?.[1];
    info.set(id, { own: isOn(block), base: /<w:basedOn\b[^>]*w:val="([^"]*)"/.exec(block)?.[1], isDefault: /<w:style\b[^>]*w:default="1"/.test(block) && /w:type="paragraph"/.test(block) });
  }
  const base = isOn(/<w:pPrDefault>[\s\S]*?<\/w:pPrDefault>/.exec(styles)?.[0] ?? '') ?? false;
  const kept = (id) => {
    for (let n = 0; id !== undefined && n < 30; n++) {
      const s = info.get(id);
      if (!s) break;
      if (s.own !== null) return s.own;
      id = s.base;
    }
    return base;
  };
  const normal = [...info].find(([, s]) => s.isDefault)?.[0];
  const newStyles = styles.replace(/<w:style\b[\s\S]*?<\/w:style>/g, (block) => {
    const id = /w:styleId="([^"]*)"/.exec(block)?.[1];
    if (!outlined(block) || isOn(block) !== null || kept(id)) return block;
    return block.replace(/<w:pPr\b[^>]*>/, (m) => m + OFF);
  });
  const newBody = body.replace(/<w:pPr>[\s\S]*?<\/w:pPr>/g, (all) => {
    const [props] = all.split('<w:pPrChange');
    if (!outlined(props) || isOn(props) !== null || kept(styleIdOf(props) ?? normal)) return all;
    return inject(props) + all.slice(props.length);
  });
  return { styles: newStyles, body: newBody };
}

// 워드가 아닌 프로그램(python-docx 등)이 만든 문서는 한글 글인데도 "동아시아 글꼴 = 일본어"로 적혀 있는 일이 많다.
// 그대로 그리면 일본 글꼴의 줄 높이에 한글이 끼어 잘리므로, 한글 문서면 한국어 글꼴을 쓰게 바꾼다.
function preferKorean(settings, body) {
  const other = /(<w:themeFontLang\b[^>]*w:eastAsia=")(?:ja|zh)[^"]*(")/;
  if (!other.test(settings)) return settings;
  const hangul = body.match(/[가-힣]/g)?.length ?? 0;
  const kana = body.match(/[ぁ-ヿ]/g)?.length ?? 0;
  return hangul && kana <= hangul ? settings.replace(other, '$1ko-KR$2') : settings;
}

// 한글 자리에 영어 글꼴이 지정된 글은 워드가 바탕(Times New Roman 은 맑은 고딕)으로 대신 그린다.
const LATIN = /(<w:rFonts\b[^>]*?\bw:eastAsia=")(Times New Roman|Arial|Arial Narrow|Calibri|Calibri Light|Cambria|Candara|Century|Century Gothic|Consolas|Constantia|Corbel|Courier New|Garamond|Georgia|Helvetica|Segoe UI|Tahoma|Trebuchet MS|Verdana)(")/g;
const koreanFonts = (xml) => xml.replace(LATIN, (_, a, font, b) => a + (font === 'Times New Roman' ? '맑은 고딕' : '바탕') + b);

// 스타일 부분이 아예 없는 문서는 워드가 한글을 글자 단위로 줄바꿈하고, 한글과 영어·숫자 사이에 틈을 넣지 않는다.
function withoutStyles(body) {
  const rest = /<w:(?:bidi|adjustRightInd|snapToGrid|spacing|ind|contextualSpacing|mirrorIndents|suppressOverlap|jc|textDirection|textAlignment|textboxTightWrap|outlineLvl|divId|cnfStyle|rPr|sectPr|pPrChange)\b|$/;
  const off = (names, props) => names.filter((n) => !props.includes(`<w:${n}`)).map((n) => `<w:${n} w:val="0"/>`).join('');
  const all = ['wordWrap', 'autoSpaceDE', 'autoSpaceDN'];
  return body
    .replace(/<w:pPr\/>/g, '<w:pPr></w:pPr>')
    .replace(/<w:pPr>([\s\S]*?)<\/w:pPr>/g, (_, props) => `<w:pPr>${props.replace(rest, (m) => off(all, props) + m)}</w:pPr>`)
    .replace(/(<w:p(?: [^>]*[^/])?>)(?!\s*<w:pPr)/g, `$1<w:pPr>${off(all, '')}</w:pPr>`);
}

// 옛 방식(VML) 도형 묶음은 돌린 다음에 뒤집는다. 엔진은 뒤집은 다음에 돌리므로, 한쪽으로만 뒤집힌 묶음은 도는 방향을 바꿔 준다.
const turnFlippedGroups = (body) =>
  body.replace(/<v:group\b[^>]*>/g, (tag) => (/[;"]flip:\s*[xy]\s*[;"]/.test(tag) ? tag.replace(/([;"]rotation:)\s*(-?)/, (_, a, minus) => a + (minus ? '' : '-')) : tag));

// 도형의 채우기가 "테마의 배경 무늬"(fillRef 1001~)를 가리키면 엔진은 비워 둔다. 테마에 있는 채우기를 도형에 직접 적어 준다.
async function themeBackgrounds(zip, body, part, theme) {
  if (!/<a:fillRef idx="1\d\d\d"/.test(body)) return body;
  const list = theme?.doc.getElementsByTagNameNS('*', 'bgFillStyleLst')[0]?.children;
  if (!list?.length) return body;
  const themeRels = (await zip.file(theme.path.replace(/([^/]+)$/, '_rels/$1.rels'))?.async('string')) ?? '';
  const relsName = part.replace(/([^/]+)$/, '_rels/$1.rels');
  let docRels = (await zip.file(relsName)?.async('string')) ?? '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"></Relationships>';
  const out = body.replace(/(<wps:spPr\b[^>]*>)((?:(?!<\/wps:spPr>)[\s\S])*)(<\/wps:spPr>\s*<wps:style>(?:(?!<\/wps:style>)[\s\S])*?<a:fillRef idx="(1\d\d\d)"[^>]*>([\s\S]*?)<\/a:fillRef>)/g, (all, open, props, rest, idx, color) => {
    if (/<a:(?:noFill|solidFill|gradFill|blipFill|pattFill|grpFill)\b/.test(props.replace(/<a:ln\b[\s\S]*?<\/a:ln>/g, ''))) return all;
    const el = list[Number(idx) - 1001];
    if (!el) return all;
    const base = color.replace(/\/>\s*$|<\/a:\w+>\s*$/, '');
    let fill = new XMLSerializer().serializeToString(el).replace(/<a:schemeClr val="phClr"\s*(\/?)>/g, (_, end) => (/\/>\s*$/.test(color) ? `${base}${end ? '/' : ''}>` : color));
    const embed = /r:embed="([^"]*)"/.exec(fill)?.[1];
    if (embed) {
      const target = [...themeRels.matchAll(/<Relationship\b[^>]*>/g)].map((m) => m[0]).find((r) => r.includes(`Id="${embed}"`))?.match(/Target="([^"]*)"/)?.[1];
      if (!target) return all;
      const id = `rIdTheme${embed}`;
      if (!docRels.includes(`"${id}"`)) docRels = docRels.replace('</Relationships>', `<Relationship Id="${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="${target.replace(/^\.\.\//, '')}"/></Relationships>`);
      fill = fill.replace(`r:embed="${embed}"`, `r:embed="${id}"`);
    }
    const at = props.search(/<a:(?:ln|effectLst|effectDag|scene3d|sp3d|extLst)\b/);
    return open + (at < 0 ? props + fill : props.slice(0, at) + fill + props.slice(at)) + rest;
  });
  if (out !== body) zip.file(relsName, docRels);
  return out;
}

// "텍스트 채우기" 효과로 정한 글자색. 엔진은 모르고 옛 워드용으로 적어 둔 색(흔히 흰색)으로 그린다.
function textFills(xml, theme) {
  if (!xml.includes('<w14:textFill>')) return xml;
  const scheme = themeColors(theme?.doc);
  return xml.replace(/<w:rPr>(?:(?!<\/?w:rPr>)[\s\S])*?<w14:textFill>([\s\S]*?)<\/w14:textFill>(?:(?!<\/?w:rPr>)[\s\S])*?<\/w:rPr>/g, (all, fill) => {
    const node = new DOMParser().parseFromString(`<x xmlns:w14="w14">${fill}</x>`, 'application/xml').documentElement;
    const box = node.getElementsByTagNameNS('*', 'solidFill')[0] ?? [...node.getElementsByTagNameNS('*', 'gs')][0];
    const hex = colorOf(box, scheme);
    if (!hex) return all;
    const color = `<w:color w:val="${hex}"/>`;
    if (/<w:color\b[^>]*\/>/.test(all)) return all.replace(/<w:color\b[^>]*\/>/, color);
    return all.replace(/(?=<w:(?:spacing|w|kern|position|sz|szCs|highlight|u|effect|bdr|shd|fitText|vertAlign|rtl|cs|em|lang|eastAsianLayout|specVanish|oMath)\b|<w14:|<\/w:rPr>)/, color);
  });
}

async function readTheme(zip) {
  const path = Object.keys(zip.files).find((n) => /^word\/theme\/theme\d*\.xml$/.test(n));
  return path ? { path, doc: new DOMParser().parseFromString(await zip.file(path).async('string'), 'application/xml') } : null;
}

/** { bytes, marks, splitWords }. splitWords 면 한글도 글자 단위로 줄을 바꾼다. marks 가 있으면 한 번 배치한 뒤 resolveStyleRefs 를 거쳐야 한다. */
export async function fixDocx(bytes) {
  const same = { bytes, marks: null };
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return same;
  try {
    const zip = await JSZip.loadAsync(bytes);
    const read = async (name) => (await zip.file(name)?.async('string')) ?? '';
    const [settings, styles, body] = await Promise.all(['word/settings.xml', 'word/styles.xml', 'word/document.xml'].map(read));
    if (!body) {
      // ODF: 워드가 저장했고 "글자 단위 줄바꿈"이 없을 때만 낱말을 지킨다(LibreOffice 문서는 글자 단위로 나뉜다)
      const odf = await Promise.all(['content.xml', 'styles.xml', 'meta.xml'].map(read));
      return odf[0] ? { ...same, splitWords: !/MicrosoftOffice/.test(odf[2]) || /style:line-break="normal"/.test(odf[0] + odf[1]) } : same;
    }
    const after = { 'word/settings.xml': preferKorean(settings, body) };
    const korean = /[가-힣]/.test(body);
    const outline = unchainOutlines(styles, korean && !styles ? withoutStyles(body) : body);
    if (korean) {
      outline.styles = koreanFonts(outline.styles);
      outline.body = koreanFonts(outline.body);
    }
    const theme = await readTheme(zip);
    const drawn = await drawSmartArt(zip, 'word/document.xml', outline.body);
    const shapes = async (part, xml) => textFills(exactColors(turnFlippedGroups(await themeBackgrounds(zip, xml, part, theme)), themeColors(theme?.doc)), theme);
    after['word/styles.xml'] = textFills(outline.styles, theme);
    after['word/document.xml'] = await shapes('word/document.xml', await flattenSmartArt(zip, outline.body));
    const before = { 'word/settings.xml': settings, 'word/styles.xml': styles, 'word/document.xml': body };
    const marks = await markStyleRefs(zip, styles, body);
    let changed = (await fixCharts(zip)) || !!marks || drawn;
    for (const [name, text] of Object.entries(after)) {
      if (text === before[name]) continue;
      zip.file(name, text);
      changed = true;
    }
    for (const part of Object.keys(zip.files).filter((n) => /^word\/(?:header|footer|footnotes|endnotes)\d*\.xml$/.test(n))) {
      const text = await read(part);
      const fixed = await shapes(part, korean ? koreanFonts(text) : text);
      if (fixed === text) continue;
      zip.file(part, fixed);
      changed = true;
    }
    return changed ? { bytes: await zip.generateAsync({ type: 'uint8array' }), marks } : same;
  } catch (err) {
    console.warn('docx fixups', err);
    return same;
  }
}

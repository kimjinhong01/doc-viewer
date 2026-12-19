// 한글 파일을 rhwp 엔진에 넘기기 전에 손질한다. 엔진이 틀리게 그리는 것만 최소한으로 고친다.
//
//  1. 누름틀: 안내문을 무조건 10pt 로 배치해서, 큰 글자 누름틀의 글자가 겹친다.
//     안내문 이름표를 본문 글과 다르게 바꿔 두면 문서에 적힌 글자 모양을 그대로 쓴다.
//  2. 글맵시: 글자 없이 색 막대로 그린다 (hwpx 는 통째로 빠뜨린다). 테두리에 표시 색을 넣어 두었다가
//     그려진 뒤에 그 자리를 진짜 글자로 바꾼다 (paintTextArt).
//  3. 표 하나가 쪽을 꽉 채우는 서식: 한글은 그대로 첫 쪽에 두는데 엔진은 다음 쪽으로 밀어서 첫 쪽이 빈다.
//     문단이 하나뿐인 구역에서만, 표가 들어갈 만큼 아래 여백을 줄인다.
//
// 손질에 실패하면 원래 파일을 그대로 쓴다.

const PARA_HEADER = 0x42;
const PARA_TEXT = 0x43;
const CTRL_HEADER = 0x47;
const PAGE_DEF = 0x49;
const SHAPE_COMPONENT = 0x4c;
const TEXT_ART = 0x5a;

// 문서에서 쓸 일이 없는 색 계열: #fe01xx, #fe02xx …
const MARK = /^#fe([0-3][0-9a-f])([0-9a-f]{2})$/i;
const markOf = (n) => [0xfe, 0x01 + (n >> 8), n & 0xff];
const MAX_MARKS = 0x3e00;

export async function fixHwp(bytes) {
  const arts = [];
  try {
    if (bytes[0] === 0xd0 && bytes[1] === 0xcf) return { bytes: (await fixBinary(bytes, arts)) ?? bytes, arts };
    if (bytes[0] === 0x50 && bytes[1] === 0x4b) return { bytes: (await fixZip(bytes, arts)) ?? bytes, arts };
  } catch (err) {
    console.warn('hwp fixups', err);
  }
  return { bytes, arts: [] };
}

/* ---------- HWP 5.0 (OLE) ---------- */

async function fixBinary(bytes, arts) {
  const [{ default: CFB }, pako] = await Promise.all([import('cfb'), import('pako')]);
  const cfb = CFB.read(bytes, { type: 'buffer' });
  const header = CFB.find(cfb, '/FileHeader')?.content;
  if (!header) return null;
  const flags = header[36];
  if (flags & 0b110) return null; // 암호·배포용 문서는 본문이 암호화돼 있다
  let changed = false;
  cfb.FullPaths.forEach((path, i) => {
    if (!/\/BodyText\/Section\d+$/.test(path)) return;
    const entry = cfb.FileIndex[i];
    const raw = Uint8Array.from(entry.content);
    const data = flags & 1 ? pako.inflateRaw(raw) : raw;
    if (!fixSection(data, arts)) return;
    entry.content = flags & 1 ? pako.deflateRaw(data) : data;
    entry.size = entry.content.length;
    changed = true;
  });
  return changed ? new Uint8Array(CFB.write(cfb, { type: 'array' })) : null;
}

// 길이를 바꾸지 않고 제자리에서 고친다.
function fixSection(d, arts) {
  const v = new DataView(d.buffer, d.byteOffset, d.byteLength);
  const utf16 = new TextDecoder('utf-16le');
  let changed = false;
  let page = null;
  let paras = 0;
  let tallest = 0;
  let paraText = '';
  let shape = null;
  for (let p = 0; p + 4 <= d.length; ) {
    const head = v.getUint32(p, true);
    const tag = head & 0x3ff;
    const level = (head >>> 10) & 0x3ff;
    let size = head >>> 20;
    p += 4;
    if (size === 0xfff) {
      size = v.getUint32(p, true);
      p += 4;
    }
    const end = p + size;
    if (end > d.length) break;

    if (tag === PARA_HEADER && level === 0) paras++;
    if (tag === PARA_TEXT) {
      paraText = utf16.decode(d.subarray(p, end));
    } else if (tag === PAGE_DEF && size >= 40) {
      const [width, height, , , top, bottom] = Array.from({ length: 6 }, (_, k) => v.getUint32(p + k * 4, true));
      const landscape = v.getUint32(p + 36, true) & 1;
      page ??= { at: p + 20, bottom, body: (landscape ? width : height) - top - bottom };
    } else if (tag === CTRL_HEADER && size >= 4) {
      const id = v.getUint32(p, true);
      if (id === ctrl('%clk') && size > 11) {
        const at = p + 11;
        const len = v.getUint16(p + 9, true);
        const command = utf16.decode(d.subarray(at, Math.min(end, at + len * 2)));
        const guide = guideRange(command);
        if (guide && paraText.includes(command.slice(guide[0], guide[1]))) {
          v.setUint16(at + (guide[1] - 1) * 2, 0x200b, true);
          changed = true;
        }
      } else if (id === ctrl('tbl ') && size >= 36) {
        // 표의 높이 + 위아래 바깥 여백
        if (level === 1) tallest = Math.max(tallest, v.getUint32(p + 20, true) + v.getUint16(p + 32, true) + v.getUint16(p + 34, true));
      }
    } else if (tag === SHAPE_COMPONENT) {
      shape = { p, size };
    } else if (tag === TEXT_ART && shape && arts.length < MAX_MARKS) {
      const art = readTextArt(v, d, p, end, utf16);
      const line = lineOffset(v, shape);
      if (art && line) {
        const [r, g, b] = [d[line], d[line + 1], d[line + 2]];
        const attr = v.getUint32(line + 8, true);
        art.stroke = attr & 0x3f ? { color: `rgb(${r},${g},${b})`, width: v.getInt32(line + 4, true) / 75 } : null;
        d.set(markOf(arts.length), line);
        v.setInt32(line + 4, 75, true);
        v.setUint32(line + 8, (attr & ~0x3f) | 1, true);
        arts.push(art);
        changed = true;
      }
      shape = null;
    }
    p = end;
  }
  const over = page ? tallest - page.body : 0;
  if (paras === 1 && over > 0 && over < page.bottom) {
    v.setUint32(page.at, Math.max(0, page.bottom - over - 1000), true); // 1000 = 줄 간격 몫
    changed = true;
  }
  return changed;
}

const ctrl = (s) => ((s.charCodeAt(0) << 24) | (s.charCodeAt(1) << 16) | (s.charCodeAt(2) << 8) | s.charCodeAt(3)) >>> 0;

// 누름틀 명령에서 안내문이 있는 자리. 새 형식 "Clickhere:set:46:Direction:wstring:4:안내문 …", 옛 형식 "안내문;도움말;…"
function guideRange(command) {
  const m = /Direction:wstring:(\d+):/.exec(command);
  if (m) {
    const from = m.index + m[0].length;
    return +m[1] > 0 ? [from, from + +m[1]] : null;
  }
  const semi = command.indexOf(';');
  return semi > 0 ? [0, semi] : null;
}

// 그리기 개체 공통 속성 안에서 테두리 정보가 시작하는 자리
function lineOffset(v, { p, size }) {
  const twice = v.getUint32(p, true) === v.getUint32(p + 4, true);
  const matrices = p + (twice ? 8 : 4) + 42;
  if (matrices + 2 > p + size) return 0;
  const at = matrices + 2 + 48 + v.getUint16(matrices, true) * 96;
  return at + 13 <= p + size ? at : 0;
}

function readTextArt(v, d, p, end, utf16) {
  let at = p + 32; // 네 꼭짓점
  const str = () => {
    const n = v.getUint16(at, true);
    const s = utf16.decode(d.subarray(at + 2, at + 2 + n * 2));
    at += 2 + n * 2;
    return s;
  };
  const text = str();
  const font = str();
  const style = str();
  if (!text.trim() || at + 24 > end) return null;
  const n = (k) => v.getInt32(at + k * 4, true);
  return {
    text,
    font,
    bold: /bold/i.test(style),
    italic: /italic|oblique/i.test(style),
    align: n(4),
    shadow: n(5) ? { x: n(6), y: n(7), color: `rgb(${d[at + 32]},${d[at + 33]},${d[at + 34]})` } : null,
  };
}

/* ---------- HWPX (ZIP + XML) ---------- */

async function fixZip(bytes, arts) {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(bytes);
  let changed = false;
  for (const part of zip.file(/^Contents\/section\d+\.xml$/)) {
    const xml = await part.async('string');
    const fixed = fixSectionXml(xml, arts);
    if (fixed === xml) continue;
    zip.file(part.name, fixed);
    changed = true;
  }
  return changed ? await zip.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }) : null;
}

function fixSectionXml(xml, arts) {
  let out = xml.replace(/<hp:fieldBegin\b[^>]*type="CLICK_?HERE"[\s\S]*?<\/hp:fieldBegin>/g, (field) => {
    let guide = /name="Direction"[^>]*>([^<]+)</.exec(field)?.[1];
    if (!guide) {
      const command = /name="Command"[^>]*>([^<]+)</.exec(field)?.[1] ?? '';
      const range = guideRange(command);
      if (range) guide = command.slice(...range);
    }
    if (!guide || !xml.includes(`>${guide}<`)) return field;
    const changed = `${guide.slice(0, -1)}\u200b`;
    return field.replace(/(name="(Direction|Command)"[^>]*>)([^<]+)/g, (m, head, kind, text) => {
      if (kind === 'Direction') return text === guide ? head + changed : m;
      const range = guideRange(text);
      return range && text.slice(...range) === guide ? head + text.slice(0, range[0]) + changed + text.slice(range[1]) : m;
    });
  });
  out = out.replace(/<hp:textart\b[\s\S]*?<\/hp:textart>/g, (el) => {
    const attr = (s, k) => new RegExp(`\\b${k}="([^"]*)"`).exec(s)?.[1];
    const pr = /<hp:textartPr\b[^>]*>/.exec(el)?.[0] ?? '';
    const line = /<hp:lineShape\b[^>]*>/.exec(el)?.[0];
    const text = unescapeXml(attr(el.slice(0, el.indexOf('>')), 'text') ?? '');
    if (!line || !text.trim() || arts.length >= MAX_MARKS) return el;
    const shadow = /<hp:shadow\b[^>]*>/.exec(el.slice(el.indexOf(pr)))?.[0];
    const style = attr(pr, 'fontStyle') ?? '';
    arts.push({
      text,
      font: unescapeXml(attr(pr, 'fontName') ?? ''),
      bold: /bold/i.test(style),
      italic: /italic|oblique/i.test(style),
      align: 0,
      shadow: shadow && !/^NONE$/i.test(attr(shadow, 'type') ?? 'NONE') ? { x: +attr(shadow, 'offsetX') || 0, y: +attr(shadow, 'offsetY') || 0, color: attr(shadow, 'color') } : null,
      stroke: /^NONE$/i.test(attr(line, 'style') ?? 'NONE') ? null : { color: attr(line, 'color'), width: (+attr(line, 'width') || 0) / 75 },
    });
    const mark = `#${markOf(arts.length - 1).map((c) => c.toString(16).padStart(2, '0')).join('').toUpperCase()}`;
    const marked = line
      .replace(/\bcolor="[^"]*"/, `color="${mark}"`)
      .replace(/\bwidth="[^"]*"/, 'width="75"')
      .replace(/\bstyle="[^"]*"/, 'style="SOLID"');
    // 엔진은 hp:textart 를 모르고 건너뛴다. 같은 자리의 사각형으로 바꿔서 자리를 잡게 한다.
    return el
      .replace(line, marked)
      .replace(/<hp:textartPr\b[^>]*\/>|<hp:textartPr\b[\s\S]*?<\/hp:textartPr>/, '')
      .replace(/<hp:outline\b[^>]*\/>|<hp:outline\b[\s\S]*?<\/hp:outline>/, '')
      .replace(/^<hp:textart\b[^>]*>/, (open) => open.replace('<hp:textart', '<hp:rect ratio="0"').replace(/\s(text|ratio)="[^"]*"(?=[\s>])/g, (a, k) => (k === 'text' ? '' : a)))
      .replace(/<\/hp:textart>$/, '</hp:rect>');
  });
  return out;
}

const unescapeXml = (s) => s.replace(/&(?:#(\d+)|#x([\da-f]+)|(lt|gt|quot|apos|amp));/gi, (m, d, h, k) => (k ? ({ lt: '<', gt: '>', quot: '"', apos: "'", amp: '&' })[k] ?? m : String.fromCodePoint(d ? Number(d) : parseInt(h, 16))));

/* ---------- 그려진 쪽에서 글맵시 자리를 글자로 바꾸기 ---------- */

const SVG = 'http://www.w3.org/2000/svg';
const FALLBACK = "'함초롬돋움','Malgun Gothic','맑은 고딕','Noto Sans KR','Apple SD Gothic Neo',sans-serif";
const EM = 100;
let ctx = null;

export async function paintTextArt(svg, arts) {
  if (!arts.length) return;
  for (const el of svg.querySelectorAll('[stroke]')) {
    const m = MARK.exec(el.getAttribute('stroke'));
    const art = m && arts[((parseInt(m[1], 16) - 1) << 8) | parseInt(m[2], 16)];
    if (!art) continue;
    const box = boxOf(el);
    if (box) el.replaceWith(await textArt(art, box, el));
    else el.setAttribute('stroke', art.stroke?.color ?? 'none');
  }
}

function boxOf(el) {
  const n = (k) => parseFloat(el.getAttribute(k)) || 0;
  if (el.localName === 'rect') return n('width') > 0 && n('height') > 0 ? { x: n('x'), y: n('y'), w: n('width'), h: n('height') } : null;
  const nums = (el.getAttribute('points') ?? el.getAttribute('d') ?? '').match(/-?\d+(\.\d+)?/g)?.map(Number);
  if (!nums || nums.length < 6) return null;
  const xs = nums.filter((_, i) => i % 2 === 0);
  const ys = nums.filter((_, i) => i % 2 === 1);
  const [x, y] = [Math.min(...xs), Math.min(...ys)];
  return { x, y, w: Math.max(...xs) - x, h: Math.max(...ys) - y };
}

// 글맵시는 글자를 상자 크기에 맞게 늘인다.
async function textArt(art, box, el) {
  const family = `${art.font ? `'${art.font.replace(/['"\\]/g, '')}',` : ''}${FALLBACK}`;
  const font = `${art.italic ? 'italic ' : ''}${art.bold ? 'bold ' : ''}${EM}px ${family}`;
  await document.fonts.load(font, art.text).catch(() => {});
  ctx ??= document.createElement('canvas').getContext('2d');
  ctx.font = font;
  const lines = art.text.split(/\r\n|\r|\n/);
  const sizes = lines.map((t) => ctx.measureText(t || ' '));
  const left = Math.min(...sizes.map((s) => -s.actualBoundingBoxLeft));
  const width = Math.max(...sizes.map((s) => s.actualBoundingBoxRight)) - left || EM;
  const ascent = Math.max(...sizes.map((s) => s.actualBoundingBoxAscent)) || EM * 0.8;
  const descent = Math.max(...sizes.map((s) => s.actualBoundingBoxDescent)) || 0;
  const step = (ascent + descent) * 1.1;
  const sx = box.w / width;
  const sy = box.h / (ascent + descent + step * (lines.length - 1));

  const g = document.createElementNS(SVG, 'g');
  const transform = el.getAttribute('transform');
  if (transform) g.setAttribute('transform', transform);
  const layer = (fill, dx, dy, stroke) => {
    const inner = document.createElementNS(SVG, 'g');
    inner.setAttribute('transform', `translate(${box.x + dx} ${box.y + dy}) scale(${sx} ${sy})`);
    lines.forEach((t, i) => {
      const node = document.createElementNS(SVG, 'text');
      node.setAttribute('x', -left);
      node.setAttribute('y', ascent + step * i);
      node.setAttribute('font-family', family);
      node.setAttribute('font-size', EM);
      if (art.bold) node.setAttribute('font-weight', 'bold');
      if (art.italic) node.setAttribute('font-style', 'italic');
      node.setAttribute('fill', fill);
      if (stroke?.width > 0) {
        node.setAttribute('stroke', stroke.color);
        node.setAttribute('stroke-width', stroke.width);
        node.setAttribute('vector-effect', 'non-scaling-stroke');
        node.setAttribute('paint-order', 'stroke');
      }
      node.textContent = t;
      inner.append(node);
    });
    g.append(inner);
  };
  // 글자는 100px 좌표에서 늘여 그리므로, 쪽 좌표로 적힌 그러데이션은 거꾸로 옮겨 준다.
  let fill = el.getAttribute('fill') ?? '#000';
  const gradient = /^url\(#(.+)\)$/.exec(fill) && el.ownerSVGElement?.querySelector(`#${CSS.escape(/^url\(#(.+)\)$/.exec(fill)[1])}`);
  if (gradient?.getAttribute('gradientUnits') === 'userSpaceOnUse') {
    const copy = gradient.cloneNode(true);
    copy.id = `${gradient.id}-art`;
    const back = `scale(${1 / sx} ${1 / sy}) translate(${-box.x} ${-box.y})`;
    copy.setAttribute('gradientTransform', `${back} ${gradient.getAttribute('gradientTransform') ?? ''}`.trim());
    gradient.after(copy);
    fill = `url(#${copy.id})`;
  }
  if (art.shadow) layer(art.shadow.color, (box.w * art.shadow.x) / 100, (box.h * art.shadow.y) / 100);
  layer(fill, 0, 0, art.stroke);
  for (const k of ['opacity', 'fill-opacity']) if (el.hasAttribute(k)) g.setAttribute(k, el.getAttribute(k));
  return g;
}

// 글꼴 파일(TTF, OTF, TTC, WOFF): 설치하지 않고 모양을 미리 본다.
import { createZoomBox } from '../core/paged.js';

const SAMPLES = ['다람쥐 헌 쳇바퀴에 타고파', '키스의 고유조건은 입술끼리 만나야 하고 특별한 기술은 필요치 않다.', 'The quick brown fox jumps over the lazy dog.', '0123456789 ₩$€ %&@ !? ( ) [ ] “ ” ‘ ’'];

// 글꼴 묶음(TTC)은 브라우저가 못 여는 일이 많아 첫 글꼴만 꺼내 혼자 쓸 수 있는 파일로 만든다.
function firstOfCollection(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const at = v.getUint32(12);
  const n = v.getUint16(at + 4);
  const tables = Array.from({ length: n }, (_, i) => at + 12 + i * 16);
  let size = 12 + n * 16;
  for (const t of tables) size += (v.getUint32(t + 12) + 3) & ~3;
  const out = new Uint8Array(size);
  const o = new DataView(out.buffer);
  out.set(bytes.subarray(at, at + 12 + n * 16));
  let pos = 12 + n * 16;
  tables.forEach((t, i) => {
    const from = v.getUint32(t + 8);
    const len = v.getUint32(t + 12);
    out.set(bytes.subarray(from, from + len), pos);
    o.setUint32(12 + i * 16 + 8, pos);
    pos += (len + 3) & ~3;
  });
  return out;
}

// 이름표(name)에서 글꼴 이름을 읽는다. 한국어 이름이 있으면 그것을 쓴다.
function readNames(bytes) {
  const names = {};
  try {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    for (let i = 0, n = v.getUint16(4); i < n; i++) {
      const t = 12 + i * 16;
      if (v.getUint32(t) !== 0x6e616d65) continue;
      const base = v.getUint32(t + 8);
      const strings = base + v.getUint16(base + 4);
      for (let k = 0, c = v.getUint16(base + 2); k < c; k++) {
        const r = base + 6 + k * 12;
        const [platform, , lang, id, len, off] = [0, 2, 4, 6, 8, 10].map((x) => v.getUint16(r + x));
        if (platform !== 3) continue;
        const rank = lang === 0x412 ? 2 : lang === 0x409 ? 1 : 0;
        if (names[id]?.rank >= rank) continue;
        names[id] = { rank, text: new TextDecoder('utf-16be').decode(bytes.subarray(strings + off, strings + off + len)) };
      }
    }
  } catch {}
  return (id) => names[id]?.text?.trim();
}

let serial = 0;

export default async function openFont({ container, bytes, name }) {
  let data = bytes;
  if (bytes[0] === 0x74 && bytes[1] === 0x74 && bytes[2] === 0x63 && bytes[3] === 0x66) data = firstOfCollection(bytes);
  const family = `preview-font-${++serial}`;
  const face = new FontFace(family, data.buffer.slice(data.byteOffset, data.byteOffset + data.byteLength));
  try {
    await face.load();
  } catch (err) {
    console.warn(err);
    throw Object.assign(new Error('글꼴 파일이 손상됐거나 읽을 수 없는 방식이에요.'), { userFacing: true });
  }
  document.fonts.add(face);
  const nameOf = readNames(data);

  const box = createZoomBox(container);
  box.el.classList.add('font-box');
  const card = document.createElement('article');
  card.className = 'font-card';
  const title = document.createElement('h1');
  title.textContent = nameOf(4) || nameOf(1) || name;
  title.style.fontFamily = `"${family}"`;
  const meta = document.createElement('p');
  meta.className = 'font-meta';
  meta.textContent = [nameOf(4) || name, nameOf(2), nameOf(5), nameOf(9) || nameOf(8)].filter(Boolean).join(' · ');
  card.append(title, meta);
  for (const size of [48, 32, 22, 16]) {
    const group = document.createElement('section');
    const label = document.createElement('span');
    label.textContent = `${size}px`;
    group.append(label);
    for (const s of SAMPLES) {
      const p = document.createElement('p');
      p.textContent = s;
      p.style.cssText = `font:${size}px/1.4 "${family}"`;
      group.append(p);
    }
    card.append(group);
  }
  box.el.append(card);
  box.measure();
  return {
    pageCount: 0,
    fit: 'shrink',
    contentSize: () => box.size(),
    setZoom: (z) => box.setZoom(z),
    goToPage() {},
    textRoot: () => card,
    destroy: () => document.fonts.delete(face),
  };
}

// ZIP 목차를 읽고 필요한 파일만 푼다.
// 윈도우에서 만든 ZIP 은 한글 파일 이름이 CP949 로 들어 있는 일이 많아 이름을 직접 풀어낸다.
import { inflateRaw } from 'pako';

const MAX_ENTRY = 1024 * 1024 * 1024; // 압축 폭탄으로 메모리가 바닥나지 않게

function decodeName(raw, utf8) {
  if (utf8) return new TextDecoder().decode(raw).normalize('NFC');
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(raw).normalize('NFC');
  } catch {
    return new TextDecoder('euc-kr').decode(raw);
  }
}

export function readZip(bytes) {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 22 - 0xffff); i--) {
    if (v.getUint32(i, true) === 0x06054b50) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error('zip directory not found');
  let count = v.getUint16(end + 10, true);
  let p = v.getUint32(end + 16, true);
  // ZIP64: 파일이 아주 많거나 큰 경우
  if ((count === 0xffff || p === 0xffffffff) && end >= 20 && v.getUint32(end - 20, true) === 0x07064b50) {
    const at = Number(v.getBigUint64(end - 12, true));
    if (at + 56 <= bytes.length && v.getUint32(at, true) === 0x06064b50) {
      count = Number(v.getBigUint64(at + 32, true));
      p = Number(v.getBigUint64(at + 48, true));
    }
  }
  const entries = [];
  for (let k = 0; k < count && p + 46 <= bytes.length && v.getUint32(p, true) === 0x02014b50; k++) {
    const flags = v.getUint16(p + 8, true);
    const method = v.getUint16(p + 10, true);
    let packed = v.getUint32(p + 20, true);
    let size = v.getUint32(p + 24, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    let offset = v.getUint32(p + 42, true);
    const name = decodeName(bytes.subarray(p + 46, p + 46 + nameLen), !!(flags & 0x800)).replace(/\\/g, '/');
    for (let x = p + 46 + nameLen, stop = x + extraLen; x + 4 <= stop; x += 4 + v.getUint16(x + 2, true)) {
      if (v.getUint16(x, true) !== 1) continue;
      let q = x + 4;
      const take = () => Number(v.getBigUint64((q += 8) - 8, true));
      if (size === 0xffffffff) size = take();
      if (packed === 0xffffffff) packed = take();
      if (offset === 0xffffffff) offset = take();
    }
    entries.push({
      index: k,
      name,
      size,
      dir: name.endsWith('/'),
      encrypted: !!(flags & 1),
      plain: !(flags & 1) && (method === 0 || method === 8),
      read() {
        if (size > MAX_ENTRY) throw new Error('entry too large');
        const from = offset + 30 + v.getUint16(offset + 26, true) + v.getUint16(offset + 28, true);
        const raw = bytes.subarray(from, from + packed);
        if (method === 0) return raw.slice();
        const out = inflateRaw(raw);
        if (!out) throw new Error('inflate failed');
        return out;
      },
    });
    p += 46 + nameLen + extraLen + v.getUint16(p + 32, true);
  }
  return entries;
}

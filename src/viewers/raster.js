// 브라우저가 직접 못 여는 그림: 아이폰 사진(HEIC), 스캔·팩스(TIFF, 여러 쪽), 포토샵(PSD)
import { PagedView, pagedApi } from '../core/paged.js';

const fail = (msg) => Object.assign(new Error(msg), { userFacing: true });
const MAX_PIXELS = 16_000_000; // iOS Safari 캔버스 한계 근처

function toCanvas(image) {
  const canvas = document.createElement('canvas');
  canvas.width = image.width;
  canvas.height = image.height;
  canvas.getContext('2d').putImageData(image, 0, 0);
  return canvas;
}

function shrink(source) {
  const k = Math.min(1, Math.sqrt(MAX_PIXELS / (source.width * source.height)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(source.width * k));
  canvas.height = Math.max(1, Math.round(source.height * k));
  const g = canvas.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(source, 0, 0, canvas.width, canvas.height);
  return canvas;
}

const copy = (bytes) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);

async function heic(bytes) {
  let source;
  try {
    source = await createImageBitmap(new Blob([bytes], { type: 'image/heic' })); // 사파리는 직접 연다
  } catch {
    const { decode } = await import('@discourse/heic');
    try {
      source = toCanvas(await decode(copy(bytes)));
    } catch (err) {
      if (/fetch|wasm|network/i.test(String(err?.message ?? err)) && !navigator.onLine) err.pieceMissing = true;
      throw err;
    }
  }
  return [{ w: source.width, h: source.height, draw: () => shrink(source) }];
}

// 색을 따로따로(빨강 전체, 초록 전체, 파랑 전체) 저장한 TIFF 를 보통 순서로 섞는다
function joinPlanes(decode, page, w, h) {
  const n = page.t277[0];
  const deep = page.t258?.[0] ?? 8;
  const step = deep / 8;
  const size = w * h * step;
  const [where, length] = page.t322 ? ['t324', 't325'] : ['t273', 't279'];
  const each = page[where]?.length / n;
  const unread = () => fail('아직 지원하지 않는 방식으로 저장된 TIFF 그림이에요.');
  if (!Number.isInteger(step) || !Number.isInteger(each) || page[length]?.length !== each * n) throw unread();
  const out = new Uint8Array(size * n);
  for (let c = 0; c < n; c++) {
    // 색 하나를 흑백 그림 한 장처럼 푼다
    const one = { ...page, t277: [1], t258: [deep], t262: [1], t284: [1], [where]: page[where].slice(c * each, (c + 1) * each), [length]: page[length].slice(c * each, (c + 1) * each) };
    delete one.data;
    decode(one);
    if (!one.data || one.data.length < size) throw unread();
    for (let i = 0; i < w * h; i++) for (let b = 0; b < step; b++) out[(i * n + c) * step + b] = one.data[i * step + b];
    Object.assign(page, { isLE: one.isLE, width: one.width, height: one.height });
  }
  page.data = out;
}

const TIFF_PACKING = new Set([1, 2, 3, 4, 5, 6, 7, 8, 32773, 32809, 32946, 34316, 34713, 34676, 65000]);
const TIFF_COLORS_UNREAD = new Set([8, 9, 10]); // Lab 계열

async function tiff(bytes) {
  if (bytes[2] === 0x2b || bytes[3] === 0x2b) throw fail('4GB 가 넘는 그림용 방식(BigTIFF)은 아직 열지 못해요.');
  const { default: UTIF } = await import('utif2');
  const buffer = copy(bytes);
  const pages = UTIF.decode(buffer).filter((p) => p.t256 && p.t257 && !(p.t254?.[0] & 1)); // 미리보기용 작은 그림은 뺀다
  // 풀지 못하는 방식은 엔진이 오류 없이 깨진 그림을 내놓으므로 미리 가려낸다
  const bad = pages.find((p) => !TIFF_PACKING.has(p.t259?.[0] ?? 1) || TIFF_COLORS_UNREAD.has(p.t262?.[0]));
  if (bad) throw fail('아직 지원하지 않는 방식으로 저장된 TIFF 그림이에요.');
  return pages.map((page) => {
    const way = page.t274?.[0] ?? 1; // 찍은 방향
    const w = page.t256[0];
    const h = page.t257[0];
    // 팩스처럼 가로·세로 해상도가 다른 그림은 비율을 맞춘다
    const xr = page.t282?.[0] || 1;
    const yr = page.t283?.[0] || 1;
    const ratio = xr / yr > 0.2 && xr / yr < 5 ? xr / yr : 1;
    return {
      ...(way > 4 ? { w: h * ratio, h: w } : { w, h: h * ratio }),
      draw() {
        if (page.t284?.[0] === 2 && page.t277?.[0] > 1) joinPlanes((p) => UTIF.decodeImage(buffer, p), page, w, h);
        else UTIF.decodeImage(buffer, page);
        const rgba = UTIF.toRGBA8(page);
        const image = new ImageData(new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, w * h * 4), w, h);
        delete page.data;
        return shrink(upright(toCanvas(image), way));
      },
    };
  });
}

// EXIF/TIFF 방향 값(1~8)대로 바로 세운다
function upright(source, way) {
  if (!(way > 1 && way < 9)) return source;
  const { width: w, height: h } = source;
  const canvas = document.createElement('canvas');
  canvas.width = way > 4 ? h : w;
  canvas.height = way > 4 ? w : h;
  const g = canvas.getContext('2d');
  g.setTransform(...[[1, 0, 0, 1, 0, 0], [-1, 0, 0, 1, w, 0], [-1, 0, 0, -1, w, h], [1, 0, 0, -1, 0, h], [0, 1, 1, 0, 0, 0], [0, 1, -1, 0, h, 0], [0, -1, -1, 0, h, w], [0, -1, 1, 0, 0, w]][way - 1]);
  g.drawImage(source, 0, 0);
  return canvas;
}

async function psd(bytes) {
  const { readPsd } = await import('ag-psd');
  const doc = readPsd(copy(bytes), { skipLayerImageData: true, skipThumbnail: true });
  if (!doc.canvas) throw fail('미리보기가 들어 있지 않은 포토샵 파일이에요. 포토샵에서 “호환성 최대화”로 저장하면 볼 수 있어요.');
  return [{ w: doc.width, h: doc.height, draw: () => shrink(doc.canvas) }];
}

function turned(source, turn) {
  if (!turn) return source;
  const side = turn % 180 !== 0;
  const canvas = document.createElement('canvas');
  canvas.width = side ? source.height : source.width;
  canvas.height = side ? source.width : source.height;
  const g = canvas.getContext('2d');
  g.translate(canvas.width / 2, canvas.height / 2);
  g.rotate((turn * Math.PI) / 180);
  g.drawImage(source, -source.width / 2, -source.height / 2);
  return canvas;
}

const KINDS = { psd: () => psd, psb: () => psd, wmf: () => metafile, emf: () => metafile };
const RAW = new Set(['cr2', 'cr3', 'nef', 'nrw', 'arw', 'srf', 'sr2', 'dng', 'raf', 'orf', 'rw2', 'pef', 'srw', 'raw', '3fr', 'erf', 'kdc', 'mos', 'mrw', 'x3f']);

export default async function openRaster({ container, scroller, bytes, ext, onPageChange }) {
  const kind = RAW.has(ext) ? cameraRaw : bytes[0] === 0x38 ? psd : bytes[4] === 0x66 && bytes[5] === 0x74 ? heic : KINDS[ext]?.() ?? tiff;
  let pages;
  try {
    pages = await kind(bytes, ext);
  } catch (err) {
    if (err?.userFacing || err?.pieceMissing) throw err;
    console.warn(err);
    throw fail('그림 파일이 손상됐거나 지원하지 않는 방식으로 저장됐어요.');
  }
  if (!pages.length) throw fail('그림이 들어 있지 않은 파일이에요.');
  return openPictures({ container, scroller, onPageChange, pages });
}

// 그림 여러 장을 쪽처럼 이어 보여 준다 (여러 쪽 TIFF, 만화 묶음 CBZ 등)
export function openPictures({ container, scroller, onPageChange, pages, more }) {
  let turn = 0;
  const clear = (el) => {
    for (const c of el.querySelectorAll('canvas')) c.width = c.height = 0;
    el.replaceChildren();
  };
  const draw = async (i) => turned(await pages[i].draw(), turn);
  const view = new PagedView({
    container,
    scroller,
    onPageChange,
    rerenderOnZoom: false,
    sizes: pages.map(({ w, h }) => ({ w, h })),
    async renderPage(i, el) {
      const canvas = await draw(i);
      if (pages[i].measure) view.updateSize(i, ...(turn % 180 ? [pages[i].h, pages[i].w] : [pages[i].w, pages[i].h]));
      el.replaceChildren(canvas);
    },
    releasePage: (i, el) => clear(el),
  });
  return pagedApi(view, {
    fit: pages.length > 1 ? 'auto' : 'page',
    maxAutoZoom: 1,
    picture: pages.length === 1,
    draw,
    rotate(deg) {
      turn = (turn + deg + 360) % 360;
      view.updateSizes(view.pages.map((p, i) => ({ i, w: p.h, h: p.w })));
      view.refresh();
    },
    ...more,
  });
}

// 카메라 원본(RAW): 파일 안에 카메라가 넣어 둔 JPEG 가운데 가장 큰 것을 보여 준다.
async function cameraRaw(bytes, ext) {
  let best = null;
  for (let i = 0; i + 3 < bytes.length; i++) {
    if (bytes[i] !== 0xff || bytes[i + 1] !== 0xd8 || bytes[i + 2] !== 0xff) continue;
    const size = jpegSize(bytes, i);
    if (size && (!best || size.w * size.h > best.w * best.h)) best = { ...size, at: i };
    if (size) i = size.next - 1;
  }
  if (!best) {
    if (ext === 'dng') return tiff(bytes);
    throw fail('미리보기 사진이 들어 있지 않은 카메라 원본 파일이에요.');
  }
  const turn = orientationOf(bytes);
  // 원본이 방향을 알려 주면 JPEG 쪽 방향 표시는 지운다 (둘 다 쓰면 두 번 돌아간다)
  const source = await createImageBitmap(new Blob([turn ? withoutExif(bytes.slice(best.at)) : bytes.subarray(best.at)], { type: 'image/jpeg' }));
  const image = turned(source, turn);
  return [{ w: image.width, h: image.height, draw: () => shrink(image) }];
}

// JPEG 머리 부분을 따라가 크기를 읽는다. 8비트 기본·점진 방식만 (RAW 자체의 무손실 JPEG 는 브라우저가 못 연다)
function jpegSize(bytes, start) {
  let p = start + 2;
  while (p + 9 < bytes.length) {
    if (bytes[p] !== 0xff) return null;
    const marker = bytes[p + 1];
    const len = (bytes[p + 2] << 8) | bytes[p + 3];
    if (marker >= 0xc0 && marker <= 0xc3) {
      if (marker === 0xc3 || bytes[p + 4] !== 8) return null;
      const h = (bytes[p + 5] << 8) | bytes[p + 6];
      const w = (bytes[p + 7] << 8) | bytes[p + 8];
      return w && h ? { w, h, next: p + 2 + len } : null;
    }
    if (marker === 0xda || marker === 0xd9 || len < 2) return null;
    p += 2 + len;
  }
  return null;
}

function withoutExif(jpeg) {
  for (let p = 2; p + 4 < jpeg.length && jpeg[p] === 0xff && jpeg[p + 1] !== 0xda; p += 2 + ((jpeg[p + 2] << 8) | jpeg[p + 3])) {
    if (jpeg[p + 1] === 0xe1) jpeg[p + 1] = 0xec;
  }
  return jpeg;
}

// TIFF 구조(CR2, NEF, ARW, DNG…)의 첫 목록에서 찍은 방향을 읽는다.
function orientationOf(bytes) {
  const le = bytes[0] === 0x49 && bytes[1] === 0x49;
  if (!le && !(bytes[0] === 0x4d && bytes[1] === 0x4d)) return 0;
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const ifd = v.getUint32(4, le);
  if (ifd + 2 > bytes.length) return 0;
  for (let i = 0, n = v.getUint16(ifd, le); i < n && ifd + 14 + i * 12 <= bytes.length; i++) {
    if (v.getUint16(ifd + 2 + i * 12, le) === 0x112) return { 3: 180, 6: 90, 8: 270 }[v.getUint16(ifd + 10 + i * 12, le)] ?? 0;
  }
  return 0;
}

// 윈도우 그림 파일(WMF, EMF)
async function metafile(bytes) {
  const { metafileToPng } = await import('../core/metafile.js');
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let box = null;
  if (bytes.length > 44 && v.getUint32(0, true) === 1) box = [0, 4, 8, 12].map((o) => v.getInt32(24 + o, true)); // EMF
  else if (bytes.length > 22 && v.getUint32(0, true) === 0x9ac6cdd7) box = [0, 2, 4, 6].map((o) => v.getInt16(6 + o, true)); // WMF
  const ratio = box ? Math.abs((box[2] - box[0]) / (box[3] - box[1])) : 0;
  const png = await metafileToPng(bytes, ratio > 0.05 && ratio < 20 ? ratio : 1.4);
  const image = new Image();
  image.src = png;
  await image.decode();
  return [{ w: image.naturalWidth / 2, h: image.naturalHeight / 2, draw: () => shrink(image) }];
}

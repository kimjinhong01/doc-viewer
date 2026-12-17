// 브라우저가 직접 못 여는 그림: 아이폰 사진(HEIC), 스캔·팩스(TIFF, 여러 쪽), 포토샵(PSD)
import { PagedView } from '../core/paged.js';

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
    source = toCanvas(await decode(copy(bytes)));
  }
  return [{ w: source.width, h: source.height, draw: () => shrink(source) }];
}

async function tiff(bytes) {
  const { default: UTIF } = await import('utif2');
  const buffer = copy(bytes);
  const pages = UTIF.decode(buffer).filter((p) => p.t256 && p.t257 && !(p.t254?.[0] & 1)); // 미리보기용 작은 그림은 뺀다
  return pages.map((page) => {
    const w = page.t256[0];
    const h = page.t257[0];
    // 팩스처럼 가로·세로 해상도가 다른 그림은 비율을 맞춘다
    const xr = page.t282?.[0] || 1;
    const yr = page.t283?.[0] || 1;
    const ratio = xr / yr > 0.2 && xr / yr < 5 ? xr / yr : 1;
    return {
      w,
      h: h * ratio,
      draw() {
        UTIF.decodeImage(buffer, page);
        const rgba = UTIF.toRGBA8(page);
        const image = new ImageData(new Uint8ClampedArray(rgba.buffer, rgba.byteOffset, w * h * 4), w, h);
        delete page.data;
        return shrink(toCanvas(image));
      },
    };
  });
}

async function psd(bytes) {
  const { readPsd } = await import('ag-psd');
  const doc = readPsd(copy(bytes), { skipLayerImageData: true, skipThumbnail: true });
  if (!doc.canvas) throw fail('미리보기가 들어 있지 않은 포토샵 파일이에요. 포토샵에서 “호환성 최대화”로 저장하면 볼 수 있어요.');
  return [{ w: doc.width, h: doc.height, draw: () => shrink(doc.canvas) }];
}

export default async function openRaster({ container, scroller, bytes, onPageChange }) {
  const kind = bytes[0] === 0x38 ? psd : bytes[4] === 0x66 && bytes[5] === 0x74 ? heic : tiff;
  let pages;
  try {
    pages = await kind(bytes);
  } catch (err) {
    if (err?.userFacing) throw err;
    console.warn(err);
    throw fail('그림 파일이 손상됐거나 지원하지 않는 방식으로 저장됐어요.');
  }
  if (!pages.length) throw fail('그림이 들어 있지 않은 파일이에요.');

  const clear = (el) => {
    for (const c of el.querySelectorAll('canvas')) c.width = c.height = 0;
    el.replaceChildren();
  };
  const view = new PagedView({
    container,
    scroller,
    onPageChange,
    rerenderOnZoom: false,
    sizes: pages.map(({ w, h }) => ({ w, h })),
    async renderPage(i, el) {
      el.replaceChildren(pages[i].draw());
    },
    releasePage: (i, el) => clear(el),
  });
  return {
    get pageCount() {
      return view.pageCount;
    },
    fit: pages.length > 1 ? 'auto' : 'page',
    maxAutoZoom: 1,
    contentSize: () => view.contentSize(),
    setZoom: (z) => view.setZoom(z),
    goToPage: (i) => view.goToPage(i),
    destroy: () => view.destroy(),
  };
}

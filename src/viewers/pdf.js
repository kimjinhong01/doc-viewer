import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { PagedView } from '../core/paged.js';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const CSS_UNITS = 96 / 72; // PDF 포인트 → CSS px
const MAX_CANVAS_PIXELS = 16_000_000; // iOS Safari 캔버스 한계 근처

export default async function openPdf({ container, scroller, bytes, onPageChange, askPassword, setStatus }) {
  const assets = new URL('./pdfjs/', document.baseURI).href;
  const task = pdfjs.getDocument({
    data: bytes,
    cMapUrl: assets + 'cmaps/',
    cMapPacked: true,
    standardFontDataUrl: assets + 'standard_fonts/',
    wasmUrl: assets + 'wasm/',
    iccUrl: assets + 'iccs/',
    isEvalSupported: false,
    enableXfa: false,
  });

  let cancelled = false;
  task.onPassword = async (update, reason) => {
    const pw = await askPassword(reason === pdfjs.PasswordResponses.INCORRECT_PASSWORD);
    if (pw == null) {
      cancelled = true;
      task.destroy();
    } else update(pw);
  };

  let doc;
  try {
    doc = await task.promise;
  } catch (err) {
    if (cancelled) throw Object.assign(new Error('cancelled'), { cancelled: true });
    if (err?.name === 'InvalidPDFException') {
      throw Object.assign(new Error('PDF 파일이 손상됐거나 올바른 PDF가 아니에요.'), { userFacing: true });
    }
    throw err;
  }

  const first = await doc.getPage(1);
  const vp1 = first.getViewport({ scale: CSS_UNITS });
  const sizes = Array.from({ length: doc.numPages }, () => ({ w: vp1.width, h: vp1.height }));
  const pageCache = new Map([[1, first]]);
  const getPage = async (n) => {
    if (!pageCache.has(n)) pageCache.set(n, await doc.getPage(n));
    return pageCache.get(n);
  };

  const view = new PagedView({
    container,
    scroller,
    sizes,
    onPageChange,
    async renderPage(i, el, zoom) {
      const page = await getPage(i + 1);
      const viewport = page.getViewport({ scale: zoom * CSS_UNITS });
      let ratio = window.devicePixelRatio || 1;
      const px = viewport.width * viewport.height * ratio * ratio;
      if (px > MAX_CANVAS_PIXELS) ratio *= Math.sqrt(MAX_CANVAS_PIXELS / px);

      const canvas = document.createElement('canvas');
      canvas.width = Math.floor(viewport.width * ratio);
      canvas.height = Math.floor(viewport.height * ratio);
      await page.render({
        canvas,
        viewport,
        transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined,
      }).promise;

      // 텍스트 선택/복사용 투명 레이어
      const textDiv = document.createElement('div');
      textDiv.className = 'textLayer';
      el.style.setProperty('--total-scale-factor', String(viewport.scale));
      el.style.setProperty('--scale-round-x', '1px');
      el.style.setProperty('--scale-round-y', '1px');
      try {
        const tl = new pdfjs.TextLayer({
          textContentSource: page.streamTextContent(),
          container: textDiv,
          viewport,
        });
        await tl.render();
      } catch (err) {
        console.warn('text layer', err);
      }
      el.replaceChildren(canvas, textDiv);
    },
    releasePage(i, el) {
      for (const c of el.querySelectorAll('canvas')) {
        c.width = 0;
        c.height = 0;
      }
      el.replaceChildren();
      const page = pageCache.get(i + 1);
      page?.cleanup();
    },
  });

  // 쪽마다 크기가 다른 문서를 위해 실제 크기를 뒤에서 채운다.
  (async () => {
    for (let n = 2; n <= doc.numPages && !view.destroyed; n++) {
      const page = await doc.getPage(n).catch(() => null);
      if (!page || view.destroyed) continue;
      const vp = page.getViewport({ scale: CSS_UNITS });
      view.updateSize(n - 1, vp.width, vp.height);
      if (n % 50 === 0) await new Promise((r) => setTimeout(r));
    }
  })();

  return {
    _view: view,
    get pageCount() {
      return view.pageCount;
    },
    fit: 'auto',
    maxAutoZoom: 1.25,
    contentSize: () => view.contentSize(),
    setZoom: (z) => view.setZoom(z),
    goToPage: (i) => view.goToPage(i),
    destroy() {
      view.destroy();
      task.destroy();
    },
  };
}

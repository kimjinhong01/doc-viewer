// legacy 판: 최신 브라우저에만 있는 기능을 채워 넣은 것. 업데이트가 멈춘 휴대폰·아이패드에서도 열린다
import * as pdfjs from 'pdfjs-dist/legacy/build/pdf.mjs';
import workerUrl from 'pdfjs-dist/legacy/build/pdf.worker.min.mjs?url';
import { PagedView, pagedApi } from '../core/paged.js';
import { openLink } from '../core/links.js';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

const CSS_UNITS = 96 / 72; // PDF 포인트 → CSS px
const MAX_CANVAS_PIXELS = 16_000_000; // iOS Safari 캔버스 한계 근처

export default async function openPdf({ container, scroller, bytes, onPageChange, askPassword, setStatus }) {
  const assets = new URL('./pdfjs/', document.baseURI).href;
  const task = pdfjs.getDocument({
    data: bytes.slice(), // 넘겨준 메모리는 비워지므로 사본을 준다 (압축 파일 안의 PDF 를 저장할 때 원본이 필요하다)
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
  let first;
  try {
    doc = await task.promise;
    first = await doc.getPage(1);
  } catch (err) {
    if (!cancelled) task.destroy().catch(() => {});
    if (cancelled) throw Object.assign(new Error('cancelled'), { cancelled: true });
    if (err?.name === 'InvalidPDFException') {
      throw Object.assign(new Error('PDF 파일이 손상됐거나 올바른 PDF가 아니에요.'), { userFacing: true });
    }
    throw err;
  }

  const vp1 = first.getViewport({ scale: CSS_UNITS });
  const sizes = Array.from({ length: doc.numPages }, () => ({ w: vp1.width, h: vp1.height }));
  const pageCache = new Map([[1, first]]);
  const getPage = async (n) => {
    if (!pageCache.has(n)) pageCache.set(n, await doc.getPage(n));
    return pageCache.get(n);
  };

  let turn = 0; // 사용자가 돌린 각도 (0, 90, 180, 270)
  const viewportOf = (page, scale) => page.getViewport({ scale, rotation: (page.rotate + turn) % 360 });

  async function paint(page, viewport, ratio) {
    const px = viewport.width * viewport.height * ratio * ratio;
    if (px > MAX_CANVAS_PIXELS) ratio *= Math.sqrt(MAX_CANVAS_PIXELS / px);
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width * ratio));
    canvas.height = Math.max(1, Math.floor(viewport.height * ratio));
    await page.render({
      canvas,
      viewport,
      transform: ratio !== 1 ? [ratio, 0, 0, ratio, 0, 0] : undefined,
    }).promise;
    return canvas;
  }

  // 문서 안의 링크(목차에서 본문으로, 웹 주소)를 누를 수 있게 얹는다.
  async function linkLayer(page, viewport) {
    const layer = document.createElement('div');
    layer.className = 'link-layer';
    for (const a of await page.getAnnotations()) {
      if (a.subtype !== 'Link' || (!a.url && !a.dest)) continue;
      const [x1, y1] = viewport.convertToViewportPoint(a.rect[0], a.rect[1]);
      const [x2, y2] = viewport.convertToViewportPoint(a.rect[2], a.rect[3]);
      const link = document.createElement('a');
      link.href = a.url || '#';
      if (a.url) link.title = a.url;
      link.style.cssText =
        `left:${(Math.min(x1, x2) / viewport.width) * 100}%;top:${(Math.min(y1, y2) / viewport.height) * 100}%;` +
        `width:${(Math.abs(x2 - x1) / viewport.width) * 100}%;height:${(Math.abs(y2 - y1) / viewport.height) * 100}%`;
      link.addEventListener('click', async (e) => {
        e.preventDefault();
        if (a.url) openLink(a.url);
        else goToDest(a.dest);
      });
      layer.append(link);
    }
    return layer;
  }

  async function pageOfDest(dest) {
    try {
      const explicit = typeof dest === 'string' ? await doc.getDestination(dest) : dest;
      const ref = explicit?.[0];
      if (ref == null) return null;
      return typeof ref === 'object' ? await doc.getPageIndex(ref) : Number(ref);
    } catch {
      return null;
    }
  }
  async function goToDest(dest) {
    const i = await pageOfDest(dest);
    if (i != null) view.goToPage(i);
  }

  const view = new PagedView({
    container,
    scroller,
    sizes,
    onPageChange,
    async renderPage(i, el, zoom) {
      const page = await getPage(i + 1);
      const natural = viewportOf(page, CSS_UNITS);
      view.updateSize(i, natural.width, natural.height);
      const viewport = viewportOf(page, zoom * CSS_UNITS);
      const canvas = await paint(page, viewport, window.devicePixelRatio || 1);

      // 텍스트 선택/복사용 투명 레이어
      const textDiv = document.createElement('div');
      textDiv.className = 'textLayer find-layer';
      el.style.setProperty('--total-scale-factor', String(viewport.scale));
      el.style.setProperty('--scale-round-x', '1px');
      el.style.setProperty('--scale-round-y', '1px');
      let links = null;
      try {
        const tl = new pdfjs.TextLayer({
          textContentSource: page.streamTextContent(),
          container: textDiv,
          viewport,
        });
        await tl.render();
        links = await linkLayer(page, viewport);
      } catch (err) {
        console.warn('text layer', err);
      }
      el.replaceChildren(canvas, textDiv, ...(links?.firstChild ? [links] : []));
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
    let found = [];
    const apply = () => {
      view.updateSizes(found.map(({ i, page }) => ({ i, w: viewportOf(page, CSS_UNITS).width, h: viewportOf(page, CSS_UNITS).height })));
      found = [];
    };
    for (let n = 2; n <= doc.numPages && !view.destroyed; n++) {
      const page = await doc.getPage(n).catch(() => null);
      if (view.destroyed) return;
      if (page) found.push({ i: n - 1, page });
      if (n === 10 || n % 100 === 0) {
        apply();
        await new Promise((r) => setTimeout(r));
      }
    }
    if (!view.destroyed) apply();
  })();

  return pagedApi(view, {
    async pageText(i) {
      const { items } = await (await getPage(i + 1)).getTextContent();
      return items.map((t) => t.str ?? '').join('');
    },
    async copyText(i) {
      const { items } = await (await getPage(i + 1)).getTextContent();
      return items.map((t) => (t.str ?? '') + (t.hasEOL ? '\n' : '')).join('');
    },
    async draw(i, width) {
      const page = await getPage(i + 1);
      const base = viewportOf(page, 1);
      return paint(page, viewportOf(page, width / base.width), 1);
    },
    async outline() {
      const flat = [];
      const walk = (items, level) => {
        for (const it of items ?? []) {
          flat.push({ title: it.title, level, dest: it.dest });
          if (flat.length < 3000) walk(it.items, level + 1);
        }
      };
      walk(await doc.getOutline(), 0);
      return flat.filter((o) => o.dest).map((o) => ({ title: o.title, level: o.level, go: () => goToDest(o.dest) }));
    },
    rotate(deg) {
      turn = (turn + deg + 360) % 360;
      view.updateSizes(view.pages.map((p, i) => ({ i, w: p.h, h: p.w })));
      view.refresh();
    },
    destroy() {
      view.destroy();
      task.destroy();
    },
  });
}

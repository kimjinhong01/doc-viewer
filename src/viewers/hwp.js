import init, { HwpDocument } from '@rhwp/core';
import wasmUrl from '@rhwp/core/rhwp_bg.wasm?url';
import { PagedView } from '../core/paged.js';
import { fixHwp, paintTextArt } from '../core/hwp-fixups.js';

// rhwp 는 줄바꿈 계산에 브라우저 글꼴 폭이 필요하다 (WASM 초기화 전에 등록).
let measureCtx = null;
let lastFont = '';
globalThis.measureTextWidth = (font, text) => {
  if (!measureCtx) measureCtx = document.createElement('canvas').getContext('2d');
  if (font !== lastFont) {
    measureCtx.font = font;
    lastFont = font;
  }
  return measureCtx.measureText(text).width;
};

let ready = null;
function ensureEngine(setStatus) {
  if (!ready) {
    setStatus?.('한글 엔진 준비 중…');
    ready = init({ module_or_path: wasmUrl }).catch((err) => {
      ready = null;
      throw err;
    });
  }
  return ready;
}

const PASSWORD_HINT = /비밀번호|암호|password|encrypt/i;

async function load(bytes, askPassword) {
  try {
    return new HwpDocument(bytes);
  } catch (err) {
    const msg = String(err?.message ?? err);
    if (!PASSWORD_HINT.test(msg)) throw err;
  }
  let retry = false;
  for (;;) {
    const pw = await askPassword(retry);
    if (pw == null) throw Object.assign(new Error('cancelled'), { cancelled: true });
    try {
      return HwpDocument.openWithPassword(bytes, pw);
    } catch (err) {
      if (!PASSWORD_HINT.test(String(err?.message ?? err))) throw err;
      retry = true;
    }
  }
}

// rhwp 가 만든 SVG 를 문서 안에 넣기 전에 스크립트/이벤트 속성을 제거한다.
function sanitizeSvg(svgText) {
  const doc = new DOMParser().parseFromString(svgText, 'image/svg+xml');
  const svg = doc.documentElement;
  if (!svg || svg.nodeName !== 'svg') return null;
  for (const bad of svg.querySelectorAll('script, foreignObject, iframe, object, embed')) bad.remove();
  for (const el of [svg, ...svg.querySelectorAll('*')]) {
    for (const attr of [...el.attributes]) {
      const n = attr.name.toLowerCase();
      const v = attr.value.trim().toLowerCase();
      if (n.startsWith('on')) el.removeAttribute(attr.name);
      else if ((n === 'href' || n === 'xlink:href') && v.startsWith('javascript:')) el.removeAttribute(attr.name);
    }
  }
  return document.importNode(svg, true);
}

function readPageSize(doc, i) {
  try {
    const info = JSON.parse(doc.getPageInfo(i));
    const w = info.width ?? info.widthPx ?? info.pageWidth;
    const h = info.height ?? info.heightPx ?? info.pageHeight;
    if (w > 0 && h > 0) return { w, h };
  } catch {}
  return { w: 794, h: 1123 }; // A4 @96dpi
}

export default async function openHwp({ container, scroller, bytes, onPageChange, askPassword, setStatus }) {
  await ensureEngine(setStatus);
  setStatus?.('문서 배치 중…');
  // 진행 메시지가 화면에 그려질 시간을 준 뒤 무거운 계산을 시작한다.
  await new Promise((r) => setTimeout(r, 30));

  let doc;
  let arts = [];
  try {
    const fixed = await fixHwp(bytes);
    try {
      doc = await load(fixed.bytes, askPassword);
      arts = fixed.arts;
    } catch (err) {
      // 손질한 파일을 엔진이 못 읽으면 원본으로 다시 연다
      if (err?.cancelled || fixed.bytes === bytes) throw err;
      console.warn('hwp fixups', err);
      doc = await load(bytes, askPassword);
    }
  } catch (err) {
    if (err?.cancelled) throw err;
    console.warn('hwp', err);
    const unsupported = /UNSUPPORTED|지원하지 않는/.test(String(err?.message ?? err));
    throw Object.assign(new Error(unsupported ? '한글 문서가 아니거나, 아직 지원하지 않는 옛 형식이에요.' : '파일이 손상됐거나 읽을 수 없는 구성이에요.'), {
      userFacing: true,
      title: '한글 문서를 열지 못했어요',
    });
  }

  const count = doc.pageCount();
  const sizes = Array.from({ length: count }, (_, i) => readPageSize(doc, i));

  const view = new PagedView({
    container,
    scroller,
    sizes,
    onPageChange,
    rerenderOnZoom: false, // SVG 라서 확대해도 선명하다
    async renderPage(i, el) {
      const text = doc.renderPageSvg(i);
      const svg = sanitizeSvg(text);
      if (!svg) throw new Error('svg render failed');
      if (!svg.getAttribute('viewBox')) {
        const w = parseFloat(svg.getAttribute('width')) || sizes[i].w;
        const h = parseFloat(svg.getAttribute('height')) || sizes[i].h;
        svg.setAttribute('viewBox', `0 0 ${w} ${h}`);
      }
      await paintTextArt(svg, arts);
      if (/data:image\/(x-)?[we]mf/.test(text)) await import('../core/metafile.js').then((m) => m.replaceMetafiles(svg)).catch((err) => console.warn('metafile', err));
      svg.removeAttribute('width');
      svg.removeAttribute('height');
      const wrap = document.createElement('div');
      wrap.className = 'svg-page';
      wrap.append(svg);
      el.replaceChildren(wrap);
      // 다음 쪽 계산 전에 브라우저가 화면을 그리게 한다.
      await new Promise((r) => setTimeout(r));
    },
    releasePage(i, el) {
      el.replaceChildren();
    },
  });
  view.maxActive = 1; // WASM 은 단일 스레드라 동시에 돌려도 이득이 없다

  return {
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
      try { doc.free(); } catch {}
    },
  };
}

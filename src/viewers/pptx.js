import { buildPresentation, parseZipLazyMedia, renderSlide } from '@aiden0z/pptx-renderer';
import { PagedView } from '../core/paged.js';
import { patchFonts } from '../core/fonts.js';

// 압축 폭탄은 막되, 동영상이 들어 있는 큰 발표 파일은 열리도록 넉넉하게 잡는다.
// (그림·동영상은 그 슬라이드를 보여 줄 때만 풀기 때문에 한꺼번에 메모리를 쓰지 않는다)
const MB = 1024 * 1024;
const ZIP_LIMITS = {
  maxEntries: 20000,
  maxEntryUncompressedBytes: 512 * MB,
  maxTotalUncompressedBytes: 2048 * MB,
  maxMediaBytes: 2048 * MB,
  maxConcurrency: 8,
};

const fail = (message, cause) => Object.assign(new Error(message), { userFacing: true, cause });

async function load(bytes) {
  // 암호가 걸린 pptx 는 ZIP 이 아니라 OLE 복합 문서(D0 CF 11 E0)로 저장된다.
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw fail('암호가 걸린 파워포인트 파일은 아직 열 수 없어요.');
  let pres;
  try {
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    pres = buildPresentation(await parseZipLazyMedia(buf, ZIP_LIMITS), { lazySlides: true });
  } catch (err) {
    throw fail('파워포인트 파일이 손상됐거나 읽을 수 없는 구성이에요.', err);
  }
  // 빈 화면만 보여 주지 않도록, 보여 줄 슬라이드가 없으면 반드시 이유를 알린다.
  if (!pres.slides.length) throw fail('이 파일에는 보여 줄 슬라이드가 없어요.');
  return pres;
}

// 파일 안에 없는 그림(원본 PC 의 파일에 "연결"만 된 그림 등) 자리에 뜨는 영어 안내를 바꾼다.
function localize(root) {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  while (walker.nextNode()) {
    const node = walker.currentNode;
    if (node.data === 'Image not found') node.data = '파일에 들어 있지 않은 그림';
  }
}

export default async function openPptx({ container, scroller, bytes, onPageChange }) {
  const pres = await load(bytes);
  const handles = new Map();
  let view = null;

  const openLink = ({ slideIndex, url }) => {
    if (slideIndex !== undefined) view.goToPage(Math.max(0, Math.min(pres.slides.length - 1, slideIndex)));
    else if (/^(https?|mailto):/i.test(url ?? '')) window.open(url, '_blank', 'noopener,noreferrer');
  };

  const release = (i, el) => {
    handles.get(i)?.dispose();
    handles.delete(i);
    el?.replaceChildren();
  };

  view = new PagedView({
    container,
    scroller,
    sizes: pres.slides.map(() => ({ w: pres.width, h: pres.height })),
    onPageChange,
    rerenderOnZoom: false, // HTML/SVG 라서 CSS 배율만 바꾼다 (.slide-page)
    async renderPage(i, el) {
      release(i, el);
      const wrap = document.createElement('div');
      wrap.className = 'slide-page';
      try {
        const handle = renderSlide(pres, pres.slides[i], {
          externalMedia: 'block', // 문서가 바깥 서버에 접속하지 못하게 한다
          pdfjs: false,
          onNavigate: openLink,
          onNodeError: (id, err) => console.warn(`slide ${i + 1}, node ${id}`, err),
        });
        handles.set(i, handle);
        wrap.append(handle.element);
        el.replaceChildren(wrap);
        patchFonts(wrap);
        localize(wrap);
        handle.ready.then(() => handles.get(i) === handle && patchFonts(wrap)).catch(() => {});
      } catch (err) {
        // 한 장이 잘못돼도 나머지 슬라이드는 볼 수 있어야 한다.
        console.error(`slide ${i + 1}`, err);
        const note = document.createElement('p');
        note.className = 'slide-error';
        note.textContent = '이 슬라이드는 표시하지 못했어요.';
        el.replaceChildren(note);
      }
      // 다음 슬라이드를 그리기 전에 브라우저가 화면을 그리게 한다.
      await new Promise((r) => setTimeout(r));
    },
    releasePage: release,
  });
  view.maxActive = 1;

  const setZoom = (z) => {
    view.root.style.setProperty('--slide-zoom', String(z));
    view.setZoom(z);
  };
  setZoom(1);

  return {
    get pageCount() {
      return view.pageCount;
    },
    fit: 'auto',
    maxAutoZoom: 1.25,
    contentSize: () => view.contentSize(),
    setZoom,
    goToPage: (i) => view.goToPage(i),
    destroy() {
      for (const i of [...handles.keys()]) release(i);
      view.destroy();
    },
  };
}

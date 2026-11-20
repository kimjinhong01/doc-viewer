import { init } from 'pptx-preview';
import { createZoomBox, trackPages } from '../core/paged.js';
import { patchFonts } from '../core/fonts.js';

const SLIDE_WIDTH = 960;

export default async function openPptx({ container, scroller, bytes, onPageChange }) {
  const box = createZoomBox(container);
  box.el.classList.add('pptx-box');

  const previewer = init(box.el, { width: SLIDE_WIDTH, mode: 'list' });
  try {
    // 라이브러리가 ArrayBuffer 를 기대하므로 정확한 범위로 잘라 넘긴다.
    const buf = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);
    await previewer.preview(buf);
  } catch (err) {
    throw Object.assign(new Error('파워포인트 파일이 손상됐거나 암호가 걸려 있어요.'), {
      userFacing: true,
      cause: err,
    });
  }

  patchFonts(box.el);

  const slides = () => box.el.querySelectorAll('.pptx-preview-slide-wrapper');
  const tracker = trackPages(scroller, slides, onPageChange);
  box.measure();

  return {
    get pageCount() {
      return slides().length;
    },
    fit: 'auto',
    maxAutoZoom: 1.25,
    contentSize: () => box.size(),
    setZoom: (z) => box.setZoom(z),
    goToPage: (i) => tracker.goTo(i),
    destroy() {
      tracker.destroy();
      try { previewer.destroy?.(); } catch {}
    },
  };
}

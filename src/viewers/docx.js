import { renderAsync } from 'docx-preview';
import { createZoomBox, trackPages } from '../core/paged.js';
import { patchFonts } from '../core/fonts.js';

export default async function openDocx({ container, scroller, bytes, onPageChange }) {
  const box = createZoomBox(container);
  box.el.classList.add('docx-box');

  try {
    await renderAsync(bytes, box.el, undefined, {
      className: 'docx',
      inWrapper: true,
      breakPages: true,
      ignoreLastRenderedPageBreak: true,
      experimental: true,
      renderHeaders: true,
      renderFooters: true,
      renderFootnotes: true,
      renderEndnotes: true,
      renderComments: false,
      renderChanges: false,
      useBase64URL: true,
    });
  } catch (err) {
    if (/password|encrypt|zip/i.test(String(err?.message))) {
      throw Object.assign(new Error('암호가 걸려 있거나 손상된 워드 문서예요.'), { userFacing: true });
    }
    throw err;
  }

  patchFonts(box.el);

  // 링크는 새 창(외부 브라우저)에서 열리게
  for (const a of box.el.querySelectorAll('a[href]')) {
    const href = a.getAttribute('href');
    if (/^https?:/i.test(href)) {
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
    } else if (!href.startsWith('#')) {
      a.removeAttribute('href');
    }
  }

  const pages = () => box.el.querySelectorAll('section.docx');
  const tracker = trackPages(scroller, pages, onPageChange);
  box.measure();

  return {
    get pageCount() {
      return pages().length;
    },
    fit: 'auto',
    maxAutoZoom: 1.25,
    contentSize: () => box.size(),
    setZoom: (z) => box.setZoom(z),
    goToPage: (i) => tracker.goTo(i),
    destroy() {
      tracker.destroy();
    },
  };
}

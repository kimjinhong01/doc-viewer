// 웹 문서(HTML·메일 본문·전자책·마크다운)를 안전하게 보여 주는 틀.
// 스크립트를 막은 iframe 안에 그려서 문서의 서식이 앱 화면에 영향을 주지 않게 한다.
// 바깥 주소의 그림은 앱의 보안 정책(CSP)이 막는다. 열어 본 사실이 보낸 쪽에 알려지지 않게 하기 위해서다.
import { openLink } from './links.js';

const BASE_CSS = `
html{overflow:hidden;touch-action:pan-x pan-y}@media print{html{overflow:visible}}body{overflow-wrap:anywhere}img,svg,video{max-width:100%}
::highlight(find){background:#ffe27a;color:#1d2330}::highlight(find-active){background:#ff9f43;color:#1d2330}`;

const unescapeHref = (s) => {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
};

/**
 * @param {object} o
 * @param {HTMLElement} o.container
 * @param {HTMLElement} o.scroller
 * @param {string} o.html   body 안쪽 또는 전체 문서
 * @param {string} [o.css]  문서보다 먼저 적용할 기본 서식
 * @param {number} [o.width] 배율 1 일 때의 폭
 * @param {boolean} [o.reflow] 화면이 좁으면 글을 화면 폭에 맞춰 다시 흐르게 한다 (아니면 폭을 지키고 줄여서 보여 준다)
 * @param {(width:number)=>void} [o.onResize] 화면에서 차지하는 폭이 바뀔 때
 * @param {(href:string)=>boolean} [o.onLink] 문서 안 링크 처리. true 면 처리한 것
 */
export async function createHtmlFrame({ container, scroller, html, css = '', width = 860, reflow = true, onResize, onLink }) {
  const box = document.createElement('div');
  box.className = 'frame-box';
  const frame = document.createElement('iframe');
  frame.setAttribute('sandbox', 'allow-same-origin allow-modals'); // 스크립트는 허용하지 않는다. modals 는 인쇄 창을 띄우는 데 필요하다
  frame.setAttribute('scrolling', 'no');
  frame.title = '문서 내용';
  box.append(frame);
  container.append(box);

  const doc = new DOMParser().parseFromString(html, 'text/html');
  for (const el of doc.querySelectorAll('script, iframe, frame, object, embed, base, link[rel~="stylesheet"][href^="http"], meta[http-equiv]')) el.remove();
  for (const el of doc.querySelectorAll('*')) {
    // attributes 라는 이름의 입력칸이 있는 양식은 el.attributes 가 그 입력칸을 가리킨다
    for (const name of Element.prototype.getAttributeNames.call(el)) if (/^on/i.test(name)) Element.prototype.removeAttribute.call(el, name);
  }
  // 파일 안에 없는 그림(인터넷 주소, 함께 저장되지 않은 파일)은 깨진 그림 대신 설명 글만 남긴다
  for (const img of doc.querySelectorAll('img')) {
    img.removeAttribute('srcset');
    if (!/^(data|blob):/i.test(img.getAttribute('src') ?? '')) img.replaceWith(doc.createTextNode(img.alt ? `[${img.alt}]` : ''));
  }
  for (const el of doc.querySelectorAll('[background]')) el.removeAttribute('background');
  // 화면 높이를 쓰는 서식(100vh 등)은 틀이 내용만큼 늘어나면 같이 늘어나 끝없이 커진다. 지금 화면 크기로 바꿔 둔다
  const tall = scroller.clientHeight || 800;
  const broad = scroller.clientWidth || 1000;
  const still = (s) =>
    s.replace(/url\(\s*(?:"[^"]*"|'[^']*'|[^)]*)\s*\)|(-?\d*\.?\d+)(?:[dsl]?v(h|min|max)|vb)\b/gi, (all, n, unit) => {
      if (n === undefined) return all; // 서식에 심어 둔 그림·글꼴은 건드리지 않는다
      const base = unit?.toLowerCase() === 'min' ? Math.min(tall, broad) : unit?.toLowerCase() === 'max' ? Math.max(tall, broad) : tall;
      return `${((n * base) / 100).toFixed(2)}px`;
    });
  for (const el of doc.querySelectorAll('style')) el.textContent = still(el.textContent);
  for (const el of doc.querySelectorAll('[style*="v" i]')) el.setAttribute('style', still(el.getAttribute('style')));
  const style = doc.createElement('style');
  style.textContent = BASE_CSS + still(css);
  doc.head.prepend(style);
  const last = doc.createElement('style');
  last.textContent = 'html,body{height:auto!important;min-height:0!important;max-height:none!important}';
  doc.body.append(last);

  let zoom = 1;
  let natural = 400;
  const loaded = new Promise((resolve) => frame.addEventListener('load', resolve, { once: true }));
  frame.srcdoc = `<!doctype html>${doc.documentElement.outerHTML}`;
  await Promise.race([loaded, new Promise((r) => setTimeout(r, 8000))]);
  const inner = frame.contentDocument;
  if (!inner?.body) throw new Error('frame did not load');

  let scale = 1;
  let grew = 0;
  let wide = width; // 폭이 정해진 문서에서 내용이 더 넓으면 그만큼
  const available = () => Math.max(240, scroller.clientWidth - (scroller.clientWidth <= 700 ? 0 : 32));
  const fit = () => {
    const base = reflow ? Math.round(Math.max(240, Math.min(width, available() / zoom))) : width;
    frame.style.width = `${base}px`;
    const need = Math.max(base, inner.documentElement.scrollWidth, inner.body.scrollWidth);
    const over = need > base + 2; // 표처럼 줄일 수 없는 내용은 잘리지 않게 전체를 줄이거나 넓힌다
    if (over) frame.style.width = `${need}px`;
    wide = over ? need : base;
    scale = reflow ? (zoom * base) / wide : zoom;
    const before = natural;
    natural = Math.max(inner.body.scrollHeight, inner.documentElement.getBoundingClientRect().height);
    grew = natural > before ? grew + 1 : 0;
    if (grew > 60) watch.disconnect(); // 내용이 틀 높이를 따라 계속 커지는 문서
    frame.style.height = `${Math.ceil(natural)}px`;
    frame.style.transform = `scale(${scale})`;
    box.style.width = `${Math.round(wide * scale)}px`;
    box.style.height = `${Math.ceil(natural * scale)}px`;
    onResize?.(Math.round(wide * scale));
  };
  const watch = new ResizeObserver(fit);
  fit();
  watch.observe(inner.body);
  watch.observe(scroller);
  for (const img of inner.images) img.addEventListener('load', fit);

  const goTo = (id) => {
    const target = id && (inner.getElementById(id) ?? inner.getElementsByName(id)[0]);
    if (!target) return false;
    scroller.scrollTop = box.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop + target.getBoundingClientRect().top * scale - 16;
    return true;
  };
  inner.addEventListener('click', (e) => {
    const a = e.target.closest?.('a, area');
    const href = a?.getAttribute('href') ?? a?.getAttribute('xlink:href'); // 그림(SVG) 안의 링크는 xlink:href 를 쓴다
    if (href == null) return;
    e.preventDefault();
    if (href.startsWith('#')) goTo(unescapeHref(href.slice(1))) || goTo(href.slice(1));
    else if (!onLink?.(href)) openLink(href);
  });
  // 틀 안에서 누른 키와 휠도 앱이 알아듣게 넘겨준다
  inner.addEventListener('keydown', (e) => {
    const copy = new KeyboardEvent('keydown', { key: e.key, code: e.code, ctrlKey: e.ctrlKey, metaKey: e.metaKey, shiftKey: e.shiftKey, altKey: e.altKey, bubbles: true, cancelable: true });
    if (!scroller.dispatchEvent(copy)) e.preventDefault();
  });
  inner.addEventListener('wheel', (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault();
    const r = frame.getBoundingClientRect();
    scroller.dispatchEvent(new WheelEvent('wheel', { deltaY: e.deltaY, ctrlKey: true, clientX: r.left + e.clientX * scale, clientY: r.top + e.clientY * scale, bubbles: true, cancelable: true }));
  }, { passive: false });

  // 손가락 동작(두 손가락 확대, 두 번 두드리기)도 넘겨준다
  for (const type of ['touchstart', 'touchmove', 'touchend', 'touchcancel']) {
    inner.addEventListener(type, (e) => {
      const r = frame.getBoundingClientRect();
      const k = r.width / frame.offsetWidth || 1;
      const map = (list) => [...list].map((t) => ({ clientX: r.left + t.clientX * k, clientY: r.top + t.clientY * k }));
      const copy = Object.assign(new Event(type, { cancelable: true }), { touches: map(e.touches), changedTouches: map(e.changedTouches), over: e.target });
      if (!scroller.dispatchEvent(copy)) e.preventDefault();
    }, { passive: type === 'touchstart' || type === 'touchcancel' });
  }
  // 파일을 끌고 들어오면 잠시 비켜서 앱이 받게 한다 (styles: .dragging-file iframe)
  const dragging = (on) => document.documentElement.classList.toggle('dragging-file', on);
  const hasFiles = (e) => [...(e.dataTransfer?.types ?? [])].includes('Files');
  for (const type of ['dragenter', 'dragover']) {
    inner.addEventListener(type, (e) => {
      if (!hasFiles(e)) return;
      e.preventDefault();
      dragging(true);
    });
  }
  inner.addEventListener('dragleave', (e) => !e.relatedTarget && hasFiles(e) && setTimeout(() => window.dispatchEvent(new Event('drag-check')), 300));
  inner.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    window.dispatchEvent(new DragEvent('drop', { dataTransfer: e.dataTransfer, cancelable: true }));
  });

  return {
    doc: inner,
    goTo,
    api: {
      pageCount: 0,
      fit: 'shrink',
      contentSize: () => ({ width: reflow ? Math.min(width, available()) : wide + 8, height: 0 }),
      setZoom(z) {
        zoom = z;
        fit();
      },
      goToPage() {},
      textRoot: () => inner.body,
      print: () => frame.contentWindow.print(),
      async outline() {
        return [...inner.body.querySelectorAll('h1,h2,h3,h4')]
          .map((h) => ({ title: h.textContent.trim(), level: Number(h.localName[1]) - 1, go: () => {
            h.id ||= `h-${Math.random().toString(36).slice(2)}`;
            goTo(h.id);
          } }))
          .filter((o) => o.title);
      },
      destroy() {
        watch.disconnect();
        box.remove();
      },
    },
  };
}

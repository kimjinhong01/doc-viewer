// 쪽 단위 문서(PDF, 한글)를 세로로 이어 보여 주는 공용 뷰.
// - 화면 근처의 쪽만 그리고, 멀어진 쪽은 메모리를 비운다 (모바일 대비).
// - 확대/축소 시 자리 표시 크기를 먼저 바꾸고, 필요하면 선명하게 다시 그린다.

export class PagedView {
  /**
   * @param {object} o
   * @param {HTMLElement} o.container
   * @param {HTMLElement} o.scroller
   * @param {{w:number,h:number}[]} o.sizes  zoom 1 기준 CSS px 크기
   * @param {(i:number, el:HTMLElement, zoom:number) => Promise<void>} o.renderPage
   * @param {(i:number, el:HTMLElement) => void} [o.releasePage]
   * @param {(i:number) => void} [o.onPageChange]
   * @param {boolean} [o.rerenderOnZoom=true]  false 이면 벡터(SVG)처럼 한 번만 그린다
   */
  constructor({ container, scroller, sizes, renderPage, releasePage, onPageChange, rerenderOnZoom = true }) {
    this.scroller = scroller;
    this.renderPage = renderPage;
    this.releasePage = releasePage;
    this.onPageChange = onPageChange;
    this.rerenderOnZoom = rerenderOnZoom;
    this.zoom = 1;
    this.current = 0;
    this.near = new Set();
    this.active = 0;
    this.maxActive = 2;
    this.destroyed = false;

    this.root = document.createElement('div');
    this.root.className = 'paged';
    container.append(this.root);

    this.pages = sizes.map((s, i) => {
      const el = document.createElement('div');
      el.className = 'page loading';
      el.dataset.index = String(i);
      this.root.append(el);
      return { el, w: s.w, h: s.h, renderedZoom: 0, busy: false };
    });
    this.layout();

    // 스크롤 위치로 화면 근처 쪽을 계산한다 (IntersectionObserver 는 숨겨진 창 등에서 멈출 수 있어 쓰지 않는다)
    this.pending = false;
    this.schedule = () => {
      if (this.pending || this.destroyed) return;
      this.pending = true;
      const run = () => {
        if (!this.pending || this.destroyed) return;
        this.pending = false;
        this.updateNear();
        this.updateCurrent();
      };
      requestAnimationFrame(run);
      setTimeout(run, 60);
    };
    this.onScroll = this.schedule;
    scroller.addEventListener('scroll', this.onScroll, { passive: true });
    this.schedule();
  }

  get pageCount() {
    return this.pages.length;
  }

  contentSize() {
    let w = 0;
    for (const p of this.pages) w = Math.max(w, p.w);
    return { width: w, height: this.pages[0]?.h || 0 };
  }

  layout() {
    const z = this.zoom;
    for (const p of this.pages) {
      p.el.style.width = `${Math.round(p.w * z)}px`;
      p.el.style.height = `${Math.round(p.h * z)}px`;
    }
  }

  updateSize(i, w, h) {
    const p = this.pages[i];
    if (!p || (p.w === w && p.h === h)) return;
    p.w = w;
    p.h = h;
    p.el.style.width = `${Math.round(w * this.zoom)}px`;
    p.el.style.height = `${Math.round(h * this.zoom)}px`;
    this.schedule();
  }

  setZoom(z) {
    this.zoom = z;
    this.layout();
    this.schedule();
    if (!this.rerenderOnZoom) return;
    clearTimeout(this.zoomTimer);
    this.zoomTimer = setTimeout(() => this.pump(), 150);
  }

  // 각 쪽의 위쪽 위치(스크롤 좌표). 레이아웃은 .paged 기준 offsetTop 으로 읽는다.
  rootTop() {
    return this.root.getBoundingClientRect().top - this.scroller.getBoundingClientRect().top + this.scroller.scrollTop;
  }

  updateNear() {
    const n = this.pages.length;
    if (!n) return;
    const base = this.rootTop();
    const top = (i) => base + this.pages[i].el.offsetTop;
    const h = this.scroller.clientHeight || 800;
    const from = this.scroller.scrollTop - h * 1.0;
    const to = this.scroller.scrollTop + h * 3.0;
    // from 보다 아래에서 끝나는 첫 쪽
    let lo = 0;
    let hi = n - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (top(mid) + this.pages[mid].el.offsetHeight < from) lo = mid + 1;
      else hi = mid;
    }
    const next = new Set();
    for (let i = lo; i < n && top(i) <= to; i++) next.add(i);
    for (const i of this.near) if (!next.has(i)) this.release(i);
    this.near = next;
    this.pump();
  }

  release(i) {
    const p = this.pages[i];
    if (!p || p.busy || !p.renderedZoom || this.pages.length <= 4) return;
    this.releasePage?.(i, p.el);
    p.renderedZoom = 0;
    p.el.classList.add('loading');
  }

  needsRender(p) {
    if (p.busy) return false;
    if (!p.renderedZoom) return true;
    return this.rerenderOnZoom && Math.abs(p.renderedZoom - this.zoom) > 0.001;
  }

  pump() {
    if (this.destroyed) return;
    while (this.active < this.maxActive) {
      const next = [...this.near]
        .filter((i) => this.needsRender(this.pages[i]))
        .sort((a, b) => Math.abs(a - this.current) - Math.abs(b - this.current))[0];
      if (next === undefined) return;
      this.run(next);
    }
  }

  async run(i) {
    const p = this.pages[i];
    const zoom = this.zoom;
    p.busy = true;
    this.active++;
    try {
      await this.renderPage(i, p.el, zoom);
      if (this.destroyed) return;
      p.renderedZoom = zoom;
      p.el.classList.remove('loading');
    } catch (err) {
      if (!this.destroyed) {
        console.warn(`page ${i + 1} render failed`, err);
        const note = document.createElement('p');
        note.className = 'page-error';
        note.textContent = '이 쪽은 표시하지 못했어요.';
        p.el.replaceChildren(note);
        p.el.classList.remove('loading');
      }
      p.renderedZoom = zoom; // 실패한 쪽을 무한 반복하지 않도록
    } finally {
      p.busy = false;
      this.active--;
    }
    if (!this.near.has(i)) this.release(i);
    this.pump();
  }

  pageTop(i) {
    return this.rootTop() + this.pages[i].el.offsetTop;
  }

  updateCurrent() {
    if (!this.pages.length) return;
    const line = this.scroller.scrollTop + this.scroller.clientHeight * 0.35;
    const base = this.rootTop();
    let lo = 0;
    let hi = this.pages.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (base + this.pages[mid].el.offsetTop <= line) lo = mid;
      else hi = mid - 1;
    }
    if (lo !== this.current) {
      this.current = lo;
      this.onPageChange?.(lo);
    }
  }

  goToPage(i) {
    this.current = i;
    this.scroller.scrollTop = this.pageTop(i) - 10;
  }

  destroy() {
    this.destroyed = true;
    clearTimeout(this.zoomTimer);
    this.scroller.removeEventListener('scroll', this.onScroll);
    this.root.remove();
  }
}

// HTML 기반 문서(워드/파워포인트/텍스트 등)에서 현재 쪽 추적
export function trackPages(scroller, getElements, onPageChange) {
  let current = -1;
  let raf = 0;
  const update = () => {
    raf = 0;
    const els = getElements();
    if (!els.length) return;
    const top = scroller.getBoundingClientRect().top;
    const line = scroller.clientHeight * 0.35;
    let idx = 0;
    for (let i = 0; i < els.length; i++) {
      if (els[i].getBoundingClientRect().top - top <= line) idx = i;
      else break;
    }
    if (idx !== current) {
      current = idx;
      onPageChange?.(idx);
    }
  };
  const onScroll = () => {
    if (!raf) raf = requestAnimationFrame(update);
  };
  scroller.addEventListener('scroll', onScroll, { passive: true });
  return {
    get current() {
      return Math.max(0, current);
    },
    goTo(i) {
      const el = getElements()[i];
      if (!el) return;
      const top = el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop;
      scroller.scrollTop = top - 10;
    },
    destroy() {
      cancelAnimationFrame(raf);
      scroller.removeEventListener('scroll', onScroll);
    },
  };
}

// CSS zoom 으로 확대/축소하는 HTML 콘텐츠 상자
export function createZoomBox(container) {
  const box = document.createElement('div');
  box.className = 'zoom-box';
  container.append(box);
  let natural = null;
  return {
    el: box,
    measure() {
      const prev = box.style.zoom;
      box.style.zoom = '1';
      natural = { width: box.scrollWidth, height: box.scrollHeight };
      box.style.zoom = prev;
      return natural;
    },
    size() {
      return natural || this.measure();
    },
    setZoom(z) {
      box.style.zoom = String(z);
    },
  };
}

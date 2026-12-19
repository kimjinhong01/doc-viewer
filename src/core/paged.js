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
    this.pinned = null; // 쪽 번호로 옮겨 간 직후: 스크롤이 끝에 닿아 그 쪽이 위로 오지 못해도 그 쪽을 보는 중으로 친다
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
    this.rendered = null; // 쪽을 그린 뒤 불러 주는 함수 (찾기 표시용)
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
    this.root.style.setProperty('--page-zoom', String(z));
    for (const p of this.pages) {
      p.el.style.width = `${Math.round(p.w * z)}px`;
      p.el.style.height = `${Math.round(p.h * z)}px`;
    }
  }

  updateSize(i, w, h) {
    const p = this.pages[i];
    if (!p || (p.w === w && p.h === h)) return;
    const before = p.el.offsetHeight;
    const above = this.pageTop(i) + before <= this.scroller.scrollTop;
    p.w = w;
    p.h = h;
    p.el.style.width = `${Math.round(w * this.zoom)}px`;
    p.el.style.height = `${Math.round(h * this.zoom)}px`;
    // 보고 있는 곳보다 위쪽의 크기가 바뀌면 화면이 밀리지 않게 그만큼 따라간다
    if (above) this.scrollBy(p.el.offsetHeight - before);
    this.schedule();
  }

  // 여러 쪽의 크기를 한꺼번에 바꾼다 (쪽마다 따로 하면 수천 쪽 문서에서 배치 계산이 너무 많아진다)
  updateSizes(list) {
    const changed = list.filter(({ i, w, h }) => this.pages[i] && (this.pages[i].w !== w || this.pages[i].h !== h));
    if (!changed.length) return;
    const anchor = this.anchorAt(0, 0);
    for (const { i, w, h } of changed) {
      const p = this.pages[i];
      p.w = w;
      p.h = h;
      p.el.style.width = `${Math.round(w * this.zoom)}px`;
      p.el.style.height = `${Math.round(h * this.zoom)}px`;
    }
    const from = this.scroller.scrollTop;
    const left = this.scroller.scrollLeft;
    if (anchor && from > 0) this.restoreAnchor(anchor, 0, 0);
    this.scroller.scrollLeft = left;
    if (this.pinned) this.pinned.top += this.scroller.scrollTop - from;
    this.schedule();
  }

  scrollBy(dy) {
    const from = this.scroller.scrollTop;
    this.scroller.scrollTop += dy;
    if (this.pinned) this.pinned.top += this.scroller.scrollTop - from;
  }

  // 그려 둔 쪽을 모두 버리고 다시 그린다 (돌리기 등)
  refresh() {
    this.epoch = (this.epoch ?? 0) + 1; // 지금 그리는 중인 것은 옛 모습이니 끝나도 다시 그린다
    for (const p of this.pages) p.renderedZoom = 0;
    this.schedule();
  }

  // 확대/축소 기준점: 화면의 (ax, ay) 가 어느 쪽의 어느 위치인지 기억했다가 배율이 바뀐 뒤 같은 자리로 맞춘다.
  // 쪽 사이 여백은 배율과 상관없이 일정해서, 단순히 곱하면 뒤쪽으로 갈수록 위치가 어긋난다.
  anchorAt(ax, ay) {
    if (!this.pages.length) return null;
    const y = this.scroller.scrollTop + ay - this.rootTop();
    let lo = 0;
    let hi = this.pages.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (this.pages[mid].el.offsetTop <= y) lo = mid;
      else hi = mid - 1;
    }
    const el = this.pages[lo].el;
    const r = el.getBoundingClientRect();
    const s = this.scroller.getBoundingClientRect();
    return { i: lo, fx: (s.left + ax - r.left) / (r.width || 1), fy: (s.top + ay - r.top) / (r.height || 1) };
  }

  restoreAnchor(a, ax, ay) {
    const el = this.pages[a?.i]?.el;
    if (!el) return;
    const r = el.getBoundingClientRect();
    const s = this.scroller.getBoundingClientRect();
    this.scroller.scrollTop += r.top + r.height * a.fy - (s.top + ay);
    this.scroller.scrollLeft += r.left + r.width * a.fx - (s.left + ax);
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
    for (const i of this.near) {
      if (next.has(i)) continue;
      this.pages[i].el.classList.remove('near');
      this.release(i);
    }
    const fresh = [...next].filter((i) => !this.near.has(i));
    this.near = next;
    for (const i of fresh) {
      this.pages[i].el.classList.add('near');
      if (this.pages[i].renderedZoom) this.rendered?.(i, this.pages[i].el); // 이미 그려 둔 쪽이 다시 가까워진 경우 (찾기 표시)
    }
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
    const epoch = this.epoch;
    p.busy = true;
    this.active++;
    try {
      await this.renderPage(i, p.el, zoom);
      if (this.destroyed) return;
      p.renderedZoom = zoom;
      p.el.classList.remove('loading');
      this.rendered?.(i, p.el);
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
    if (epoch !== this.epoch) p.renderedZoom = 0;
    else if (!this.near.has(i)) this.release(i);
    this.pump();
  }

  pageTop(i) {
    return this.rootTop() + this.pages[i].el.offsetTop;
  }

  updateCurrent() {
    if (!this.pages.length) return;
    if (this.pinned) {
      if (Math.abs(this.scroller.scrollTop - this.pinned.top) < 2) return;
      this.pinned = null;
    }
    const line = this.scroller.scrollTop + readingLine(this.scroller);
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

  goToPage(i, fraction = 0) {
    if (this.current !== i) {
      this.current = i;
      this.onPageChange?.(i);
    }
    this.scroller.scrollTop = this.pageTop(i) + this.pages[i].el.offsetHeight * fraction - (fraction ? 0 : 10);
    this.pinned = { top: this.scroller.scrollTop };
    this.schedule();
  }

  isRendered(i) {
    return !!this.pages[i]?.renderedZoom;
  }

  destroy() {
    this.destroyed = true;
    clearTimeout(this.zoomTimer);
    this.scroller.removeEventListener('scroll', this.onScroll);
    this.root.remove();
  }
}

// 읽는 중으로 칠 높이: 화면의 35%. 맨 위에서는 작은 쪽이 여러 개 보여도 첫 쪽으로 친다
const readingLine = (scroller) => Math.min(scroller.clientHeight * 0.35, 20 + scroller.scrollTop);

// HTML 기반 문서(워드/파워포인트/텍스트 등)에서 현재 쪽 추적
export function trackPages(scroller, getElements, onPageChange) {
  let current = -1;
  let raf = 0;
  let pinned = null;
  const update = () => {
    raf = 0;
    const els = getElements();
    if (!els.length) return;
    if (pinned !== null && Math.abs(scroller.scrollTop - pinned) < 2) return;
    pinned = null;
    const top = scroller.getBoundingClientRect().top;
    const line = readingLine(scroller);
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
      pinned = scroller.scrollTop;
      if (current !== i) {
        current = i;
        onPageChange?.(i);
      }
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

// 쪽 단위 뷰어가 공통으로 내놓는 기능 묶음.
// 찾기·쪽 미리보기·발표·인쇄·이어보기가 형식을 가리지 않고 이 이름들만 쓴다.
export function pagedApi(view, more = {}) {
  return {
    view,
    get pageCount() {
      return view.pageCount;
    },
    fit: 'auto',
    maxAutoZoom: 1.25,
    contentSize: () => view.contentSize(),
    pageSize: (i) => ({ w: view.pages[i].w, h: view.pages[i].h }),
    setZoom: (z) => view.setZoom(z),
    goToPage: (i, fraction) => view.goToPage(i, fraction),
    destroy: () => view.destroy(),
    ...more,
  };
}

// 문서 안에서 찾기 (Ctrl+F).
// - 쪽 단위 문서: 쪽마다 글을 받아 세고, 화면에 그려진 쪽의 글자층에 표시한다.
// - 글·웹 문서: 문서 전체의 글자에서 바로 찾는다.
// - 엑셀: 엔진의 찾기를 쓴다.
import { MAX_RANGES, countIn, findRanges, squash, squashQuery } from '../core/text-search.js';

const $ = (id) => document.getElementById(id);

export function createFind({ scroller, getPage }) {
  const bar = $('find-bar');
  const input = $('find-input');
  const count = $('find-count');
  const prev = $('find-prev');
  const next = $('find-next');

  let viewer = null;
  let seq = 0;
  let query = '';
  let hits = []; // 쪽 문서: {page, k} / 글 문서: Range / 엑셀: 엔진의 결과
  let active = -1;
  let searching = false;
  let texts = []; // 쪽별로 빈칸을 뺀 글 (한 번만 만든다)
  let timer = 0;
  const marked = new Set(); // 표시를 넣어 둔 창(window) 목록

  const mode = () => (!viewer ? null : viewer.find ? 'engine' : viewer.pageText ? 'paged' : viewer.textRoot ? 'dom' : null);
  const available = () => mode() !== null;

  function updateCount() {
    const none = !query;
    count.textContent = none ? '' : !hits.length ? (searching ? '찾는 중…' : '없어요') : `${active + 1} / ${hits.length}${searching ? '…' : mode() === 'dom' && hits.length >= MAX_RANGES ? '+' : ''}`;
    bar.classList.toggle('none', !none && !searching && !hits.length);
    prev.disabled = next.disabled = !hits.length;
  }

  function clearMarks() {
    for (const win of marked) {
      win.CSS?.highlights?.delete('find');
      win.CSS?.highlights?.delete('find-active');
    }
    marked.clear();
  }

  function mark(ranges, current) {
    const byWindow = new Map();
    const push = (r, kind) => {
      const win = r.startContainer.ownerDocument.defaultView;
      if (!win?.CSS?.highlights) return;
      if (!byWindow.has(win)) byWindow.set(win, { all: [], active: [] });
      byWindow.get(win)[kind].push(r);
    };
    for (const r of ranges) if (r !== current) push(r, 'all');
    if (current) push(current, 'active');
    clearMarks();
    for (const [win, { all, active: on }] of byWindow) {
      win.CSS.highlights.set('find', new win.Highlight(...all));
      win.CSS.highlights.set('find-active', new win.Highlight(...on));
      marked.add(win);
    }
  }

  function reveal(range) {
    const frame = range.startContainer.ownerDocument.defaultView?.frameElement;
    const inner = range.getBoundingClientRect();
    const f = frame?.getBoundingClientRect() ?? { left: 0, top: 0, width: 1 };
    const k = frame ? f.width / frame.offsetWidth : 1; // 줄이거나 키워서 보여 주는 중일 때
    const r = { top: inner.top * k, left: inner.left * k, width: inner.width * k, height: inner.height * k };
    const v = scroller.getBoundingClientRect();
    const top = r.top + f.top - v.top;
    const left = r.left + f.left - v.left;
    if (top < 60 || top + r.height > v.height - 60) scroller.scrollTop += top - v.height * 0.4;
    if (left < 10 || left + r.width > v.width - 10) scroller.scrollLeft += left - v.width * 0.4;
  }

  // 화면에 그려져 있는 쪽들에 표시를 다시 칠한다
  function paintPages(scroll) {
    const cur = hits[active];
    const all = [];
    let current = null;
    for (const i of viewer.view.near) {
      const layer = viewer.view.isRendered(i) && viewer.view.pages[i].el.querySelector('.find-layer');
      if (!layer) continue;
      const ranges = findRanges(layer, query);
      all.push(...ranges);
      if (cur?.page === i) current = ranges[Math.min(cur.k, ranges.length - 1)] ?? null;
    }
    mark(all, current);
    if (scroll && current) reveal(current);
    return !!current;
  }

  let wantScroll = false;
  async function go(i) {
    if (!hits.length) return;
    active = (i + hits.length) % hits.length;
    updateCount();
    const kind = mode();
    if (kind === 'dom') {
      mark(hits, hits[active]);
      reveal(hits[active]);
    } else if (kind === 'paged') {
      const { page } = hits[active];
      wantScroll = true;
      if (viewer.view.isRendered(page) && viewer.view.near.has(page)) wantScroll = !paintPages(true);
      else viewer.goToPage(page);
    }
  }

  async function run({ jump = true } = {}) {
    const mine = ++seq;
    const typed = input.value;
    query = squashQuery(typed);
    hits = [];
    active = -1;
    clearMarks();
    viewer?.find?.clear();
    if (!query || !available()) {
      searching = false;
      updateCount();
      return;
    }
    searching = true;
    updateCount();
    const kind = mode();
    try {
      if (kind === 'engine') {
        const found = await viewer.find.search(typed.trim());
        if (mine !== seq) return;
        hits = found;
        active = found.length ? 0 : -1;
        if (found.length) active = (await viewer.find.next()) ?? 0;
      } else if (kind === 'dom') {
        hits = (viewer.textRoots?.() ?? [viewer.textRoot()]).flatMap((root) => findRanges(root, query)).slice(0, MAX_RANGES);
        const top = scroller.getBoundingClientRect().top;
        const from = hits.findIndex((r) => r.getBoundingClientRect().top + (r.startContainer.ownerDocument.defaultView.frameElement?.getBoundingClientRect().top ?? 0) >= top);
        searching = false;
        if (hits.length) go(Math.max(0, from));
      } else {
        const start = getPage();
        let last = performance.now();
        for (let i = 0; i < viewer.pageCount; i++) {
          if (texts[i] === undefined) {
            const raw = await viewer.pageText(i).catch(() => '');
            if (mine !== seq) return;
            texts[i] = squash(raw).text;
          }
          const n = countIn(texts[i], query);
          for (let k = 0; k < n; k++) hits.push({ page: i, k });
          if (jump && active < 0 && n && i >= start) go(hits.length - n);
          if (performance.now() - last > 24) {
            updateCount();
            await new Promise((r) => setTimeout(r));
            if (mine !== seq) return;
            last = performance.now();
          }
        }
        searching = false;
        if (active < 0 && hits.length) go(0);
        else if (hits.length) paintPages(false);
      }
    } catch (err) {
      console.warn('find', err);
    }
    if (mine !== seq) return;
    searching = false;
    updateCount();
  }

  async function step(dir) {
    clearTimeout(timer);
    if (squashQuery(input.value) !== query) return run();
    if (!hits.length) return;
    if (mode() === 'engine') {
      active = (await (dir > 0 ? viewer.find.next() : viewer.find.prev())) ?? active;
      updateCount();
    } else go(active + dir);
  }

  function close() {
    if (bar.hidden) return false;
    clearTimeout(timer);
    seq++;
    searching = false;
    bar.hidden = true;
    clearMarks();
    viewer?.find?.clear();
    hits = [];
    query = '';
    updateCount();
    scroller.focus({ preventScroll: true });
    return true;
  }

  input.addEventListener('input', () => {
    clearTimeout(timer);
    timer = setTimeout(run, 180);
  });
  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return; // 한글을 조합하는 중의 Enter 는 글자 확정이다
    if (e.key === 'Enter') {
      e.preventDefault();
      step(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape') {
      e.stopPropagation();
      close();
    }
  });
  prev.addEventListener('click', () => step(-1));
  next.addEventListener('click', () => step(1));
  $('find-close').addEventListener('click', close);

  return {
    available,
    get isOpen() {
      return !bar.hidden;
    },
    open() {
      if (!available()) return false;
      const picked = String(window.getSelection?.() ?? '').trim();
      if (picked && picked.length < 80 && !picked.includes('\n')) input.value = picked;
      bar.hidden = false;
      input.focus();
      input.select();
      if (input.value) run();
      else updateCount();
      return true;
    },
    close,
    step,
    attach(v) {
      clearTimeout(timer);
      seq++;
      searching = false;
      viewer = v;
      texts = [];
      hits = [];
      query = '';
      clearMarks();
      if (v?.view && v.pageText) {
        v.view.rendered = (i) => {
          if (bar.hidden || !query) return;
          const hit = paintPages(wantScroll && hits[active]?.page === i);
          if (hit && hits[active]?.page === i) wantScroll = false;
        };
      }
      if (!v || !available()) {
        bar.hidden = true;
      } else if (!bar.hidden) run({ jump: false });
      updateCount();
    },
  };
}

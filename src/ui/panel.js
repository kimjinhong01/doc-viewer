// 옆 칸: 쪽 미리보기와 목차
import { PagedView } from '../core/paged.js';
import { settings } from './settings.js';

const $ = (id) => document.getElementById(id);
const THUMB = 136;

export function createPanel({ goToPage, getPage, onToggle }) {
  const panel = $('panel');
  const thumbsEl = $('thumbs');
  const outlineEl = $('outline');
  const tabThumbs = $('tab-thumbs');
  const tabOutline = $('tab-outline');
  const narrow = () => window.innerWidth <= 700;

  let viewer = null;
  let outline = [];
  let thumbs = null;
  let seq = 0;

  const hasThumbs = () => !!(viewer?.draw && viewer.pageSize && viewer.pageCount > 1);
  const available = () => hasThumbs() || outline.length > 0;

  function dropThumbs() {
    thumbs?.destroy();
    thumbs = null;
    thumbsEl.replaceChildren();
  }

  function buildThumbs() {
    if (thumbs || !hasThumbs()) return;
    const v = viewer;
    const sizes = Array.from({ length: v.pageCount }, (_, i) => {
      const { w, h } = v.pageSize(i);
      const k = Math.min(THUMB / w, (THUMB * 1.6) / h);
      return { w: w * k, h: h * k };
    });
    const pixels = Math.min(2, window.devicePixelRatio || 1);
    thumbs = new PagedView({
      container: thumbsEl,
      scroller: thumbsEl,
      sizes,
      rerenderOnZoom: false,
      renderPage: async (i, el) => {
        const node = await v.draw(i, Math.round(sizes[i].w * pixels));
        if (viewer !== v || !thumbs) return;
        // PDF 는 쪽 크기를 나중에야 알게 된다. 그려 보고 다르면 맞춘다
        const shape = node instanceof HTMLCanvasElement ? { w: node.width, h: node.height } : v.pageSize(i);
        const k = Math.min(THUMB / shape.w, (THUMB * 1.6) / shape.h);
        if (Math.abs(shape.w * k - sizes[i].w) > 1.5 || Math.abs(shape.h * k - sizes[i].h) > 1.5) thumbs.updateSize(i, (sizes[i].w = shape.w * k), (sizes[i].h = shape.h * k));
        el.replaceChildren(node);
      },
      releasePage: (i, el) => el.replaceChildren(),
    });
    thumbs.maxActive = 1; // 본문 그리기를 방해하지 않게 하나씩
    thumbs.pages.forEach((p, i) => {
      p.el.tabIndex = -1;
      p.el.setAttribute('role', 'button');
      p.el.setAttribute('aria-label', `${i + 1}쪽`);
    });
    current(getPage());
  }

  function buildOutline() {
    outlineEl.replaceChildren(
      ...outline.map((item) => {
        const b = document.createElement('button');
        b.textContent = item.title;
        b.style.setProperty('--level', Math.min(5, item.level));
        if (item.level > 0) b.dataset.deep = '';
        b.addEventListener('click', () => {
          if (narrow()) close();
          if (item.go) item.go();
          else goToPage(item.page);
        });
        return b;
      }),
    );
  }

  function show(tab) {
    const onOutline = tab === 'outline' ? outline.length > 0 : !hasThumbs();
    tabThumbs.hidden = !hasThumbs();
    tabOutline.hidden = !outline.length;
    tabThumbs.setAttribute('aria-selected', String(!onOutline));
    tabOutline.setAttribute('aria-selected', String(onOutline));
    tabThumbs.tabIndex = onOutline ? -1 : 0;
    tabOutline.tabIndex = onOutline ? 0 : -1;
    thumbsEl.hidden = onOutline;
    outlineEl.hidden = !onOutline;
    if (!onOutline) {
      buildThumbs();
      current(getPage());
    }
  }

  function open() {
    if (!available()) return;
    panel.hidden = false;
    show(settings.get('panel-tab', 'thumbs'));
    if (!narrow()) settings.set('panel', true);
    onToggle(true);
  }

  function close() {
    if (panel.hidden) return false;
    panel.hidden = true;
    if (!narrow()) settings.set('panel', false);
    onToggle(false);
    return true;
  }

  function current(i) {
    if (!thumbs || panel.hidden || thumbsEl.hidden) return;
    const old = thumbsEl.querySelector('.page.current');
    old?.classList.remove('current');
    old?.removeAttribute('aria-current');
    if (old) old.tabIndex = -1;
    const el = thumbs.pages[i]?.el;
    if (!el) return;
    el.classList.add('current');
    el.setAttribute('aria-current', 'page');
    el.tabIndex = 0;
    const top = thumbs.pageTop(i);
    const from = thumbsEl.scrollTop;
    if (top < from + 12 || top + el.offsetHeight > from + thumbsEl.clientHeight - 24) thumbsEl.scrollTop = top - thumbsEl.clientHeight / 2 + el.offsetHeight / 2;
  }

  thumbsEl.addEventListener('click', (e) => {
    const page = e.target.closest('.page');
    if (!page) return;
    goToPage(Number(page.dataset.index));
    if (narrow()) close();
  });
  // 자판: 위아래로 옮겨 다니고 Enter 로 연다
  thumbsEl.addEventListener('keydown', (e) => {
    const page = e.target.closest('.page');
    if (!page) return;
    const i = Number(page.dataset.index);
    const to = { ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: thumbs.pages.length - 1 }[e.key];
    if (e.key === 'Enter' || e.key === ' ') page.click();
    else if (to !== undefined) thumbs.pages[to]?.el.focus();
    else return;
    e.preventDefault();
    e.stopPropagation();
  });
  outlineEl.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    const next = e.key === 'ArrowDown' ? e.target.nextElementSibling : e.target.previousElementSibling;
    next?.focus();
    e.preventDefault();
    e.stopPropagation();
  });
  for (const [tab, other] of [[tabThumbs, tabOutline], [tabOutline, tabThumbs]]) {
    tab.addEventListener('keydown', (e) => {
      if (!/^Arrow(Left|Right)$/.test(e.key) || other.hidden) return;
      e.preventDefault();
      e.stopPropagation();
      other.click();
      other.focus();
    });
  }
  tabThumbs.addEventListener('click', () => {
    settings.set('panel-tab', 'thumbs');
    show('thumbs');
  });
  tabOutline.addEventListener('click', () => {
    settings.set('panel-tab', 'outline');
    show('outline');
  });
  $('panel-close').addEventListener('click', close);

  return {
    available,
    close,
    current,
    get isOpen() {
      return !panel.hidden;
    },
    toggle: () => (panel.hidden ? open() : close()),
    // 새 문서. 목차는 시간이 걸릴 수 있어 나중에 채운다.
    attach(v, onReady) {
      const mine = ++seq;
      dropThumbs();
      viewer = v;
      outline = [];
      outlineEl.replaceChildren();
      panel.hidden = true;
      if (!v) return onReady?.();
      if (hasThumbs() && settings.get('panel', false) && !narrow()) open();
      onReady?.();
      Promise.resolve(v.outline?.())
        .then((list) => {
          if (mine !== seq || !list?.length || (list.length < 2 && !hasThumbs())) return;
          outline = list;
          buildOutline();
          if (!panel.hidden) show(settings.get('panel-tab', 'thumbs'));
          else if (settings.get('panel', false) && !narrow()) open();
          onReady?.();
        })
        .catch((err) => console.warn('outline', err));
    },
    // 돌리기 등으로 쪽 모양이 바뀐 경우
    rebuild() {
      dropThumbs();
      if (!panel.hidden) show(settings.get('panel-tab', 'thumbs'));
    },
  };
}

import { installCopy, selectAll } from './core/copy-text.js';
import './ui/theme.js';
import './ui.css';
import './styles.css';
import { connectKnownFonts } from './core/local-fonts.js';
import { useTrueWidths } from './core/true-widths.js';
import { fromBytes, fromFile, fromUrl, keyOf } from './core/source.js';
import { ACCEPT, BADGE, detectFormat, extOf, formatOf } from './detect.js';
import { createFind } from './ui/find.js';
import { fileIcon } from './ui/format.js';
import { createMenu } from './ui/menu.js';
import { createPanel } from './ui/panel.js';
import { createPrint } from './ui/print.js';
import { createRecentList, fromDesktop, recents } from './ui/recent.js';
import { places, settings } from './ui/settings.js';
import { createShow } from './ui/show.js';
import { currentTheme, setTheme, themeChoice } from './ui/theme.js';

useTrueWidths();

// 문서용 대체 글꼴 목록 (public/fonts). 첫 화면을 막지 않도록 시작 후에 붙인다.
document.head.append(Object.assign(document.createElement('link'), { rel: 'stylesheet', href: './fonts/fonts.css' }));

const $ = (id) => document.getElementById(id);
const els = {
  viewport: $('viewport'),
  host: $('doc-host'),
  welcome: $('welcome'),
  dropCard: $('drop-card'),
  dropOverlay: $('drop-overlay'),
  fileInput: $('file-input'),
  fileName: $('file-name'),
  fileTitle: $('file-title'),
  fileBadge: $('file-badge'),
  status: $('status'),
  statusText: $('status-text'),
  pager: $('pager'),
  pageInput: $('page-input'),
  pageTotal: $('page-total'),
  zoomCtrl: $('zoom-ctrl'),
  zoomLabel: $('btn-zoom-label'),
  pwDialog: $('password-dialog'),
  pwInput: $('password-input'),
  pwMsg: $('password-msg'),
};

// 형식별 엔진. 앞의 것이 열지 못하면 다음 엔진으로 다시 시도한다.
const lazy = (load, name = 'default') => async (o) => (await load())[name](o);
const office = () => import('./viewers/office.js');
const web = () => import('./viewers/web.js');
const cad = () => import('./viewers/cad.js');
const engines = {
  pdf: [lazy(() => import('./viewers/pdf.js'))],
  hwp: [lazy(() => import('./viewers/hwp.js'))],
  docx: [lazy(office, 'openWord'), lazy(() => import('./viewers/docx.js'))],
  word: [lazy(office, 'openWord')],
  rtf: [lazy(office, 'openRtf')],
  sheet: [lazy(office, 'openWorkbook'), lazy(() => import('./viewers/sheet.js'))],
  table: [lazy(office, 'openTable'), lazy(() => import('./viewers/sheet.js'))],
  pptx: [lazy(office, 'openSlides'), lazy(() => import('./viewers/pptx.js'))],
  slides: [lazy(office, 'openSlides')],
  image: [lazy(() => import('./viewers/image.js'))],
  raster: [lazy(() => import('./viewers/raster.js'))],
  media: [lazy(() => import('./viewers/media.js'))],
  iwork: [lazy(() => import('./viewers/iwork.js'))],
  archive: [lazy(() => import('./viewers/archive.js'))],
  mail: [lazy(() => import('./viewers/mail.js'))],
  epub: [lazy(web, 'openEpub')],
  markdown: [lazy(web, 'openMarkdown'), lazy(() => import('./viewers/text.js'))],
  html: [lazy(web, 'openHtml'), lazy(() => import('./viewers/text.js'))],
  notebook: [lazy(web, 'openNotebook'), lazy(() => import('./viewers/text.js'))],
  dxf: [lazy(cad, 'openDxf')],
  dwg: [lazy(cad, 'openDwg')],
  model: [lazy(() => import('./viewers/model.js'))],
  font: [lazy(() => import('./viewers/font.js'))],
  text: [lazy(() => import('./viewers/text.js'))],
};
const VISUAL = new Set(['image', 'raster', 'media']); // 화살표로 앞뒤 파일을 넘겨 보는 형식

const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5, 6, 8, 12, 16, 24, 32, 40];
const ZOOM_MIN = 0.05;
const ZOOM_MAX = 6;
const MAX_BYTES = 1.9 * 1024 ** 3; // 브라우저가 한 번에 읽을 수 있는 크기

// 파일을 고르거나 넘겨받는 중. 이때 새 버전으로 바꿔 끼우면 고른 파일을 잃는다
let receiving = 0;
let picking = false;
// 앱의 조각(형식별 엔진)을 받지 못했다: 인터넷이 없거나, 그사이 새 버전이 올라와 옛 조각이 사라진 것
let pieceMissing = false;
window.addEventListener('vite:preloadError', () => (pieceMissing = true));

const state = {
  viewer: null,
  source: null, // 지금 열린(또는 여는 중인, 실패한) 파일
  stack: [], // 압축 파일·메일에서 들어온 경우 돌아갈 곳
  format: null,
  neighbors: { prev: null, next: null },
  zoom: 1,
  zoomMode: 'auto', // 'auto' | 'width' | 'page' | 'manual'
  openSeq: 0,
  page: 0,
};

const isNative = !!window.Capacitor?.isNativePlatform?.();
const isMobileDevice = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/i.test(navigator.platform));
const isNarrow = () => window.innerWidth <= 700;

const find = createFind({ scroller: els.viewport, getPage: () => state.page });
const show = createShow({ getPage: () => state.page, goToPage });
const printer = createPrint({ getPage: () => state.page, setStatus: showStatus, hideStatus, toast });
const panel = createPanel({
  goToPage,
  getPage: () => state.page,
  onToggle: (on) => $('btn-panel').classList.toggle('on', on),
});
const recentList = createRecentList({ open: openRecent });

/* ───────────────────────── 파일 열기 ───────────────────────── */

function userError(title, detail) {
  return Object.assign(new Error(detail), { title, userFacing: true });
}

async function openSource(source, { stack = [] } = {}) {
  const seq = ++state.openSeq;
  const alive = () => seq === state.openSeq;
  closeDocument();
  state.source = source;
  state.stack = stack;
  state.format = null;
  pieceMissing = false;
  els.welcome.hidden = true;
  setTitle(source.name, formatOf(source.name));
  refreshTools();
  syncHistory();
  showStatus('여는 중…');

  try {
    if (source.size === 0) throw userError('빈 파일이에요', '내용이 하나도 없는 파일(0바이트)이에요. 다운로드가 덜 됐을 수 있으니 다시 받아 보세요.');
    if (/^~\$/.test(source.name) && source.size < 2000) throw userError('문서가 아니라 임시 파일이에요', '오피스가 문서를 여는 동안 잠깐 만드는 파일이라 내용이 없어요. 이름 앞에 ~$ 가 없는 원래 파일을 열어 주세요.');
    // 동영상은 커서 통째로 읽지 않고, 앞부분만 보고 재생기에 넘긴다
    let bytes = null;
    let format = null;
    if (formatOf(source.name) === 'media' && detectFormat(source.name, await source.head(4096)) === 'media') format = 'media';
    else {
      if (source.size > MAX_BYTES) throw userError('너무 큰 파일이에요', '2GB 가 넘는 문서는 이 앱에서 열 수 없어요.');
      bytes = await source.read();
      if (!bytes.length) throw userError('빈 파일이에요', '내용이 하나도 없는 파일(0바이트)이에요. 다운로드가 덜 됐을 수 있으니 다시 받아 보세요.');
      format = detectFormat(source.name, bytes);
    }
    if (!alive()) return;
    if (!format) throw userError('열 수 없는 파일이에요', '지원하지 않는 형식이거나 파일이 손상됐어요.');
    state.format = format;
    setTitle(source.name, format);

    await connectKnownFonts();
    if (!alive()) return;
    let viewer = null;
    let firstError = null;
    for (const open of engines[format]) {
      const container = document.createElement('div');
      container.className = `doc doc-${format}`;
      els.host.append(container);
      try {
        viewer = await open({
          container,
          scroller: els.viewport,
          source,
          bytes,
          name: source.name,
          ext: extOf(source.name),
          theme: currentTheme(),
          openNested,
          onPageChange: (i) => alive() && updatePage(i),
          onLayoutChange: () => alive() && applyZoom(),
          onZoomChange: (z) => alive() && zoomChangedInside(z),
          askPassword: async (retry) => {
            const password = alive() ? await askPassword(retry) : null;
            return alive() ? password : null;
          },
          setStatus: (msg) => alive() && showStatus(msg),
        });
        if (alive() && isBlank(viewer, container)) throw new Error('nothing rendered');
      } catch (err) {
        viewer?.destroy?.();
        viewer = null;
        container.remove();
        if (!alive()) return;
        if (err?.cancelled) throw err;
        console.warn('engine failed', err);
        if (!firstError || (err?.userFacing && !firstError.userFacing)) firstError = err;
        continue;
      }
      if (!alive()) {
        viewer?.destroy?.();
        container.remove();
        return;
      }
      break;
    }
    if (!viewer) throw firstError;

    state.viewer = viewer;
    state.zoomMode = 'auto';
    state.zoom = 0;
    state.page = 0;
    els.viewport.scrollTo(0, 0);
    els.pager.hidden = viewer.pageCount < 2;
    els.pageTotal.textContent = String(viewer.pageCount || 1);
    els.zoomCtrl.hidden = viewer.zoomable === false;
    updatePage(0);
    applyZoom();
    find.attach(viewer);
    show.attach(viewer);
    printer.attach(viewer);
    panel.attach(viewer, refreshTools);
    els.viewport.focus({ preventScroll: true });
    hideStatus();
    resumePlace(source, viewer);
    if (viewer.notice) toast(viewer.notice);
    if (viewer.hint && !settings.get(`hint-${format}`)) {
      settings.set(`hint-${format}`, true);
      toast(viewer.hint);
    }
    loadNeighbors(source, format);
    if (!stack.length) recents.add(source);
  } catch (err) {
    if (!alive()) return;
    closeDocument();
    if (err?.cancelled) {
      hideStatus();
      leave();
      return;
    }
    console.error(err);
    if (pieceMissing || err?.pieceMissing || /dynamically imported module|importing a module script/i.test(String(err?.message))) {
      err = navigator.onLine
        ? Object.assign(userError('앱이 새 버전으로 바뀌었어요', '아래 버튼을 눌러 새로 불러온 뒤 파일을 다시 열어 주세요.'), { reload: true })
        : userError('인터넷 연결이 한 번 필요해요', '이런 파일을 여는 기능을 아직 받아 두지 않았어요. 인터넷에 연결한 뒤 다시 열어 주세요. 한 번 받으면 다음부터는 인터넷 없이도 열려요.');
    }
    showError(err);
    loadNeighbors(source, state.format ?? formatOf(source.name));
  }
}

// 압축 파일·메일 안의 파일. 암호를 묻거나 실패하면 목록에 그대로 머문다.
//   item: {name, read()}   items: 같은 묶음의 파일들 (사진을 이어서 넘겨 볼 때)
async function nestedSource(item, items) {
  const source = fromBytes(item.name, await item.read());
  source.nested = true;
  if (items) source.siblings = async () => items.map((s) => ({ name: s.name, current: s === item, resolve: () => nestedSource(s, items) }));
  return source;
}

async function openNested(item, items) {
  const parent = state.source;
  const seq = state.openSeq;
  const place = currentPlace();
  showStatus('여는 중…');
  try {
    const source = await nestedSource(item, items);
    if (seq !== state.openSeq) return;
    await openSource(source, { stack: [...state.stack, { source: parent, place }] });
  } catch (err) {
    if (seq !== state.openSeq) return;
    hideStatus();
    if (err?.cancelled) return;
    console.warn(err);
    toast(err?.userFacing ? err.message : '이 파일은 꺼내지 못했어요. 손상됐을 수 있어요.');
  }
}

// 한 단계 위로: 들어온 목록이 있으면 그리로, 없으면 첫 화면으로
function leave() {
  const parent = state.stack.at(-1);
  if (parent) {
    parent.source.resumeAt = parent.place;
    return openSource(parent.source, { stack: state.stack.slice(0, -1) });
  }
  state.openSeq++;
  closeDocument();
  state.source = null;
  state.format = null;
  els.welcome.hidden = false;
  setTitle(null, null);
  hideStatus();
  refreshTools();
  syncHistory();
  recentList.refresh();
  window.dispatchEvent(new Event('went-home'));
  els.viewport.scrollTo(0, 0);
  setTimeout(updateApp, 400);
}

// 엔진이 오류 없이 끝났는데 아무것도 그리지 않은 경우를 잡는다. (빈 화면 대신 안내를 띄우려고)
function isBlank(viewer, container) {
  if (viewer.pageCount > 0) return false;
  return !container.querySelector('canvas, svg, img, table, video, audio, iframe, pre, textarea, .sheet-empty') && !container.textContent.trim();
}

function closeDocument() {
  savePlace();
  if (els.pwDialog.open) els.pwDialog.close('');
  show.attach(null);
  find.attach(null);
  printer.attach(null);
  panel.attach(null);
  menu.close();
  const viewer = state.viewer;
  state.viewer = null;
  state.neighbors = { prev: null, next: null };
  try {
    viewer?.destroy?.();
  } catch (e) {
    console.warn(e);
  }
  els.host.replaceChildren();
  els.pager.hidden = true;
  els.zoomCtrl.hidden = true;
  $('file-prev').hidden = $('file-next').hidden = true;
  hideToast();
}

// 파일을 넘겨받는 단계에서 실패한 경우
function failOpen(name, title, detail) {
  state.openSeq++;
  closeDocument();
  state.source = { name };
  state.stack = [];
  setTitle(name, null);
  syncHistory();
  showError(userError(title, detail));
}

function showError(err) {
  const box = document.createElement('div');
  box.className = 'notice';
  const title = document.createElement('h2');
  title.textContent = err?.title || '문서를 열지 못했어요';
  const detail = document.createElement('p');
  detail.textContent = err?.userFacing ? err.message : '파일이 손상됐거나 아직 지원하지 않는 구성이에요.';
  const button = document.createElement('button');
  button.className = 'btn-primary';
  button.textContent = err?.reload ? '새로 불러오기' : state.stack.length ? '목록으로 돌아가기' : '다른 파일 열기';
  button.addEventListener('click', () => (err?.reload ? location.reload() : state.stack.length ? leave() : pickFile()));
  if (state.source?.name) box.append(fileIcon(state.source.name));
  box.append(title, detail, button);
  els.host.replaceChildren(box);
  els.welcome.hidden = true;
  hideStatus();
  refreshTools();
}

// 여러 개를 한꺼번에 고르면 첫 파일을 열고 나머지는 화살표로 넘겨 본다
function openSources(sources) {
  const list = sources.filter(Boolean);
  if (!list.length) return;
  if (list.length > 1) {
    for (const s of list) {
      s.playlist = true;
      s.siblings = async () => list.map((x) => ({ name: x.name, current: x === s, resolve: async () => x }));
    }
  }
  openSource(list[0]);
}

async function toSource(file, handle) {
  // 윈도우 앱에서는 경로를 알 수 있어 최근 파일·폴더 안 이동이 된다
  const known = await window.desktop?.fromFile?.(file).catch(() => null);
  if (known) return fromDesktop(known);
  const source = fromFile(file, handle);
  source.keepCopy = isMobileDevice && !handle;
  return source;
}

async function openFiles(files) {
  receiving++;
  try {
    openSources(await Promise.all([...files].map((f) => toSource(f))));
  } finally {
    receiving--;
  }
}

async function pickFile() {
  // 크롬·엣지: 최근 파일에서 다시 열 수 있는 방식으로 고른다
  if (window.showOpenFilePicker && !window.desktop && !isMobileDevice) {
    receiving++;
    try {
      const handles = await window.showOpenFilePicker({ multiple: true });
      openSources(await Promise.all(handles.map(async (h) => toSource(await h.getFile(), h))));
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
      console.warn(err);
    } finally {
      receiving--;
    }
  }
  picking = true;
  els.fileInput.value = '';
  els.fileInput.click();
}

async function openRecent(entry) {
  try {
    const source = await recents.open(entry);
    if (source) return openSource(source);
    await recents.forget(entry);
    recentList.refresh();
    toast('파일이 옮겨졌거나 지워졌어요. 목록에서 뺐어요.');
  } catch (err) {
    if (err?.cancelled) return;
    console.warn(err);
    if (err?.unplugged) return toast('파일이 있던 드라이브나 폴더가 연결돼 있지 않아요. 연결한 뒤 다시 눌러 주세요.');
    toast('파일을 다시 열지 못했어요. 열기를 눌러 골라 주세요.');
  }
}

/* ───────── 이전 / 다음 파일 ───────── */

async function loadNeighbors(source, format) {
  const seq = state.openSeq;
  let list = [];
  try {
    list = (await source.siblings?.()) ?? [];
  } catch (err) {
    console.warn('siblings', err);
  }
  if (seq !== state.openSeq) return;
  if (!source.playlist) list = VISUAL.has(format) ? list.filter((s) => VISUAL.has(formatOf(s.name)) || s.current) : [];
  const at = list.findIndex((s) => s.current);
  state.neighbors = { prev: at > 0 ? list[at - 1] : null, next: at >= 0 ? list[at + 1] ?? null : null };
  for (const [id, n] of [['file-prev', state.neighbors.prev], ['file-next', state.neighbors.next]]) {
    $(id).hidden = !n;
    if (n) $(id).title = n.name;
  }
}

async function openNeighbor(dir) {
  const target = dir > 0 ? state.neighbors.next : state.neighbors.prev;
  if (!target) return false;
  const stack = state.stack;
  const seq = state.openSeq;
  try {
    const source = await target.resolve();
    if (seq === state.openSeq) openSource(source, { stack });
  } catch (err) {
    if (!err?.cancelled) toast('파일이 옮겨졌거나 지워졌어요.');
  }
  return true;
}

/* ───────── 이어 보기 ───────── */

function currentPlace() {
  const v = state.viewer;
  if (!v) return null;
  if (v.position) return v.position();
  if (v.view) {
    const a = v.view.anchorAt(els.viewport.clientWidth / 2, 0);
    if (a?.fy >= 0.995 && a.i < v.pageCount - 1) return { i: a.i + 1, f: 0 }; // 쪽 사이 여백에 걸친 경우
    return a && { i: a.i, f: Math.max(0, Math.min(1, a.fy)) };
  }
  const max = els.viewport.scrollHeight - els.viewport.clientHeight;
  return max > 0 ? { r: els.viewport.scrollTop / max } : null;
}

function savePlace() {
  if (!state.viewer || !state.source) return;
  const at = currentPlace();
  const started = at && (at.i > 0 || at.f > 0.5 || at.r > 0.02 || at.sheet > 0);
  places.set(keyOf(state.source), started ? at : null);
}

function goToPlace(v, at) {
  if (v.restore && at.sheet !== undefined) v.restore(at);
  else if (at.i !== undefined && v.pageCount) {
    const i = Math.min(at.i, v.pageCount - 1);
    v.goToPage(i, at.f > 0.02 ? at.f : 0);
    updatePage(i);
  } else if (at.r) els.viewport.scrollTop = at.r * (els.viewport.scrollHeight - els.viewport.clientHeight);
}

function resumePlace(source, viewer) {
  if (source.resumeAt !== undefined) {
    // 압축 파일 목록으로 돌아온 경우: 조용히 보던 자리로
    if (source.resumeAt) goToPlace(viewer, source.resumeAt);
    delete source.resumeAt;
    return;
  }
  const at = settings.get('remember', true) && places.get(keyOf(source));
  if (!at || viewer.zoomable === false) return;
  goToPlace(viewer, at);
  const label = at.sheet !== undefined ? '지난번에 보던 시트예요.' : at.i > 0 ? `${at.i + 1}쪽부터 이어서 보여 드려요.` : '지난번에 보던 곳이에요.';
  toast(label, '처음부터', () => {
    if (at.sheet !== undefined) viewer.restore({ sheet: 0 });
    else if (viewer.pageCount) goToPage(0);
    els.viewport.scrollTo(0, 0);
  });
}

window.addEventListener('pagehide', savePlace);
document.addEventListener('visibilitychange', () => document.hidden && savePlace());

/* ───────── 뒤로 가기 ───────── */

// 문서를 열면 방문 기록을 하나 쌓아, 휴대폰의 뒤로 가기가 앱을 끄지 않고 한 단계씩 돌아가게 한다.
let guarded = false;
let ignorePop = false;
function syncHistory() {
  if (isNative) return; // 안드로이드 앱은 window.__back 을 직접 부른다
  if (state.source && !guarded) {
    history.pushState({ doc: true }, '');
    guarded = true;
  } else if (!state.source && guarded) {
    guarded = false;
    ignorePop = true;
    history.back();
  }
}
window.addEventListener('popstate', () => {
  if (ignorePop) {
    ignorePop = false;
    return;
  }
  guarded = false;
  stepBack();
  syncHistory();
});

// 열려 있는 것을 하나만 닫는다. 닫을 것이 없으면 false
function stepBack() {
  const dialog = document.querySelector('dialog[open]');
  if (dialog) {
    dialog.close('');
    return true;
  }
  if (show.close() || menu.close() || find.close() || (isNarrow() && panel.close())) return true;
  if (!state.source) return false;
  leave();
  return true;
}
window.__back = stepBack;

/* ───────────────────────── 도구 모음 ───────────────────────── */

function setTitle(name, format) {
  els.fileName.textContent = name || '문서 뷰어';
  els.fileTitle.title = name || '';
  document.title = name ? `${name} - 문서 뷰어` : '문서 뷰어';
  const badge = format && BADGE[format];
  els.fileBadge.hidden = !badge;
  if (badge) {
    els.fileBadge.textContent = badge[0];
    els.fileBadge.className = `file-badge ${badge[1]}`;
  }
}

// 지금 문서에서 쓸 수 있는 것만 보여 준다
function refreshTools() {
  const open = !!state.source;
  $('btn-back').hidden = !open;
  $('btn-back').title = state.stack.length ? '목록으로' : '첫 화면으로';
  $('brand').hidden = open;
  $('btn-open').hidden = !open;
  $('btn-panel').hidden = !panel.available();
  $('btn-find').hidden = !find.available();
  $('btn-show').hidden = !(state.viewer?.slides && show.available());
  window.desktop?.setBusy?.(open);
}

function updatePage(i) {
  state.page = i;
  if (document.activeElement !== els.pageInput) els.pageInput.value = String(i + 1);
  const count = state.viewer?.pageCount || 0;
  $('btn-prev').disabled = i <= 0;
  $('btn-next').disabled = i >= count - 1;
  panel.current(i);
}

function goToPage(i) {
  const v = state.viewer;
  if (!v?.pageCount) return;
  const target = Math.max(0, Math.min(v.pageCount - 1, i));
  v.goToPage(target);
  updatePage(target);
}

function rotate() {
  const v = state.viewer;
  if (!v?.rotate) return;
  v.rotate(90);
  state.zoomMode = state.zoomMode === 'manual' ? 'auto' : state.zoomMode;
  const at = state.page;
  state.zoom = 0;
  applyZoom();
  if (v.pageCount > 1) goToPage(at); // 쪽 높이가 모두 바뀌었으니 보던 쪽으로 되돌린다
  panel.rebuild();
}

async function saveCopy() {
  const { name } = state.source;
  const url = URL.createObjectURL(new Blob([await state.source.read()]));
  Object.assign(document.createElement('a'), { href: url, download: name }).click();
  setTimeout(() => URL.revokeObjectURL(url), 60000);
}

const menu = createMenu({
  button: $('btn-more'),
  items() {
    const v = state.viewer;
    const narrow = isNarrow();
    const zoomable = v && v.zoomable !== false;
    return [
      narrow && state.source && { icon: 'open', label: '다른 파일 열기', run: pickFile },
      !narrow && !state.source && { icon: 'open', label: '파일 열기', key: 'Ctrl+O', run: pickFile },
      window.desktop && { icon: 'window', label: '새 창', key: 'Ctrl+N', run: () => window.desktop.newWindow() },
      '-',
      narrow && panel.available() && { icon: 'panel', label: '쪽 미리보기·목차', run: panel.toggle },
      show.available() && v?.pageCount > 0 && (v.slides || v.pageCount > 1) && { icon: 'show', label: '발표 보기', key: 'F5', run: show.open },
      narrow && zoomable && { label: '크기', choices: [{ icon: 'minus', label: '축소', run: () => stepZoom(-1) }, { icon: 'plus', label: '확대', run: () => stepZoom(1) }] },
      zoomable && { icon: 'width', label: '너비에 맞추기', run: () => setZoomMode('width') },
      zoomable && v.contentSize?.()?.height > 0 && { icon: 'fit', label: '한눈에 보이게 맞추기', run: () => setZoomMode('page') },
      v?.rotate && { icon: 'rotate', label: '돌리기', key: 'R', run: rotate },
      '-',
      printer.available() && { icon: 'print', label: '인쇄', key: 'Ctrl+P', run: printer.print },
      state.source?.nested && !isNative && { icon: 'save', label: '파일로 저장', run: saveCopy },
      document.documentElement.requestFullscreen && !isNative && { icon: 'fit', label: document.fullscreenElement ? '전체 화면 끝내기' : '전체 화면', key: 'F11', run: toggleFullscreen },
      '-',
      {
        label: '화면 색',
        choices: [['system', '자동'], ['light', '밝게'], ['dark', '어둡게']].map(([id, label]) => ({ label, on: themeChoice() === id, run: () => setTheme(id) })),
      },
      !isMobileDevice && { icon: 'keys', label: '단축키', key: 'F1', run: () => $('keys-dialog').showModal() },
      { icon: 'info', label: '앱 정보·설정', run: openAbout },
    ];
  },
});

function openAbout() {
  $('about-version').textContent = `버전 ${__APP_VERSION__}`;
  $('opt-recent').checked = settings.get('remember', true);
  $('about-dialog').showModal();
}
$('opt-recent').addEventListener('change', async (e) => {
  settings.set('remember', e.target.checked);
  if (!e.target.checked) await recents.clear();
  recentList.refresh();
});
$('about-licenses').addEventListener('click', () => {
  $('about-dialog').close();
  openSource(fromUrl({ name: '오픈소스 라이선스.txt', url: './licenses.txt' }));
});
for (const name of ['keys', 'about']) $(`${name}-close`).addEventListener('click', () => $(`${name}-dialog`).close());
// 대화 상자 바깥을 누르면 닫힌다
for (const d of document.querySelectorAll('dialog')) {
  d.addEventListener('mousedown', (e) => {
    const r = d.getBoundingClientRect();
    if (e.target === d && (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom)) d.close('');
  });
}

/* ───────── 알림 ───────── */

let statusTimer = 0;
function showStatus(msg) {
  els.statusText.textContent = msg;
  if (!els.status.hidden) return;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => (els.status.hidden = false), 160); // 금방 열리면 번쩍이지 않게
}
function hideStatus() {
  clearTimeout(statusTimer);
  els.status.hidden = true;
}

let toastTimer = 0;
function toast(text, action, run) {
  $('toast-text').textContent = text;
  const button = $('toast-action');
  button.hidden = !action;
  button.textContent = action ?? '';
  button.onclick = () => {
    hideToast();
    run?.();
  };
  $('toast').hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(hideToast, action ? 7000 : 4500);
}
function hideToast() {
  clearTimeout(toastTimer);
  $('toast').hidden = true;
}

/* ───────────────────────── 확대 / 축소 ───────────────────────── */

const zoomMax = () => state.viewer?.maxZoom ?? ZOOM_MAX;

function computeZoom(mode) {
  const v = state.viewer;
  const size = v?.contentSize?.();
  if (!size || !size.width) return 1;
  const pad = isNarrow() ? 12 : 32;
  const fitW = Math.max(100, els.viewport.clientWidth - pad) / size.width;
  const fitH = size.height ? Math.max(100, els.viewport.clientHeight - pad) / size.height : fitW;
  if (mode === 'width') return fitW;
  if (mode === 'page') return Math.min(fitW, fitH);
  switch (v.fit) {
    case 'none':
      return 1;
    case 'page':
      return Math.min(fitW, fitH, v.maxZoom ? Infinity : 1);
    case 'shrink':
      return Math.min(fitW, 1);
    default:
      // 발표 자료는 한 장이 화면에 다 들어오게
      return Math.min(fitW, v.slides ? Math.max(fitH, fitW * 0.6) : Infinity, v.maxAutoZoom ?? 1.25);
  }
}

function applyZoom(newZoom, anchor) {
  const v = state.viewer;
  if (!v || v.zoomable === false) return;
  let z = newZoom;
  if (z == null) z = state.zoomMode === 'manual' ? state.zoom || 1 : computeZoom(state.zoomMode);
  z = Math.max(ZOOM_MIN, Math.min(zoomMax(), z));
  const old = state.zoom;
  els.zoomLabel.textContent = `${Math.round(z * 100)}%`;
  if (old && Math.abs(old - z) < 0.001) return;

  // 확대 기준점(화면 중앙 또는 손가락 위치)이 같은 자리에 머물도록 스크롤을 보정한다.
  const vp = els.viewport;
  const ax = anchor?.x ?? vp.clientWidth / 2;
  const ay = anchor?.y ?? (anchor || !old ? 0 : vp.clientHeight / 2);
  state.zoom = z;
  if (v.view) {
    const a = old ? v.view.anchorAt(ax, ay) : null;
    v.setZoom(z);
    if (a) v.view.restoreAnchor(a, ax, ay);
    return;
  }
  const cx = vp.scrollLeft + ax;
  const cy = vp.scrollTop + ay;
  v.setZoom(z);
  if (old) {
    vp.scrollLeft = (cx * z) / old - ax;
    vp.scrollTop = (cy * z) / old - ay;
  }
}

// 엑셀 뷰어 안에서 Ctrl+휠 등으로 배율이 바뀐 경우
function zoomChangedInside(z) {
  state.zoomMode = 'manual';
  state.zoom = z;
  els.zoomLabel.textContent = `${Math.round(z * 100)}%`;
}

function stepZoom(dir) {
  const cur = state.zoom || 1;
  const next = dir > 0 ? ZOOM_STEPS.find((s) => s > cur + 0.005) ?? zoomMax() : [...ZOOM_STEPS].reverse().find((s) => s < cur - 0.005) ?? ZOOM_MIN;
  state.zoomMode = 'manual';
  applyZoom(next);
}

function setZoomMode(mode) {
  state.zoomMode = mode;
  applyZoom();
}

/* ───────────────────────── 암호 입력 ───────────────────────── */

// 취소를 submit 버튼으로 두면 Enter 가 "취소"로 처리되므로 따로 닫는다.
$('password-cancel').addEventListener('click', () => els.pwDialog.close(''));
$('password-show').addEventListener('change', (e) => (els.pwInput.type = e.target.checked ? 'text' : 'password'));

function askPassword(retry) {
  return new Promise((resolve) => {
    els.pwMsg.textContent = retry ? '암호가 맞지 않아요. 다시 입력하세요.' : '문서를 열려면 암호를 입력하세요.';
    els.pwInput.value = '';
    els.pwInput.type = 'password';
    $('password-show').checked = false;
    hideStatus();
    els.pwDialog.returnValue = ''; // 지난번 값이 남아 있으면 Esc 를 눌러도 확인으로 처리된다
    els.pwDialog.showModal();
    els.pwInput.focus();
    els.pwDialog.addEventListener(
      'close',
      () => {
        const ok = els.pwDialog.returnValue === 'ok';
        resolve(ok ? els.pwInput.value : null);
        els.pwInput.value = '';
        if (ok) showStatus('여는 중…');
      },
      { once: true },
    );
  });
}

/* ───────────────────────── 이벤트 ───────────────────────── */

// 휴대폰의 파일 선택 화면은 .hwp 같은 확장자를 몰라서 필터를 걸면 한글 파일이 회색으로 막힌다.
// 그래서 PC 에서만 형식 필터를 건다.
els.fileInput.accept = isMobileDevice ? '' : ACCEPT;
els.fileInput.addEventListener('change', () => {
  picking = false;
  openFiles(els.fileInput.files);
});
els.fileInput.addEventListener('cancel', () => (picking = false));
const onClick = {
  'btn-open': pickFile,
  'btn-open-big': pickFile,
  'btn-back': leave,
  'btn-prev': () => goToPage(state.page - 1),
  'btn-next': () => goToPage(state.page + 1),
  'btn-zoom-in': () => stepZoom(1),
  'btn-zoom-out': () => stepZoom(-1),
  'btn-zoom-label': () => setZoomMode('auto'),
  'btn-panel': () => panel.toggle(),
  'btn-find': () => (find.isOpen ? find.close() : find.open()),
  'btn-show': () => show.open(),
  'file-prev': () => openNeighbor(-1),
  'file-next': () => openNeighbor(1),
};
for (const [id, run] of Object.entries(onClick)) $(id).addEventListener('click', run);
// 버튼을 누른 뒤에도 방향키·PageDown 이 문서를 움직이게 한다
$('toolbar').addEventListener('click', (e) => {
  if (e.detail && document.activeElement instanceof HTMLButtonElement && state.viewer && !menu.isOpen) els.viewport.focus({ preventScroll: true });
});

els.pageInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const n = parseInt(els.pageInput.value, 10);
    els.viewport.focus({ preventScroll: true });
    if (Number.isFinite(n)) goToPage(n - 1);
  } else if (e.key === 'Escape') {
    e.stopPropagation();
    els.viewport.focus({ preventScroll: true });
  }
});
els.pageInput.addEventListener('focus', () => els.pageInput.select());
els.pageInput.addEventListener('blur', () => (els.pageInput.value = String(state.page + 1)));

function toggleFullscreen() {
  if (document.fullscreenElement) document.exitFullscreen?.();
  else document.documentElement.requestFullscreen?.().catch(() => {});
}

document.addEventListener('keydown', (e) => {
  if (e.defaultPrevented || e.isComposing) return;
  if (show.isOpen) return show.key(e);
  if (document.querySelector('dialog[open]')) return;
  const mod = e.ctrlKey || e.metaKey;
  const key = e.key.toLowerCase();
  const typing = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
  const done = (run) => {
    e.preventDefault();
    run();
  };
  if (mod && !e.altKey) {
    if (key === 'o') done(pickFile);
    else if (key === 'f') find.available() && done(find.open);
    else if (key === 'a' && !typing && state.viewer && !state.viewer.find) done(() => selectAll(state.viewer));
    else if (key === 'p') done(() => (printer.available() ? printer.print() : state.viewer && toast('이 형식은 인쇄할 수 없어요.')));
    else if (key === 'g') find.isOpen && done(() => find.step(e.shiftKey ? -1 : 1));
    else if (key === 'n' && window.desktop) done(() => window.desktop.newWindow());
    else if (key === 'w' && window.desktop) done(() => window.close());
    else if (key === '=' || key === '+') done(() => stepZoom(1));
    else if (key === '-') done(() => stepZoom(-1));
    else if (key === '0') done(() => setZoomMode('auto'));
    return;
  }
  if (e.key === 'F3') return done(() => (find.isOpen ? find.step(e.shiftKey ? -1 : 1) : find.open()));
  if (e.key === 'F5') return done(() => show.available() && show.open());
  if (e.key === 'F11') return done(toggleFullscreen);
  if (e.key === 'F1') return done(() => $('keys-dialog').showModal());
  if (e.key === 'Escape') {
    if (menu.close() || find.close() || (isNarrow() && panel.close())) return e.preventDefault();
    if (state.stack.length) done(leave);
    return;
  }
  if (typing || e.altKey || !state.source) return;
  const v = state.viewer; // 열지 못한 파일이면 없다. 그래도 앞뒤 파일로는 넘어갈 수 있게 한다
  if (key === 'r' || e.code === 'KeyR') return v?.rotate && done(rotate);
  if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
  if (e.target instanceof HTMLMediaElement || v?.find) return; // 재생 위치 이동, 엑셀 셀 이동
  if (v && els.viewport.scrollWidth > els.viewport.clientWidth + 1) return; // 옆으로 넘치면 원래대로 스크롤
  const dir = e.key === 'ArrowRight' ? 1 : -1;
  if (v?.pageCount > 1) done(() => goToPage(state.page + dir));
  else if (dir > 0 ? state.neighbors.next : state.neighbors.prev) done(() => openNeighbor(dir));
});

// Ctrl + 휠 확대/축소
els.viewport.addEventListener(
  'wheel',
  (e) => {
    if (!(e.ctrlKey || e.metaKey)) return;
    e.preventDefault(); // 앱 화면 자체가 커지지 않게
    if (!state.viewer || state.viewer.zoomable === false) return;
    const rect = els.viewport.getBoundingClientRect();
    const factor = Math.exp(-Math.max(-120, Math.min(120, e.deltaY)) * 0.0025);
    state.zoomMode = 'manual';
    applyZoom((state.zoom || 1) * factor, { x: e.clientX - rect.left, y: e.clientY - rect.top });
  },
  { passive: false },
);

// 손가락: 두 손가락 확대, 두 번 두드려 확대, 옆으로 밀어 앞뒤 사진
(() => {
  const vp = els.viewport;
  let pinch = null;
  let start = null;
  let lastTap = null;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const zoomable = () => state.viewer && state.viewer.zoomable !== false;
  vp.addEventListener(
    'touchstart',
    (e) => {
      start = e.touches.length === 1 ? { x: e.touches[0].clientX, y: e.touches[0].clientY, time: e.timeStamp, left: vp.scrollLeft } : null;
      if (e.touches.length !== 2 || !zoomable()) return;
      const rect = vp.getBoundingClientRect();
      const [a, b] = e.touches;
      pinch = { d0: dist(e.touches), z0: state.zoom || 1, ratio: 1, x: (a.clientX + b.clientX) / 2 - rect.left, y: (a.clientY + b.clientY) / 2 - rect.top };
      els.host.style.transformOrigin = `${vp.scrollLeft + pinch.x}px ${vp.scrollTop + pinch.y}px`;
    },
    { passive: true },
  );
  vp.addEventListener(
    'touchmove',
    (e) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const z = Math.max(ZOOM_MIN, Math.min(zoomMax(), pinch.z0 * (dist(e.touches) / pinch.d0)));
      pinch.ratio = z / pinch.z0;
      els.host.style.transform = `scale(${pinch.ratio})`;
    },
    { passive: false },
  );
  const endPinch = () => {
    if (!pinch) return;
    const { z0, ratio, x, y } = pinch;
    pinch = null;
    els.host.style.transform = '';
    els.host.style.transformOrigin = '';
    if (Math.abs(ratio - 1) > 0.01) {
      state.zoomMode = 'manual';
      applyZoom(z0 * ratio, { x, y });
    }
  };
  vp.addEventListener('touchcancel', endPinch);
  vp.addEventListener('touchend', (e) => {
    if (pinch) {
      start = null;
      return endPinch();
    }
    if (!start || e.touches.length) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - start.x;
    const dy = t.clientY - start.y;
    const quick = e.timeStamp - start.time < 500;
    const still = vp.scrollWidth <= vp.clientWidth + 1;
    const over = e.over ?? e.target;
    if (quick && still && !over.closest?.('input, .audio-card .keys-row') && Math.abs(dx) > 60 && Math.abs(dy) < 40 && (state.neighbors.prev || state.neighbors.next) && VISUAL.has(state.format ?? formatOf(state.source?.name))) {
      openNeighbor(dx < 0 ? 1 : -1);
      lastTap = null;
      return;
    }
    if (!quick || Math.hypot(dx, dy) > 12 || !zoomable() || state.viewer?.find || over.closest?.('a, button, input, video')) {
      lastTap = null;
      return;
    }
    if (lastTap && e.timeStamp - lastTap.time < 320 && Math.hypot(t.clientX - lastTap.x, t.clientY - lastTap.y) < 30) {
      e.preventDefault();
      lastTap = null;
      const rect = vp.getBoundingClientRect();
      if (state.zoomMode === 'manual') setZoomMode('auto');
      else {
        state.zoomMode = 'manual';
        applyZoom((state.zoom || 1) * 2.2, { x: t.clientX - rect.left, y: t.clientY - rect.top });
      }
    } else lastTap = { x: t.clientX, y: t.clientY, time: e.timeStamp };
  });
})();

// 창 크기가 바뀌면 자동 맞춤 다시 계산
new ResizeObserver(() => {
  if (state.viewer && state.zoomMode !== 'manual') applyZoom();
}).observe(els.viewport);

// 끌어다 놓기
(() => {
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    document.documentElement.classList.add('dragging-file');
    if (depth++ === 0) {
      els.dropOverlay.hidden = !state.source;
      els.dropCard.classList.add('dragging');
    }
  });
  window.addEventListener('dragover', (e) => {
    if (hasFiles(e)) e.preventDefault();
  });
  const reset = () => {
    depth = 0;
    document.documentElement.classList.remove('dragging-file');
    els.dropOverlay.hidden = true;
    els.dropCard.classList.remove('dragging');
  };
  window.addEventListener('drag-check', () => depth === 0 && reset()); // 웹 문서 틀 위로만 스쳐 지나간 경우
  window.addEventListener('dragleave', (e) => {
    if (hasFiles(e) && --depth <= 0) reset();
  });
  window.addEventListener('drop', async (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    reset();
    const items = [...e.dataTransfer.items].filter((i) => i.kind === 'file');
    const picked = items.map((i) => ({
      file: i.getAsFile(),
      folder: !!i.webkitGetAsEntry?.()?.isDirectory,
      handle: window.desktop ? null : i.getAsFileSystemHandle?.().catch(() => null),
    }));
    const files = picked.filter((p) => p.file && !p.folder);
    if (!files.length) return toast('폴더는 열 수 없어요. 안에 있는 파일을 놓아 주세요.');
    receiving++;
    try {
      openSources(await Promise.all(files.map(async (p) => toSource(p.file, await p.handle))));
    } finally {
      receiving--;
    }
  });
})();

// 그림을 실수로 끌어 새 창에 여는 일 막기
els.viewport.addEventListener('dragstart', (e) => {
  if (e.target instanceof HTMLImageElement) e.preventDefault();
});

/* ───────────────────────── 외부에서 파일 받기 ───────────────────────── */

refreshTools();
recentList.refresh();

// 윈도우 앱: "연결 프로그램"으로 연 파일
if (window.desktop) {
  document.documentElement.classList.add('desktop');
  window.desktop.onOpenFile((files) => {
    const ok = files.filter((f) => !f.error);
    if (ok.length) openSources(ok.map(fromDesktop));
    else failOpen(files[0]?.name ?? '', '파일을 읽지 못했어요', '파일이 옮겨지거나 지워졌거나, 열 권한이 없어요.');
  });
  window.desktop.ready();
  if (new URL(location.href).searchParams.has('crashed')) {
    history.replaceState(null, '', location.pathname);
    failOpen('', '문서를 보다가 화면이 멈췄어요', '문서가 이 컴퓨터에서 다루기에 너무 클 수 있어요. 다른 프로그램을 닫고 다시 열어 보세요.');
  }
}

// 설치형 웹앱(PWA): 파일 연결로 실행된 경우
if ('launchQueue' in window) {
  window.launchQueue.setConsumer(async (params) => {
    if (!params.files?.length) return;
    receiving++;
    try {
      openSources(await Promise.all(params.files.map(async (h) => toSource(await h.getFile(), h))));
    } finally {
      receiving--;
    }
  });
}

// 안드로이드 "공유하기"로 받은 파일 (서비스 워커가 캐시에 넣어 둠)
(async () => {
  const url = new URL(location.href);
  if (!url.searchParams.has('shared') || !('caches' in window)) return;
  history.replaceState(null, '', url.pathname);
  receiving++;
  try {
    const cache = await caches.open('shared-files');
    const got = [];
    for (const req of await cache.keys()) {
      const res = await cache.match(req);
      got.push(new File([await res.blob()], decodeURIComponent(res.headers.get('x-file-name') || 'shared')));
      await cache.delete(req);
    }
    if (!got.length) throw new Error('no shared file');
    openSources(await Promise.all(got.map((f) => toSource(f))));
  } catch (err) {
    console.error(err);
    failOpen('', '파일을 받지 못했어요', '다른 앱에서 파일을 넘겨받는 중에 문제가 생겼어요. 다시 공유해 주세요.');
  } finally {
    receiving--;
  }
})();

// 안드로이드 앱(Capacitor): "연결 프로그램 / 공유"로 넘어온 파일
if (isNative) {
  (async () => {
    const { registerPlugin, Capacitor, SystemBars } = await import('@capacitor/core');
    // 시계·배터리 글자색을 화면 색에 맞춘다
    const bars = () => SystemBars.setStyle({ style: currentTheme() === 'dark' ? 'DARK' : 'LIGHT' }).catch(() => {});
    window.addEventListener('themechange', bars);
    bars();
    const DocIntent = registerPlugin('DocIntent');
    DocIntent.addListener('opening', () => showStatus('파일을 받는 중…'));
    DocIntent.addListener('open', ({ files }) => {
      openSources(files.map(({ path, name, size }) => fromUrl({ name, size, url: Capacitor.convertFileSrc(path), keepCopy: true })));
    });
    // 넘겨받은 파일을 보는 중이면 첫 화면으로 나간 뒤에 지운다
    let wipe = false;
    const wipeNow = () => {
      if (!wipe || state.source) return;
      wipe = false;
      DocIntent.clear().catch(() => {});
    };
    window.addEventListener('recents-cleared', () => {
      wipe = true;
      wipeNow();
    });
    window.addEventListener('went-home', wipeNow);
    DocIntent.addListener('error', ({ message }) => {
      console.error('DocIntent', message);
      failOpen('', '파일을 받지 못했어요', '다른 앱에서 파일을 넘겨받는 중에 문제가 생겼어요.');
    });

    // 새 버전 확인 (파일 여는 일과 겹치지 않게 조금 뒤에)
    setTimeout(() => {
      import('./update.js')
        .then((m) => m.checkForUpdate(registerPlugin('AppUpdate')))
        .catch((e) => console.warn('update check', e));
    }, 3000);
  })();
}

// 오프라인 사용을 위한 서비스 워커 (웹 배포 시에만, 설치형 앱은 파일이 앱 안에 있어 불필요)
// 새 버전은 첫 화면에서 쉬고 있을 때만 바꿔 끼운다. 문서를 보는 중이면 첫 화면으로 돌아올 때까지 미룬다.
let updateApp = () => {};
if ('serviceWorker' in navigator && location.protocol === 'https:' && import.meta.env.PROD && !isNative && !window.desktop) {
  const sw = navigator.serviceWorker;
  const updating = !!sw.controller; // 처음 설치될 때는 새로고침할 필요가 없다
  let reg = null;
  let changed = false; // 새 버전이 이미 자리를 잡았다 (이 화면은 아직 옛 코드)
  updateApp = () => {
    const idle = !state.source && !receiving && !picking && !document.querySelector('dialog[open]');
    if (!updating || !idle) return;
    if (changed) location.reload();
    else reg?.waiting?.postMessage('use-new-version');
  };
  sw.addEventListener('controllerchange', () => {
    changed = true;
    updateApp();
  });
  const follow = (worker) => worker?.addEventListener('statechange', () => worker.state === 'installed' && updateApp());
  window.addEventListener('load', () => {
    sw.register('./sw.js', { scope: './' })
      .then((r) => {
        reg = r;
        follow(r.installing); // 등록하자마자 이미 받는 중일 수 있다
        r.addEventListener('updatefound', () => follow(r.installing));
        updateApp();
      })
      .catch((e) => console.warn('SW', e));
  });
}

// 개발/테스트용: 콘솔이나 자동화에서 파일을 직접 열 수 있게 노출
window.__openDocument = (name, bytes) => openSource(fromBytes(name, bytes));
if (import.meta.env.DEV) window.__state = state;

installCopy(toast);

import { connectKnownFonts } from './core/local-fonts.js';
import './styles.css';
import { ACCEPT, BADGE, detectFormat, extOf } from './detect.js';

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
  text: [lazy(() => import('./viewers/text.js'))],
};

const ZOOM_STEPS = [0.25, 0.33, 0.5, 0.67, 0.75, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4, 5];
const ZOOM_MIN = 0.1;
const ZOOM_MAX = 6;

const state = {
  viewer: null,
  zoom: 1,
  zoomMode: 'auto', // 'auto' | 'width' | 'manual'
  openSeq: 0,
  page: 0,
};

const isNarrow = () => window.innerWidth <= 640;

/* ───────────────────────── 파일 열기 ───────────────────────── */

async function openFile(name, bytes) {
  const seq = ++state.openSeq;
  closeDocument();
  setTitle(name, null);
  showStatus('여는 중…');

  try {
    if (!bytes.length) throw userError('빈 파일이에요', '내용이 하나도 없는 파일(0바이트)이에요. 다운로드가 덜 됐을 수 있으니 다시 받아 보세요.');
    const format = detectFormat(name, bytes);
    if (!format) {
      throw userError('열 수 없는 파일이에요', '지원하지 않는 형식이거나 파일이 손상됐어요.');
    }
    setTitle(name, format);

    els.welcome.hidden = true;
    await connectKnownFonts();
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
          bytes,
          name,
          ext: extOf(name),
          onPageChange: (i) => seq === state.openSeq && updatePage(i),
          onLayoutChange: () => seq === state.openSeq && applyZoom(),
          onZoomChange: (z) => seq === state.openSeq && zoomChangedInside(z),
          askPassword,
          setStatus: (msg) => seq === state.openSeq && showStatus(msg),
        });
        if (seq === state.openSeq && isBlank(viewer, container)) throw new Error('nothing rendered');
      } catch (err) {
        viewer?.destroy?.();
        viewer = null;
        container.remove();
        if (seq !== state.openSeq) return;
        if (err?.cancelled) throw err;
        console.warn('engine failed', err);
        if (!firstError || (err?.userFacing && !firstError.userFacing)) firstError = err;
        continue;
      }
      if (seq !== state.openSeq) {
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
    setupToolbar();
    applyZoom();
    els.viewport.scrollTo(0, 0);
    els.viewport.focus({ preventScroll: true });
    hideStatus();
  } catch (err) {
    if (seq !== state.openSeq) return;
    console.error(err);
    closeDocument();
    if (err?.cancelled) {
      hideStatus();
      showWelcome();
      return;
    }
    showError(err);
  }
}

// 엔진이 오류 없이 끝났는데 아무것도 그리지 않은 경우를 잡는다. (빈 화면 대신 안내를 띄우려고)
function isBlank(viewer, container) {
  if (viewer.pageCount > 0) return false;
  return !container.querySelector('canvas, svg, img, table, video, audio, iframe, pre, textarea, .sheet-empty') && !container.textContent.trim();
}

function userError(title, detail) {
  const e = new Error(detail);
  e.title = title;
  e.userFacing = true;
  return e;
}

function closeDocument() {
  if (state.viewer) {
    try { state.viewer.destroy?.(); } catch (e) { console.warn(e); }
  }
  state.viewer = null;
  els.host.replaceChildren();
  els.pager.hidden = true;
  els.zoomCtrl.hidden = true;
}

function showWelcome() {
  els.welcome.hidden = false;
  setTitle(null, null);
}

function showError(err) {
  const title = err?.title || '문서를 열지 못했어요';
  const detail = err?.userFacing ? err.message : '파일이 손상됐거나 아직 지원하지 않는 구성이에요.';
  const box = document.createElement('div');
  box.className = 'notice';
  box.innerHTML = '<h2></h2><p></p>';
  box.querySelector('h2').textContent = title;
  box.querySelector('p').textContent = detail;
  els.host.replaceChildren(box);
  els.welcome.hidden = true;
  hideStatus();
}

async function openFromFile(file) {
  if (!file) return;
  try {
    const bytes = new Uint8Array(await file.arrayBuffer());
    await openFile(file.name, bytes);
  } catch (err) {
    console.error(err);
    showError(err);
  }
}

function pickFile() {
  els.fileInput.value = '';
  els.fileInput.click();
}

/* ───────────────────────── 툴바 ───────────────────────── */

function setTitle(name, format) {
  els.fileName.textContent = name || '문서 뷰어';
  document.title = name ? `${name} - 문서 뷰어` : '문서 뷰어';
  const badge = format && BADGE[format];
  els.fileBadge.hidden = !badge;
  if (badge) {
    els.fileBadge.textContent = badge[0];
    els.fileBadge.className = `file-badge ${badge[1]}`;
  }
}

function setupToolbar() {
  const v = state.viewer;
  const count = v?.pageCount || 0;
  els.pager.hidden = count < 2;
  els.pageTotal.textContent = String(count);
  els.zoomCtrl.hidden = !v || v.zoomable === false;
  updatePage(0);
}

function updatePage(i) {
  state.page = i;
  if (document.activeElement !== els.pageInput) els.pageInput.value = String(i + 1);
  const count = state.viewer?.pageCount || 0;
  $('btn-prev').disabled = i <= 0;
  $('btn-next').disabled = i >= count - 1;
}

function goToPage(i) {
  const v = state.viewer;
  if (!v?.pageCount) return;
  const target = Math.max(0, Math.min(v.pageCount - 1, i));
  v.goToPage(target);
  updatePage(target);
}

function showStatus(msg) {
  els.status.classList.remove('error');
  els.statusText.textContent = msg;
  els.status.hidden = false;
}
function hideStatus() {
  els.status.hidden = true;
}

/* ───────────────────────── 확대 / 축소 ───────────────────────── */

function availableSize() {
  const pad = isNarrow() ? 12 : 32;
  return {
    w: Math.max(100, els.viewport.clientWidth - pad),
    h: Math.max(100, els.viewport.clientHeight - pad),
  };
}

function computeAutoZoom(mode) {
  const v = state.viewer;
  const size = v?.contentSize?.();
  if (!size || !size.width) return 1;
  const { w, h } = availableSize();
  const fitW = w / size.width;
  if (mode === 'width') return fitW;
  switch (v.fit) {
    case 'none':
      return 1;
    case 'page':
      return Math.min(fitW, size.height ? h / size.height : fitW, 1);
    case 'shrink':
      return Math.min(fitW, 1);
    default:
      return Math.min(fitW, v.maxAutoZoom ?? 1.25);
  }
}

function applyZoom(newZoom, anchor) {
  const v = state.viewer;
  if (!v || v.zoomable === false) return;
  let z = newZoom;
  if (z == null) {
    if (state.zoomMode === 'manual') z = state.zoom || 1;
    else z = computeAutoZoom(state.zoomMode);
  }
  z = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, z));
  const old = state.zoom;
  els.zoomLabel.textContent = `${Math.round(z * 100)}%`;
  if (old && Math.abs(old - z) < 0.001) return;

  // 확대 기준점(화면 중앙 또는 손가락 위치)이 같은 자리에 머물도록 스크롤을 보정한다.
  const vp = els.viewport;
  const ax = anchor?.x ?? vp.clientWidth / 2;
  const ay = anchor?.y ?? vp.clientHeight / 2;
  const cx = vp.scrollLeft + ax;
  const cy = vp.scrollTop + ay;

  state.zoom = z;
  v.setZoom(z);

  if (old) {
    const r = z / old;
    vp.scrollLeft = cx * r - ax;
    vp.scrollTop = cy * r - ay;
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
  let next;
  if (dir > 0) next = ZOOM_STEPS.find((s) => s > cur + 0.005) ?? ZOOM_MAX;
  else next = [...ZOOM_STEPS].reverse().find((s) => s < cur - 0.005) ?? ZOOM_MIN;
  state.zoomMode = 'manual';
  applyZoom(next);
}

function setZoomMode(mode) {
  state.zoomMode = mode;
  applyZoom();
}

/* ───────────────────────── 암호 입력 ───────────────────────── */

// 취소를 submit 버튼으로 두면 Enter 가 "취소"로 처리되므로 따로 닫는다.
$('password-cancel').onclick = () => els.pwDialog.close('');

function askPassword(retry) {
  return new Promise((resolve) => {
    els.pwMsg.textContent = retry ? '암호가 맞지 않아요. 다시 입력하세요.' : '문서를 열려면 암호를 입력하세요.';
    els.pwInput.value = '';
    hideStatus();
    els.pwDialog.returnValue = ''; // 지난번 값이 남아 있으면 Esc 를 눌러도 확인으로 처리된다
    els.pwDialog.showModal();
    els.pwInput.focus();
    els.pwDialog.addEventListener(
      'close',
      () => {
        const ok = els.pwDialog.returnValue === 'ok';
        resolve(ok ? els.pwInput.value : null);
        if (ok) showStatus('여는 중…');
      },
      { once: true },
    );
  });
}

/* ───────────────────────── 이벤트 ───────────────────────── */

// 휴대폰의 파일 선택 화면은 .hwp 같은 확장자를 몰라서 필터를 걸면 한글 파일이 회색으로 막힌다.
// 그래서 PC 에서만 형식 필터를 건다.
const isMobileDevice =
  /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (navigator.maxTouchPoints > 1 && /Mac/i.test(navigator.platform));
els.fileInput.accept = isMobileDevice ? '' : ACCEPT;
els.fileInput.addEventListener('change', () => openFromFile(els.fileInput.files?.[0]));
$('btn-open').addEventListener('click', pickFile);
$('btn-open-big').addEventListener('click', pickFile);
$('btn-prev').addEventListener('click', () => goToPage(state.page - 1));
$('btn-next').addEventListener('click', () => goToPage(state.page + 1));
$('btn-zoom-in').addEventListener('click', () => stepZoom(1));
$('btn-zoom-out').addEventListener('click', () => stepZoom(-1));
els.zoomLabel.addEventListener('click', () => setZoomMode('auto'));
$('btn-fit-width').addEventListener('click', () => setZoomMode('width'));
$('btn-fullscreen').addEventListener('click', toggleFullscreen);

els.pageInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    const n = parseInt(els.pageInput.value, 10);
    if (Number.isFinite(n)) goToPage(n - 1);
    els.viewport.focus({ preventScroll: true });
  } else if (e.key === 'Escape') {
    els.pageInput.value = String(state.page + 1);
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
  const mod = e.ctrlKey || e.metaKey;
  const inInput = e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
  if (mod && (e.key === 'o' || e.key === 'O')) {
    e.preventDefault();
    pickFile();
  } else if (mod && (e.key === '=' || e.key === '+')) {
    e.preventDefault();
    stepZoom(1);
  } else if (mod && e.key === '-') {
    e.preventDefault();
    stepZoom(-1);
  } else if (mod && e.key === '0') {
    e.preventDefault();
    setZoomMode('auto');
  } else if (e.key === 'F11') {
    e.preventDefault();
    toggleFullscreen();
  } else if (!inInput && !mod && state.viewer?.pageCount > 1) {
    const vp = els.viewport;
    const noHScroll = vp.scrollWidth <= vp.clientWidth + 1;
    if (e.key === 'ArrowRight' && noHScroll) { e.preventDefault(); goToPage(state.page + 1); }
    else if (e.key === 'ArrowLeft' && noHScroll) { e.preventDefault(); goToPage(state.page - 1); }
  }
});

// Ctrl + 휠 확대/축소
els.viewport.addEventListener(
  'wheel',
  (e) => {
    if (!(e.ctrlKey || e.metaKey) || !state.viewer || state.viewer.zoomable === false) return;
    e.preventDefault();
    const rect = els.viewport.getBoundingClientRect();
    const factor = Math.exp(-e.deltaY * 0.0025);
    state.zoomMode = 'manual';
    applyZoom((state.zoom || 1) * factor, { x: e.clientX - rect.left, y: e.clientY - rect.top });
  },
  { passive: false },
);

// 두 손가락 확대/축소 (모바일)
(() => {
  let pinch = null;
  const dist = (t) => Math.hypot(t[0].clientX - t[1].clientX, t[0].clientY - t[1].clientY);
  const mid = (t) => ({ x: (t[0].clientX + t[1].clientX) / 2, y: (t[0].clientY + t[1].clientY) / 2 });
  els.viewport.addEventListener(
    'touchstart',
    (e) => {
      if (e.touches.length !== 2 || !state.viewer || state.viewer.zoomable === false) return;
      const rect = els.viewport.getBoundingClientRect();
      const m = mid(e.touches);
      pinch = { d0: dist(e.touches), z0: state.zoom || 1, ratio: 1, x: m.x - rect.left, y: m.y - rect.top };
      els.host.style.transformOrigin = `${els.viewport.scrollLeft + pinch.x}px ${els.viewport.scrollTop + pinch.y}px`;
    },
    { passive: true },
  );
  els.viewport.addEventListener(
    'touchmove',
    (e) => {
      if (!pinch || e.touches.length !== 2) return;
      e.preventDefault();
      const z = Math.max(ZOOM_MIN, Math.min(ZOOM_MAX, pinch.z0 * (dist(e.touches) / pinch.d0)));
      pinch.ratio = z / pinch.z0;
      els.host.style.transform = `scale(${pinch.ratio})`;
    },
    { passive: false },
  );
  const end = () => {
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
  els.viewport.addEventListener('touchend', end);
  els.viewport.addEventListener('touchcancel', end);
})();

// 창 크기가 바뀌면 자동 맞춤 다시 계산
new ResizeObserver(() => {
  if (state.viewer && state.zoomMode !== 'manual') applyZoom();
}).observe(els.viewport);

// 드래그 앤 드롭
(() => {
  let depth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragenter', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    if (depth++ === 0) {
      els.dropOverlay.hidden = false;
      els.dropCard.classList.add('dragging');
    }
  });
  window.addEventListener('dragover', (e) => {
    if (hasFiles(e)) e.preventDefault();
  });
  const reset = () => {
    depth = 0;
    els.dropOverlay.hidden = true;
    els.dropCard.classList.remove('dragging');
  };
  window.addEventListener('dragleave', (e) => {
    if (!hasFiles(e)) return;
    if (--depth <= 0) reset();
  });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    reset();
    openFromFile(e.dataTransfer.files?.[0]);
  });
})();

/* ───────────────────────── 외부에서 파일 받기 ───────────────────────── */

// Windows 앱(Electron): "연결 프로그램"으로 연 파일
if (window.desktop?.onOpenFile) {
  window.desktop.onOpenFile(({ name, data }) => openFile(name, new Uint8Array(data)));
  window.desktop.ready?.();
}

// 설치형 웹앱(PWA): 파일 연결로 실행된 경우
if ('launchQueue' in window) {
  window.launchQueue.setConsumer(async (params) => {
    const handle = params.files?.[0];
    if (handle) openFromFile(await handle.getFile());
  });
}

// 안드로이드 "공유하기"로 받은 파일 (서비스 워커가 캐시에 넣어 둠)
(async () => {
  const url = new URL(location.href);
  if (!url.searchParams.has('shared') || !('caches' in window)) return;
  history.replaceState(null, '', url.pathname);
  try {
    const cache = await caches.open('shared-files');
    const res = await cache.match('shared-file');
    if (!res) return;
    const name = decodeURIComponent(res.headers.get('x-file-name') || 'shared');
    const bytes = new Uint8Array(await res.arrayBuffer());
    await cache.delete('shared-file');
    openFile(name, bytes);
  } catch (err) {
    console.error(err);
  }
})();

// 안드로이드 앱(Capacitor): "연결 프로그램 / 공유"로 넘어온 파일
const isNativeApp = !!window.Capacitor?.isNativePlatform?.();
if (isNativeApp) {
  (async () => {
    const { registerPlugin, Capacitor } = await import('@capacitor/core');
    const DocIntent = registerPlugin('DocIntent');
    DocIntent.addListener('open', async ({ path, name }) => {
      try {
        showStatus('여는 중…');
        const res = await fetch(Capacitor.convertFileSrc(path));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        await openFile(name, new Uint8Array(await res.arrayBuffer()));
      } catch (err) {
        console.error(err);
        showError(err);
      }
    });
    DocIntent.addListener('error', ({ message }) => {
      console.error('DocIntent', message);
      showError(userError('파일을 받지 못했어요', '다른 앱에서 파일을 넘겨받는 중에 문제가 생겼어요.'));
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
if ('serviceWorker' in navigator && location.protocol === 'https:' && import.meta.env.PROD && !isNativeApp && !window.desktop) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js', { scope: './' }).catch((e) => console.warn('SW', e));
  });
}

// 개발/테스트용: 콘솔이나 자동화에서 파일을 직접 열 수 있게 노출
window.__openDocument = openFile;
if (import.meta.env.DEV) window.__state = state;

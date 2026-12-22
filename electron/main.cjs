// Windows 데스크톱 앱 (Electron)
// - Vite 로 빌드한 dist/ 를 앱 안에서만 통하는 https 주소로 불러온다 (fetch/WASM/Worker 가 일반 웹처럼 동작).
//   실제 인터넷 연결은 하지 않는다. 이 주소 말고 다른 https 요청은 모두 막는다.
// - "연결 프로그램"/더블클릭으로 넘어온 파일을 화면(renderer)으로 전달한다.
//   문서를 보고 있는 창은 그대로 두고 새 창에서 연다.
const { app, BrowserWindow, Menu, ipcMain, protocol, screen, session, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

// 자동 점검용: DOCVIEWER_SMOKE_OUT=결과.png 로 실행하면 화면을 저장하고 종료한다.
const smokeOut = process.env.DOCVIEWER_SMOKE_OUT;
// 점검할 때 쓰는 사용자의 최근 파일 목록과 섞이지 않게 한다
if (process.env.DOCVIEWER_USER_DATA) app.setPath('userData', process.env.DOCVIEWER_USER_DATA);
else if (smokeOut) app.setPath('userData', path.join(app.getPath('temp'), 'doc-viewer-smoke'));

const files = require('./files.cjs');

const DIST = path.join(__dirname, '..', 'dist');
const ICON = path.join(__dirname, '..', 'build', 'icon.png');
const BAR_HEIGHT = 51; // 화면 쪽 도구 모음 높이(52)에서 아래 선 1픽셀을 뺀 값

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.wasm': 'application/wasm',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.bcmap': 'application/octet-stream',
  '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf',
  '.woff2': 'font/woff2',
  '.icc': 'application/octet-stream',
};

// 문서 엔진들이 http(s) 주소만 받아서 전용 주소(app://) 대신 쓴다. .invalid 는 실제로 존재할 수 없는 도메인이다.
const ORIGIN = 'https://doc-viewer.invalid';

/* ───── 창 ───── */

const windows = new Map(); // webContents.id → { win, ready, busy, pending }
let look = null; // { bounds, maximized, bar, ink }

const contextOf = (event) => windows.get(event.sender.id);

// 저장해 둔 자리가 지금 연결된 모니터 안일 때만 쓴다
function startBounds() {
  const b = look.bounds;
  const size = { width: b?.width ?? 1200, height: b?.height ?? 900 };
  const area = screen.getPrimaryDisplay().workAreaSize;
  size.width = Math.min(size.width, area.width);
  size.height = Math.min(size.height, area.height);
  if (!b) return size;
  const step = windows.size ? 28 * windows.size : 0; // 새 창이 앞 창을 완전히 가리지 않게 조금 비켜 둔다
  const spot = { x: b.x + step, y: b.y + step, ...size };
  const visible = screen.getAllDisplays().some(({ workArea: w }) => spot.x + 80 < w.x + w.width && spot.x + spot.width - 80 > w.x && spot.y >= w.y - 10 && spot.y + 60 < w.y + w.height);
  return visible ? spot : size;
}

function openLink(url) {
  if (/^(https?|mailto|tel):/i.test(url) && !url.startsWith(ORIGIN)) shell.openExternal(url).catch(() => {});
}

// 글을 고른 채 오른쪽 단추를 누르면 복사 메뉴
function contextMenu(win, p) {
  const items = [];
  if (p.isEditable) {
    items.push({ label: '잘라내기', role: 'cut', enabled: p.editFlags.canCut }, { label: '복사', role: 'copy', enabled: p.editFlags.canCopy }, { label: '붙여넣기', role: 'paste', enabled: p.editFlags.canPaste });
  } else if (p.selectionText.trim()) items.push({ label: '복사', role: 'copy' });
  if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
}

function createWindow(paths = []) {
  const win = new BrowserWindow({
    ...startBounds(),
    minWidth: 400,
    minHeight: 400,
    title: '문서 뷰어',
    icon: ICON,
    backgroundColor: look.bar,
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: look.bar, symbolColor: look.ink, height: BAR_HEIGHT },
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      backgroundThrottling: false, // 가려지거나 내려진 창을 쉬게 하면 여는 중인 문서가 그대로 멈춘다
    },
  });
  const ctx = { win, ready: false, busy: paths.length > 0, pending: [...paths], crashes: [] };
  const { id } = win.webContents;
  windows.set(id, ctx);
  if (look.maximized && windows.size === 1) win.maximize();

  win.once('ready-to-show', () => win.show());
  win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {}); // 터치패드 확대는 앱이 직접 처리

  // 문서 안의 링크는 기본 브라우저로 연다
  win.webContents.setWindowOpenHandler(({ url }) => {
    openLink(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith(`${ORIGIN}/`)) return;
    e.preventDefault();
    openLink(url);
  });
  win.webContents.on('context-menu', (_e, p) => contextMenu(win, p));
  // 화면을 새로 읽을 때만 기다린다 (문서를 열 때 생기는 주소 변화나 안쪽 틀은 상관없다)
  win.webContents.on('did-start-navigation', (e) => {
    if (e.isMainFrame && !e.isSameDocument) ctx.ready = false;
  });

  // 아주 큰 문서로 메모리가 바닥나면 화면만 죽는다. 하얀 창으로 남지 않게 첫 화면을 다시 띄운다
  win.webContents.on('render-process-gone', (_e, { reason }) => {
    if (reason === 'clean-exit' || win.isDestroyed()) return;
    console.error('render-process-gone', reason);
    const now = Date.now();
    ctx.crashes = ctx.crashes.filter((t) => now - t < 60_000).concat(now);
    ctx.ready = false;
    ctx.busy = false;
    ctx.pending = [];
    if (ctx.crashes.length > 3) return win.destroy(); // 켜자마자 계속 죽으면 되풀이하지 않는다
    win.loadURL(`${ORIGIN}/index.html?crashed=1`).catch(() => {});
  });

  win.on('close', () => {
    look.bounds = win.getNormalBounds();
    look.maximized = win.isMaximized();
    files.writeJson('window.json', look);
  });
  win.on('closed', () => windows.delete(id));

  win.loadURL(`${ORIGIN}/index.html`).catch(() => {});
  if (smokeOut) smoke(win);
  return ctx;
}

async function flush(ctx) {
  if (!ctx.ready || !ctx.pending.length) return;
  const list = (await Promise.all(ctx.pending.splice(0).map(files.describe))).filter(Boolean);
  if (list.length && !ctx.win.isDestroyed()) ctx.win.webContents.send('open-files', list);
}

const raise = (win) => {
  if (win.isMinimized()) win.restore();
  win.show();
  win.focus();
};

// 빈 창이 있으면 거기서, 없으면 새 창에서 연다
function openPaths(paths) {
  const idle = [...windows.values()].find((c) => !c.busy && !c.win.isDestroyed());
  if (!idle) return createWindow(paths);
  raise(idle.win);
  if (paths.length) {
    idle.busy = true;
    idle.pending.push(...paths);
    flush(idle);
  }
  return idle;
}

function filesFromArgv(argv, cwd = process.cwd()) {
  // 개발 실행: [electron, ., 파일...] / 설치본: [앱.exe, 파일...]
  const list = [];
  for (const a of argv.slice(app.isPackaged ? 1 : 2)) {
    if (!a || a.startsWith('--')) continue;
    const full = path.resolve(cwd, a);
    try {
      if (fs.statSync(full).isFile()) list.push(full);
    } catch {
      // 파일처럼 생긴 이름인데 없으면 화면에 이유를 알려 준다
      if (path.extname(a) && !a.startsWith('-')) list.push(full);
    }
  }
  return list;
}

function smoke(win) {
  const logs = [];
  win.webContents.on('console-message', (e) => logs.push(`[${e.level}] ${e.message}`));
  win.webContents.once('did-finish-load', () => {
    setTimeout(async () => {
      if (process.env.DOCVIEWER_SMOKE_JS) {
        const out = await win.webContents.executeJavaScript(process.env.DOCVIEWER_SMOKE_JS).catch((err) => String(err));
        logs.push(`js: ${JSON.stringify(out)}`);
      }
      if (process.env.DOCVIEWER_SMOKE_PDF) fs.writeFileSync(`${smokeOut}.pdf`, await win.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true }));
      // 그래픽 장치가 바쁘면 화면 저장이 실패할 때가 있다. 그래도 기록은 남기고 끝낸다
      for (let i = 0; i < 3; i++) {
        const img = await win.webContents.capturePage().catch((err) => void logs.push(`capture: ${err}`));
        if (img) {
          fs.writeFileSync(smokeOut, img.toPNG());
          break;
        }
        await new Promise((r) => setTimeout(r, 1500));
      }
      fs.writeFileSync(`${smokeOut}.log`, [`title: ${win.getTitle()}`, `windows: ${windows.size}`, ...logs].join('\n'));
      app.quit();
    }, Number(process.env.DOCVIEWER_SMOKE_WAIT || 5000));
  });
}

/* ───── 앱 안 주소 ───── */

async function serveApp(request) {
  const { origin, pathname } = new URL(request.url);
  if (origin !== ORIGIN) return new Response('Forbidden', { status: 403 });
  if (pathname.startsWith(files.FILE_PREFIX)) return files.serve(request, pathname);
  let rel = decodeURIComponent(pathname);
  if (rel === '/' || rel === '') rel = '/index.html';
  const file = path.normalize(path.join(DIST, rel));
  if (!file.startsWith(DIST + path.sep)) return new Response('Forbidden', { status: 403 });
  try {
    const data = await fs.promises.readFile(file);
    const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
    return new Response(data, { headers: { 'content-type': type } });
  } catch {
    return new Response('Not found', { status: 404 });
  }
}

/* ───── 시작 ───── */

app.setAppUserModelId('app.docviewer.viewer');

const gotLock = smokeOut || app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  // 탐색기에서 여러 개를 골라 열면 파일마다 따로 불린다. 잠깐 모아서 한 창에서 넘겨 보게 한다
  let waiting = [];
  let timer = null;
  app.on('second-instance', (_e, argv, cwd) => {
    const paths = filesFromArgv(argv, cwd);
    if (!paths.length && !timer) return void openPaths([]);
    waiting.push(...paths);
    clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      openPaths(waiting.splice(0));
    }, 250);
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);
    look = { bar: '#ffffff', ink: '#17191f', bounds: null, maximized: false, ...files.readJson('window.json', {}) };

    protocol.handle('http', () => new Response('Forbidden', { status: 403 }));
    protocol.handle('https', serveApp);

    // 문서를 보는 데 필요한 것만 허락한다 (카메라·위치 등은 모두 거절)
    const ALLOWED = new Set(['fullscreen', 'clipboard-sanitized-write', 'local-fonts']);
    session.defaultSession.setPermissionRequestHandler((_wc, permission, done) => done(ALLOWED.has(permission)));
    session.defaultSession.setPermissionCheckHandler((_wc, permission) => ALLOWED.has(permission));

    ipcMain.on('renderer-ready', (e) => {
      const ctx = contextOf(e);
      if (!ctx) return;
      ctx.ready = true;
      flush(ctx);
    });
    ipcMain.on('busy', (e, busy) => {
      const ctx = contextOf(e);
      if (ctx) ctx.busy = busy || ctx.pending.length > 0;
    });
    ipcMain.on('theme', (e, colors) => {
      const hex = /^#[0-9a-f]{6}$/i;
      if (!hex.test(colors?.bar) || !hex.test(colors?.ink)) return;
      Object.assign(look, { bar: colors.bar, ink: colors.ink });
      const win = contextOf(e)?.win;
      win?.setTitleBarOverlay?.({ color: colors.bar, symbolColor: colors.ink, height: BAR_HEIGHT });
      win?.setBackgroundColor(colors.bar);
    });
    ipcMain.on('new-window', () => createWindow());
    const answer = (name, work) => ipcMain.handle(name, (_e, ...args) => work(...args));
    answer('describe', files.describe);
    answer('siblings', files.siblings);
    answer('sibling', files.sibling);
    answer('remember', files.remember);
    answer('recents', files.recents);
    answer('open-recent', files.openRecent);
    answer('forget', files.forget);
    answer('forget-all', files.forgetAll);

    createWindow(filesFromArgv(process.argv));
  });

  app.on('window-all-closed', () => app.quit());
}

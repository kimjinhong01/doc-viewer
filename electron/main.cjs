// Windows 데스크톱 앱 (Electron)
// - Vite 로 빌드한 dist/ 를 앱 안에서만 통하는 https 주소로 불러온다 (fetch/WASM/Worker 가 일반 웹처럼 동작).
//   실제 인터넷 연결은 하지 않는다. 이 주소 말고 다른 https 요청은 모두 막는다.
// - "연결 프로그램"/더블클릭으로 넘어온 파일을 화면(renderer)으로 전달한다.
const { app, BrowserWindow, Menu, ipcMain, protocol, shell } = require('electron');
const path = require('node:path');
const fs = require('node:fs');

const DIST = path.join(__dirname, '..', 'dist');
const ICON = path.join(__dirname, '..', 'build', 'icon.png');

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

let win = null;
let rendererReady = false;
const pending = [];

function filesFromArgv(argv) {
  // 개발 실행: [electron, ., 파일...] / 설치본: [앱.exe, 파일...]
  const args = argv.slice(app.isPackaged ? 1 : 2);
  return args.filter((a) => {
    if (!a || a.startsWith('-')) return false;
    try {
      return fs.statSync(a).isFile();
    } catch {
      return false;
    }
  });
}

async function sendFile(filePath) {
  if (!win || !rendererReady) {
    pending.push(filePath);
    return;
  }
  try {
    const data = await fs.promises.readFile(filePath);
    win.webContents.send('open-file', { name: path.basename(filePath), data });
  } catch (err) {
    console.error('파일을 읽지 못함', filePath, err);
  }
}

function createWindow() {
  win = new BrowserWindow({
    width: 1200,
    height: 900,
    minWidth: 360,
    minHeight: 400,
    title: '문서 뷰어',
    icon: ICON,
    backgroundColor: '#14171d',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
    },
  });

  win.once('ready-to-show', () => win.show());
  win.webContents.setVisualZoomLevelLimits(1, 1).catch(() => {}); // 터치패드 확대는 앱이 직접 처리

  // 문서 안의 링크는 기본 브라우저로 연다
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^(https?:|mailto:)/i.test(url) && !url.startsWith(ORIGIN)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (url.startsWith(`${ORIGIN}/`)) return;
    e.preventDefault();
    if (/^(https?:|mailto:)/i.test(url)) shell.openExternal(url);
  });

  win.on('closed', () => {
    win = null;
    rendererReady = false;
  });

  win.loadURL(`${ORIGIN}/index.html`).catch(() => {});

  // 자동 점검용: DOCVIEWER_SMOKE_OUT=결과.png 로 실행하면 화면을 저장하고 종료한다.
  const smokeOut = process.env.DOCVIEWER_SMOKE_OUT;
  if (smokeOut) {
    const logs = [];
    win.webContents.on('console-message', (e) => logs.push(`[${e.level}] ${e.message}`));
    win.webContents.once('did-finish-load', () => {
      setTimeout(async () => {
        const img = await win.webContents.capturePage();
        fs.writeFileSync(smokeOut, img.toPNG());
        const title = win.getTitle();
        fs.writeFileSync(smokeOut + '.log', [`title: ${title}`, ...logs].join('\n'));
        app.quit();
      }, Number(process.env.DOCVIEWER_SMOKE_WAIT || 5000));
    });
  }
}

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  // 이미 열려 있을 때 다른 파일을 더블클릭하면 같은 창에서 연다
  app.on('second-instance', (_e, argv) => {
    if (win) {
      if (win.isMinimized()) win.restore();
      win.focus();
    }
    for (const f of filesFromArgv(argv)) sendFile(f);
  });

  app.whenReady().then(() => {
    Menu.setApplicationMenu(null);

    protocol.handle('http', () => new Response('Forbidden', { status: 403 }));
    protocol.handle('https', async (request) => {
      const { origin, pathname } = new URL(request.url);
      if (origin !== ORIGIN) return new Response('Forbidden', { status: 403 });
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
    });

    ipcMain.on('renderer-ready', () => {
      rendererReady = true;
      for (const f of pending.splice(0)) sendFile(f);
    });

    for (const f of filesFromArgv(process.argv)) pending.push(f);
    createWindow();
  });

  app.on('window-all-closed', () => app.quit());
}

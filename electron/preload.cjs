// 화면(renderer)에 꼭 필요한 기능만 노출한다.
const { contextBridge, ipcRenderer, webUtils } = require('electron');

const ask = (name) => (...args) => ipcRenderer.invoke(name, ...args);

contextBridge.exposeInMainWorld('desktop', {
  onOpenFile(callback) {
    ipcRenderer.on('open-files', (_event, files) => callback(files));
  },
  ready: () => ipcRenderer.send('renderer-ready'),
  // 골랐거나 끌어 놓은 File 의 실제 위치. 화면에는 경로 대신 표(id)만 넘긴다.
  async fromFile(file) {
    const path = webUtils.getPathForFile(file);
    return path ? ipcRenderer.invoke('describe', path) : null;
  },
  recents: ask('recents'),
  remember: ask('remember'),
  openRecent: ask('open-recent'),
  forget: ask('forget'),
  forgetAll: ask('forget-all'),
  siblings: ask('siblings'),
  sibling: ask('sibling'),
  newWindow: () => ipcRenderer.send('new-window'),
  setBusy: (busy) => ipcRenderer.send('busy', !!busy),
  setTheme: (colors) => ipcRenderer.send('theme', colors),
});

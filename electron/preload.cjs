// 화면(renderer)에 꼭 필요한 기능만 노출한다.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('desktop', {
  onOpenFile(callback) {
    ipcRenderer.on('open-file', (_event, file) => callback(file));
  },
  ready() {
    ipcRenderer.send('renderer-ready');
  },
});

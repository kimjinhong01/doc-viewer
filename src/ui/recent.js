// 최근 파일. 파일 자체는 되도록 저장하지 않는다.
// - 윈도우 앱: 경로만 기억한다 (electron/main.cjs)
// - 크롬·엣지: 파일을 다시 열 수 있는 손잡이(handle)만 기억한다
// - 휴대폰 등: 다시 읽을 방법이 없어 작은 파일만 이 기기 안에 사본을 둔다
import { formatOf } from '../detect.js';
import { fromFile, fromUrl, keyOf } from '../core/source.js';
import { fileIcon, formatSize, formatWhen } from './format.js';
import { settings, places } from './settings.js';

const MAX = 20;
const MAX_COPY = 40 * 1024 * 1024;
const MAX_TOTAL = 300 * 1024 * 1024;
const desktop = window.desktop?.recents ? window.desktop : null;

let dbPromise = null;
function db() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('doc-viewer', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('recent', { keyPath: 'key' });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  }).catch((err) => {
    dbPromise = null;
    throw err;
  });
  return dbPromise;
}
async function store(mode, work) {
  const tx = (await db()).transaction('recent', mode);
  const req = work(tx.objectStore('recent'));
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(req?.result);
    tx.onabort = tx.onerror = () => reject(tx.error);
  });
}

export const recents = {
  async list() {
    try {
      if (desktop) return await desktop.recents();
      return (await store('readonly', (s) => s.getAll())).sort((a, b) => b.time - a.time);
    } catch {
      return [];
    }
  },
  async add(source) {
    if (!settings.get('remember', true)) return;
    try {
      if (desktop) {
        if (source.id) await desktop.remember(source.id);
        return;
      }
      const entry = { key: keyOf(source), name: source.name, size: source.size, time: Date.now() };
      if (source.handle) entry.handle = source.handle;
      else if (source.keepCopy && source.size <= MAX_COPY) entry.copy = new Blob([source.blob ?? (await source.read())]);
      else return;
      await store('readwrite', (s) => s.put(entry));
      let total = 0;
      for (const [i, r] of (await this.list()).entries()) {
        total += r.copy?.size ?? 0;
        if (i >= MAX || total > MAX_TOTAL) await store('readwrite', (s) => s.delete(r.key));
      }
    } catch (err) {
      console.warn('recent', err);
    }
  },
  async forget(entry) {
    if (desktop) return desktop.forget(entry.key);
    return store('readwrite', (s) => s.delete(entry.key)).catch(() => {});
  },
  async clear() {
    places.clear();
    window.dispatchEvent(new Event('recents-cleared'));
    if (desktop) return desktop.forgetAll();
    return store('readwrite', (s) => s.clear()).catch(() => {});
  },
  // 목록에서 고른 것을 여는 파일로 바꾼다. 없어졌으면 null
  async open(entry) {
    if (desktop) {
      const file = await desktop.openRecent(entry.key);
      if (file?.missing && !file.gone) throw Object.assign(new Error('not connected'), { unplugged: true });
      return file && !file.missing ? fromDesktop(file) : null;
    }
    if (entry.handle) {
      const opt = { mode: 'read' };
      if ((await entry.handle.queryPermission?.(opt)) !== 'granted' && (await entry.handle.requestPermission?.(opt)) !== 'granted') {
        throw Object.assign(new Error('no permission'), { cancelled: true });
      }
      try {
        return fromFile(await entry.handle.getFile(), entry.handle);
      } catch {
        return null;
      }
    }
    return Object.assign(fromFile(new File([entry.copy], entry.name)), { keepCopy: true });
  },
};

async function nextTo(id, name) {
  const file = await window.desktop.sibling(id, name);
  if (!file || file.error) throw new Error('missing');
  return fromDesktop(file);
}

// 윈도우 앱이 넘겨준 파일. 내용은 앱 안 주소로 필요할 때 읽는다.
export function fromDesktop(file) {
  return fromUrl({
    ...file,
    siblings: async () => (await window.desktop.siblings(file.id)).map((s) => ({ name: s, current: s === file.name, resolve: () => nextTo(file.id, s) })),
  });
}

export function createRecentList({ open }) {
  const box = document.getElementById('recent');
  const list = document.getElementById('recent-list');
  const note = document.getElementById('recent-note');
  const more = document.getElementById('recent-more');
  const FIRST = 8; // 처음에는 이만큼만 보여 준다
  let all = false;

  async function refresh() {
    const entries = settings.get('remember', true) ? (await recents.list()).slice(0, MAX) : [];
    box.hidden = !entries.length;
    list.replaceChildren(
      ...entries.map((entry) => {
        const button = document.createElement('button');
        button.className = 'recent-item';
        const label = document.createElement('span');
        label.className = 'name';
        label.textContent = entry.name;
        const meta = document.createElement('span');
        meta.className = 'meta';
        const where = document.createElement('span');
        where.className = 'where';
        where.textContent = entry.folder || formatSize(entry.size);
        const when = document.createElement('span');
        when.className = 'when';
        when.textContent = formatWhen(entry.time);
        meta.append(where, when);
        button.append(fileIcon(entry.name, formatOf(entry.name)), label, meta);
        button.title = entry.folder ? `${entry.folder}\\${entry.name}` : entry.name;
        button.addEventListener('click', () => open(entry));
        const forget = document.createElement('button');
        forget.className = 'tb-btn icon forget';
        forget.title = '목록에서 지우기';
        forget.setAttribute('aria-label', `${entry.name} 목록에서 지우기`);
        forget.innerHTML = '<svg aria-hidden="true"><use href="#i-close" /></svg>';
        forget.addEventListener('click', async () => {
          await recents.forget(entry);
          refresh();
        });
        const li = document.createElement('li');
        li.append(button, forget);
        return li;
      }),
    );
    [...list.children].forEach((li, i) => (li.hidden = !all && i >= FIRST));
    more.hidden = all || entries.length <= FIRST;
    more.textContent = `${entries.length - FIRST}개 더 보기`;
    note.hidden = !entries.some((e) => e.copy);
    note.textContent = '다시 열 수 있게 이 기기 안에만 사본을 보관해요. 목록에서 지우면 사본도 지워져요.';
  }

  more.addEventListener('click', () => {
    all = true;
    more.hidden = true;
    for (const li of list.children) li.hidden = false;
    list.children[FIRST]?.querySelector('button').focus();
  });
  document.getElementById('recent-clear').addEventListener('click', async () => {
    await recents.clear();
    refresh();
  });
  return { refresh };
}

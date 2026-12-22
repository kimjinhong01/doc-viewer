// 압축 파일(ZIP, 7Z, RAR, TAR, GZ…): 안에 든 파일 목록을 보여 주고, 누르면 풀어서 바로 연다.
import { readZip } from '../core/zip.js';
import { fileIcon, formatSize } from '../ui/format.js';

const fail = (msg) => Object.assign(new Error(msg), { userFacing: true });
const IMAGE = /\.(jpe?g|png|gif|webp|bmp|avif)$/i;
const JUNK = /(^|\/)(__MACOSX\/|\.DS_Store$|Thumbs\.db$|desktop\.ini$)/i;

// 일반 ZIP 말고는 모두 7-Zip 엔진이 맡는다
function seven(job, bytes, more = {}) {
  const worker = new Worker(new URL('../core/seven-zip.worker.js', import.meta.url), { type: 'module' });
  return new Promise((resolve, reject) => {
    worker.onmessage = ({ data }) => (data.ok ? resolve(data.ok) : reject(Object.assign(new Error(data.error), { reason: data.reason, pieceMissing: data.reason === 'missing' })));
    worker.onerror = (e) => reject(new Error(e.message || 'worker failed'));
    worker.postMessage({ job, bytes, ...more });
  }).finally(() => worker.terminate());
}

// 목록과, 목록의 파일을 꺼내는 함수. 암호로 잠긴 것은 askPassword 로 물어본다.
async function readArchive(bytes, name, ask, source) {
  let asking = null; // 여러 쪽을 한꺼번에 풀 때 암호 창이 겹치지 않게 하나만 띄운다
  const askPassword = (retry) => (asking ??= ask(retry).finally(() => (asking = null)));
  let password = source.unlock; // 안의 파일을 보고 돌아왔을 때 암호를 또 묻지 않게
  const unlocked = async (run) => {
    for (let retry = password !== undefined; ; retry = true) {
      const used = password;
      try {
        const result = await run();
        source.unlock = password;
        return result;
      } catch (err) {
        if (err?.reason !== 'password') throw err;
        if (password !== used) continue; // 그사이 다른 파일에서 새로 입력했다
        password = await askPassword(retry);
        if (password == null) {
          password = undefined;
          throw Object.assign(new Error('cancelled'), { cancelled: true });
        }
      }
    }
  };

  const isZip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (isZip) {
    const entries = readZip(bytes);
    return entries.map((e) => ({
      ...e,
      async extract() {
        if (e.plain) return e.read();
        if (e.encrypted && password === undefined) {
          password = await askPassword(false);
          if (password == null) {
            password = undefined;
            throw Object.assign(new Error('cancelled'), { cancelled: true });
          }
        }
        return unlocked(() => seven('extract', e.single(), { password, ext: 'zip' }));
      },
    }));
  }

  const ext = /\.([a-z0-9]{1,5})$/i.exec(name)?.[1].toLowerCase();
  const list = await unlocked(() => seven('list', bytes, { password, ext }));
  // .tar.gz 처럼 두 겹인 것은 안쪽까지 한 번에 편다
  if (list.length === 1 && !list[0].dir) {
    const only = list[0];
    const inner = (/^in(\.|~|$)/.test(only.name) ? '' : only.name) || name.replace(/\.tgz$/i, '.tar').replace(/\.[^.]+$/, '') || 'file';
    if (/\.tar$/i.test(inner) && !/\.tar$/i.test(name)) {
      return readArchive(await unlocked(() => seven('extract', bytes, { password, ext })), inner, askPassword, source);
    }
    return [{ ...only, name: inner, extract: () => unlocked(() => seven('extract', bytes, { password, ext })) }];
  }
  return list.map((e) => ({ ...e, extract: () => unlocked(() => seven('extract', bytes, { password, path: e.path, ext })) }));
}

export default async function openArchive({ container, scroller, source, bytes, name, ext, openNested, askPassword, onPageChange }) {
  let entries;
  try {
    entries = await readArchive(bytes, name, askPassword, source);
  } catch (err) {
    if (err?.cancelled || err?.pieceMissing) throw err;
    console.warn('archive', err);
    throw fail('압축 파일이 손상됐거나 지원하지 않는 방식이에요.');
  }
  const files = entries.filter((e) => !e.dir && !JUNK.test(e.name));
  if (!files.length) throw fail('안에 파일이 없는 압축 파일이에요.');

  const extract = async (entry) => {
    try {
      return await entry.extract();
    } catch (err) {
      if (err?.reason === 'method') throw fail('지원하지 않는 방식으로 압축된 파일이에요.');
      throw err;
    }
  };

  // 만화 묶음(CBZ/CBR)은 그림을 순서대로 이어 보여 준다
  const pictures = files.filter((e) => IMAGE.test(e.name));
  if (/^cb[zrt7]$/.test(ext) && pictures.length) {
    const { openPictures } = await import('./raster.js');
    // 잠긴 묶음은 여기서 암호를 받아 둔다. 쪽을 그리기 시작한 뒤에 물으면 창이 문서를 가린다
    const locked = pictures.find((e) => e.encrypted);
    if (locked) await extract(locked);
    const pages = pictures
      .sort((a, b) => a.name.localeCompare(b.name, 'ko', { numeric: true }))
      .map((entry) => {
        const page = { w: 900, h: 1300, measure: true };
        page.draw = async () => {
          const bitmap = await createImageBitmap(new Blob([await extract(entry)]));
          const canvas = document.createElement('canvas');
          const k = Math.min(1, 2400 / Math.max(bitmap.width, bitmap.height));
          canvas.width = Math.round(bitmap.width * k);
          canvas.height = Math.round(bitmap.height * k);
          canvas.getContext('2d').drawImage(bitmap, 0, 0, canvas.width, canvas.height);
          page.h = Math.round((page.w * bitmap.height) / bitmap.width);
          bitmap.close();
          return canvas;
        };
        return page;
      });
    return openPictures({ container, scroller, onPageChange, pages });
  }

  const card = document.createElement('section');
  card.className = 'list-card';
  const head = document.createElement('header');
  const title = document.createElement('strong');
  const note = document.createElement('span');
  title.textContent = `파일 ${files.length.toLocaleString()}개`;
  note.textContent = `모두 풀면 ${formatSize(files.reduce((n, e) => n + (e.size || 0), 0))}${files.some((e) => e.encrypted) ? ' · 암호 걸림' : ''}`;
  head.append(title, note);

  const list = document.createElement('ul');
  list.className = 'file-list';
  const folderOf = (n) => n.slice(0, n.lastIndexOf('/') + 1);
  const order = (a, b) => a.localeCompare(b, 'ko', { numeric: true });
  const sorted = [...files].sort((a, b) => order(folderOf(a.name), folderOf(b.name)) || order(a.name, b.name));
  const more = document.createElement('button');
  more.className = 'btn-soft';
  more.textContent = '더 보기';
  const items = new Map(sorted.map((e) => [e, { name: e.name.slice(folderOf(e.name).length), read: () => extract(e) }]));
  let folder = '';
  let shown = 0;
  const addMore = () => {
    for (const e of sorted.slice(shown, shown + 500)) {
      if (folderOf(e.name) !== folder) {
        folder = folderOf(e.name);
        const row = document.createElement('li');
        row.className = 'folder';
        row.textContent = folder.replace(/\/$/, '').replaceAll('/', ' › ');
        list.append(row);
      }
      const base = e.name.slice(folder.length);
      const label = document.createElement('span');
      label.className = 'name';
      label.textContent = base;
      const info = document.createElement('span');
      info.className = 'info';
      info.textContent = formatSize(e.size);
      const button = document.createElement('button');
      button.append(fileIcon(base), label, info);
      button.addEventListener('click', () => openNested(items.get(e), [...items.values()]));
      const li = document.createElement('li');
      li.append(button);
      list.append(li);
    }
    shown += 500;
    if (shown >= sorted.length) more.remove();
  };
  more.addEventListener('click', addMore);
  card.append(head, list, more);
  addMore();
  container.append(card);

  return {
    pageCount: 0,
    fit: 'none',
    zoomable: false,
    contentSize: () => null,
    setZoom() {},
    goToPage() {},
    textRoot() {
      while (shown < sorted.length) addMore(); // 찾기는 아직 펼치지 않은 파일도 찾아야 한다
      return list;
    },
    destroy() {},
  };
}

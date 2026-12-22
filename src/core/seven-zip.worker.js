// 7-Zip 엔진(WASM). 큰 압축 파일을 풀 때 화면이 멈추지 않게 따로 돈다. 작업 하나에 하나씩 만들고 버린다.
import SevenZip from '7z-wasm/7zz.es6.js';
import wasmUrl from '7z-wasm/7zz.wasm?url';

async function start(bytes, input) {
  const lines = [];
  const print = (line) => lines.push(line);
  const zip = await SevenZip({ locateFile: () => wasmUrl, print, printErr: print, noInitialRun: true }).catch((err) => {
    throw Object.assign(new Error(String(err?.message ?? err)), { reason: 'missing' }); // 엔진 파일을 받지 못함
  });
  zip.FS.writeFile(input, bytes);
  return {
    FS: zip.FS,
    run(args) {
      let code;
      try {
        code = zip.callMain([...args, '-bd', '-bsp0', '-scsUTF-8', '-sccUTF-8', '-spd']);
      } catch (err) {
        code = err?.status ?? 2;
      }
      const text = lines.splice(0).join('\n');
      if (code > 1) {
        // 마지막 부분이 잘린 파일이라도 목록이 나오면 쓸 수 있는 만큼 쓴다
        const reason = /wrong password|encrypted/i.test(text) ? 'password' : /unsupported method/i.test(text) ? 'method' : 'broken';
        if (reason !== 'broken' || !/^Path = /m.test(text)) throw Object.assign(new Error(text.slice(-400)), { reason });
      }
      return text;
    },
  };
}

function parse(text) {
  const list = [];
  let cur = null;
  for (const line of text.split('\n')) {
    const m = /^([A-Z][\w ]*?) = ?(.*)$/.exec(line);
    if (!m) {
      cur = null;
      continue;
    }
    if (!cur) list.push((cur = {}));
    cur[m[1]] = m[2];
  }
  return list
    .filter((e) => 'Size' in e || 'Path' in e)
    .map((e, index) => ({ index, path: e.Path ?? '', name: (e.Path ?? '').replace(/\\/g, '/').normalize('NFC'), size: Number(e.Size) || 0, dir: e.Folder === '+' || /^D/.test(e.Attributes ?? ''), encrypted: e.Encrypted === '+' }));
}

function firstFile(FS, dir) {
  for (const n of FS.readdir(dir)) {
    if (n === '.' || n === '..') continue;
    const p = `${dir}/${n}`;
    const found = FS.isDir(FS.stat(p).mode) ? firstFile(FS, p) : p;
    if (found) return found;
  }
  return null;
}

self.onmessage = async ({ data: { job, bytes, password, path, ext } }) => {
  try {
    const input = `/in.${ext || 'bin'}`; // 이름이 없는 압축(.gz 등)은 이 이름에서 안쪽 이름을 만든다
    const zip = await start(bytes, input);
    const common = [`-p${password ?? ''}`];
    if (job === 'list') {
      self.postMessage({ ok: parse(zip.run(['l', '-slt', '-ba', ...common, input])) });
      return;
    }
    const which = [];
    if (path) {
      zip.FS.writeFile('/list', path);
      which.push('@/list');
    }
    zip.run(['x', '-y', '-o/out', ...common, input, ...which]);
    const file = firstFile(zip.FS, '/out');
    if (!file) throw Object.assign(new Error('nothing extracted'), { reason: 'broken' });
    const out = zip.FS.readFile(file);
    self.postMessage({ ok: out }, [out.buffer]);
  } catch (err) {
    self.postMessage({ error: String(err?.message ?? err), reason: err?.reason ?? 'broken' });
  }
};

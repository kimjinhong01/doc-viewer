// 화면에 넘겨준 파일들의 표, 최근 파일 목록, 파일 내용 흘려보내기
const { app } = require('electron');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { Readable } = require('node:stream');

const MAX_RECENT = 30;
const FILE_PREFIX = '/__file/';

/* ───── 설정 저장 (사용자 폴더의 작은 JSON) ───── */

const storePath = (name) => path.join(app.getPath('userData'), name);

function readJson(name, fallback) {
  try {
    return JSON.parse(fs.readFileSync(storePath(name), 'utf8'));
  } catch {
    return fallback;
  }
}

function writeJson(name, value) {
  try {
    // 쓰는 도중 꺼져도 깨지지 않게 다른 이름으로 쓰고 바꿔 끼운다
    const tmp = storePath(`${name}.tmp`);
    fs.mkdirSync(path.dirname(tmp), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(value));
    fs.renameSync(tmp, storePath(name));
  } catch (err) {
    console.error('설정 저장 실패', name, err);
  }
}

/* ───── 파일 표: 화면은 경로를 모르고 표(id)로만 읽는다 ───── */

const paths = new Map(); // id → 경로
const ids = new Map(); // 경로 → id

async function describe(filePath) {
  const full = path.resolve(filePath);
  const name = path.basename(full);
  try {
    const stat = await fs.promises.stat(full);
    if (!stat.isFile()) return null;
    let id = ids.get(full);
    if (!id) {
      id = crypto.randomUUID();
      ids.set(full, id);
      paths.set(id, full);
    }
    return { id, name, size: stat.size, url: `${FILE_PREFIX}${id}` };
  } catch (err) {
    return { name, error: err.code || 'ERROR' };
  }
}

// 동영상은 필요한 부분만 읽을 수 있어야 하므로 Range 를 지원한다
async function serve(request, pathname) {
  const full = paths.get(pathname.slice(FILE_PREFIX.length));
  if (!full) return new Response('Not found', { status: 404 });
  try {
    const handle = await fs.promises.open(full, 'r');
    const { size } = await handle.stat();
    let start = 0;
    let end = size - 1;
    const m = /^bytes=(\d*)-(\d*)$/.exec(request.headers.get('range') ?? '');
    const partial = !!m && (m[1] !== '' || m[2] !== '') && size > 0;
    if (partial) {
      if (m[1] === '') start = Math.max(0, size - Number(m[2]));
      else {
        start = Number(m[1]);
        if (m[2] !== '') end = Math.min(end, Number(m[2]));
      }
      if (start > end) {
        await handle.close();
        return new Response(null, { status: 416, headers: { 'content-range': `bytes */${size}` } });
      }
    }
    const headers = { 'content-type': 'application/octet-stream', 'accept-ranges': 'bytes', 'cache-control': 'no-store', 'content-length': String(size ? end - start + 1 : 0) };
    if (partial) headers['content-range'] = `bytes ${start}-${end}/${size}`;
    if (!size) {
      await handle.close();
      return new Response(new Uint8Array(0), { headers });
    }
    const stream = handle.createReadStream({ start, end, highWaterMark: 1024 * 1024 }); // 다 읽거나 끊기면 파일도 닫힌다
    return new Response(Readable.toWeb(stream), { status: partial ? 206 : 200, headers });
  } catch (err) {
    console.error('파일을 읽지 못함', err.code ?? err);
    return new Response('Unreadable', { status: 404 });
  }
}

/* ───── 같은 폴더의 파일 ───── */

const order = new Intl.Collator('ko', { numeric: true, sensitivity: 'base' });

async function siblings(id) {
  const full = paths.get(id);
  if (!full) return [];
  const list = await fs.promises.readdir(path.dirname(full), { withFileTypes: true }).catch(() => []);
  return list
    .filter((e) => e.isFile() && !e.name.startsWith('.'))
    .map((e) => e.name)
    .sort(order.compare);
}

async function sibling(id, name) {
  const full = paths.get(id);
  if (!full || name !== path.basename(name)) return null;
  return describe(path.join(path.dirname(full), name));
}

/* ───── 최근 파일: 경로만 기억한다 ───── */

const keyOf = (full) => crypto.createHash('sha1').update(full.toLowerCase()).digest('hex');
const recent = () => readJson('recent.json', []).filter((r) => typeof r?.path === 'string');

function remember(id) {
  const full = paths.get(id);
  if (!full) return;
  const key = keyOf(full);
  let size = 0;
  try {
    size = fs.statSync(full).size;
  } catch {}
  writeJson('recent.json', [{ path: full, size, time: Date.now() }, ...recent().filter((r) => keyOf(r.path) !== key)].slice(0, MAX_RECENT));
}

const recents = () =>
  recent().map((r) => ({ key: keyOf(r.path), name: path.basename(r.path), size: r.size, folder: path.basename(path.dirname(r.path)) || path.dirname(r.path), time: r.time }));

async function openRecent(key) {
  const found = recent().find((r) => keyOf(r.path) === key);
  const file = found && (await describe(found.path));
  if (file && !file.error) return file;
  // USB·공유 폴더가 잠깐 빠진 것이면 목록에서 지우지 않는다
  return { missing: true, gone: !found || fs.existsSync(path.dirname(found.path)) };
}

const forget = (key) => writeJson('recent.json', recent().filter((r) => keyOf(r.path) !== key));
const forgetAll = () => writeJson('recent.json', []);

module.exports = { FILE_PREFIX, readJson, writeJson, describe, serve, siblings, sibling, remember, recents, openRecent, forget, forgetAll };

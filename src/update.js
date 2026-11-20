// 안드로이드 앱: GitHub 릴리스에 새 버전이 올라오면 화면 아래에 알려 주고,
// [업데이트]를 누르면 앱 안에서 받아서 안드로이드 설치 화면을 띄운다.
// (네이티브 쪽: android/.../AppUpdatePlugin.java)

const LATEST = 'https://api.github.com/repos/kimjinhong01/doc-viewer/releases/latest';
const LATER_KEY = 'dv-update-later';
const LATER_MS = 24 * 60 * 60 * 1000; // "나중에"를 누르면 하루 동안 다시 묻지 않는다

const parse = (v) =>
  String(v ?? '')
    .replace(/^v/i, '')
    .split(/[.-]/)
    .slice(0, 3)
    .map((n) => parseInt(n, 10) || 0);

export function isNewer(latest, current) {
  const a = parse(latest);
  const b = parse(current);
  for (let i = 0; i < 3; i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return false;
}

function readLater() {
  try {
    return JSON.parse(localStorage.getItem(LATER_KEY));
  } catch {
    return null;
  }
}
function writeLater(tag) {
  try {
    localStorage.setItem(LATER_KEY, JSON.stringify({ tag, until: Date.now() + LATER_MS }));
  } catch {}
}

export async function checkForUpdate(AppUpdate) {
  const { version } = await AppUpdate.getInfo();
  const res = await fetch(LATEST, { headers: { Accept: 'application/vnd.github+json' }, cache: 'no-store' });
  if (!res.ok) return;
  const rel = await res.json();
  const apk = rel.assets?.find((a) => /\.apk$/i.test(a.name));
  if (!apk || !isNewer(rel.tag_name, version)) return;
  const later = readLater();
  if (later?.tag === rel.tag_name && Date.now() < later.until) return;
  showUpdateBar({ AppUpdate, tag: rel.tag_name, url: apk.browser_download_url, size: apk.size });
}

export function showUpdateBar({ AppUpdate, tag, url, size }) {
  const $ = (id) => document.getElementById(id);
  const bar = $('update-bar');
  const title = $('update-title');
  const sub = $('update-sub');
  const go = $('update-go');
  const later = $('update-later');
  const mb = size ? ` · ${Math.max(1, Math.round(size / 1048576))}MB` : '';

  title.textContent = `새 버전(${String(tag).replace(/^v/i, '')})이 나왔어요`;
  sub.textContent = `앱 안에서 바로 업데이트할 수 있어요${mb}`;
  go.textContent = '업데이트';
  bar.hidden = false;

  let progress = null;
  const setBusy = (busy) => {
    go.disabled = busy;
    later.disabled = busy;
  };

  later.onclick = () => {
    writeLater(tag);
    bar.hidden = true;
  };

  go.onclick = async () => {
    setBusy(true);
    sub.textContent = '내려받는 중…';
    progress ??= await AppUpdate.addListener('progress', ({ percent }) => {
      sub.textContent = `내려받는 중… ${percent}%`;
    });
    try {
      const { status } = await AppUpdate.install({ url });
      if (status === 'permission') {
        sub.textContent = "설정에서 '이 출처 허용'을 켜고 돌아와서 [설치]를 다시 눌러 주세요";
        go.textContent = '설치';
      } else {
        sub.textContent = "설치 화면에서 '업데이트'를 눌러 주세요";
        go.textContent = '다시 열기';
      }
    } catch (err) {
      console.error('update', err);
      sub.textContent = '업데이트를 받지 못했어요. 인터넷 연결을 확인하고 다시 눌러 주세요';
      go.textContent = '다시 시도';
    } finally {
      setBusy(false);
    }
  };
}

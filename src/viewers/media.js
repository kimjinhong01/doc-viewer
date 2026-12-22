// 동영상·소리 파일
import { extOf } from '../detect.js';

const MIME = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm', mkv: 'video/webm', mp3: 'audio/mpeg', m4a: 'audio/mp4',
  aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', weba: 'audio/webm',
};

export default async function openMedia({ container, source, ext }) {
  const type = MIME[ext] ?? 'video/mp4';
  // 큰 동영상도 바로 재생되도록 파일을 통째로 읽지 않고 주소로 넘긴다.
  let url = source.url;
  if (!url) {
    const blob = source.blob ?? new Blob([await source.read()]);
    url = URL.createObjectURL(blob.type === type ? blob : blob.slice(0, blob.size, type));
  }
  const revoke = () => url.startsWith('blob:') && URL.revokeObjectURL(url);
  const stage = document.createElement('div');
  stage.className = 'media-stage';
  const player = document.createElement(type.startsWith('audio') ? 'audio' : 'video');
  player.controls = true;
  player.playsInline = true;
  player.preload = 'auto';
  // 안드로이드 앱 안의 웹 화면은 동영상 전체 화면을 지원하지 않아 눌러도 아무 일이 없다
  if (window.Capacitor?.isNativePlatform?.()) player.setAttribute('controlsList', 'nofullscreen nodownload');
  stage.append(player);
  const controls = player.localName === 'audio' ? audioCard(player, source.name) : null;
  if (controls) stage.append(controls.card);
  container.append(stage);

  const unsupported = () => Object.assign(new Error('이 기기에서 재생할 수 없는 방식(코덱)으로 만든 파일이에요.'), { userFacing: true });
  try {
    await new Promise((resolve, reject) => {
      const timer = setTimeout(resolve, 8000); // 느린 기기: 재생기에 맡긴다
      player.onloadeddata = () => resolve(clearTimeout(timer));
      player.onerror = () => reject(unsupported());
      player.src = url;
    });
    // 소리만 나오고 화면이 안 나오는 코덱(아이폰 HEVC 등)을 알려 준다
    if (player.tagName === 'VIDEO' && player.readyState >= 2 && !player.videoWidth && !/audio/.test(type)) {
      const note = document.createElement('p');
      note.className = 'text-note';
      note.textContent = '영상 화면은 이 기기에서 풀 수 없는 방식이라 소리만 나와요.';
      stage.append(note);
    }
  } catch (err) {
    controls?.destroy();
    revoke();
    throw err;
  }
  return {
    pageCount: 0,
    fit: 'none',
    zoomable: false,
    contentSize: () => null,
    setZoom() {},
    goToPage() {},
    destroy() {
      controls?.destroy();
      player.pause();
      player.removeAttribute('src');
      player.load();
      revoke();
    },
  };
}

const clock = (t) => {
  if (!Number.isFinite(t)) return '--:--';
  const s = Math.floor(t);
  const mm = String(Math.floor(s / 60) % 60);
  return s >= 3600 ? `${Math.floor(s / 3600)}:${mm.padStart(2, '0')}:${String(s % 60).padStart(2, '0')}` : `${mm}:${String(s % 60).padStart(2, '0')}`;
};
const SPEEDS = [1, 1.25, 1.5, 2, 0.75];

// 소리 파일 재생 화면. 브라우저마다 다른 기본 재생 막대 대신 쓴다.
function audioCard(player, name) {
  const icon = (id) => `<svg aria-hidden="true"><use href="#i-${id}" /></svg>`;
  const card = document.createElement('section');
  card.className = 'audio-card';
  card.innerHTML = `
    <div class="art">${icon('note')}</div>
    <strong></strong>
    <input type="range" min="0" max="1000" value="0" step="1" aria-label="재생 위치" />
    <div class="times"><span>0:00</span><span>--:--</span></div>
    <div class="keys-row">
      <button class="tb-btn" data-do="speed" aria-label="재생 속도 1배">1×</button>
      <button class="tb-btn" data-do="back" aria-label="10초 뒤로">−10</button>
      <button class="play" data-do="play" aria-label="재생">${icon('play')}</button>
      <button class="tb-btn" data-do="ahead" aria-label="10초 앞으로">+10</button>
      <button class="tb-btn" data-do="loop" aria-label="되풀이" aria-pressed="false">${icon('rotate')}</button>
    </div>`;
  const ext = extOf(name);
  card.querySelector('strong').textContent = ext ? name.slice(0, -ext.length - 1) : name;
  const bar = card.querySelector('input');
  const [now, total] = card.querySelectorAll('.times span');
  const play = card.querySelector('.play');
  let sliding = false;
  const show = () => {
    const d = Number.isFinite(player.duration) ? player.duration : 0; // 브라우저로 녹음한 파일은 길이를 모른다
    bar.disabled = !d;
    const at = sliding && d ? (bar.value / 1000) * d : player.currentTime;
    if (!sliding) bar.value = d ? (at / d) * 1000 : 0;
    bar.style.setProperty('--at', `${bar.value / 10}%`);
    bar.setAttribute('aria-valuetext', `${clock(at)} / ${clock(d || NaN)}`);
    now.textContent = clock(at);
    total.textContent = clock(d || NaN);
  };
  const state = () => {
    play.innerHTML = icon(player.paused ? 'play' : 'pause');
    play.setAttribute('aria-label', player.paused ? '재생' : '잠시 멈춤');
  };
  const toggle = () => (player.paused ? player.play().catch((err) => console.warn('play', err)) : player.pause());
  const jump = (s) => (player.currentTime = Math.max(0, Math.min(player.duration || 0, player.currentTime + s)));
  const actions = {
    play: toggle,
    back: () => jump(-10),
    ahead: () => jump(10),
    speed(b) {
      player.playbackRate = SPEEDS[(SPEEDS.indexOf(player.playbackRate) + 1) % SPEEDS.length];
      b.textContent = `${player.playbackRate}×`;
      b.setAttribute('aria-label', `재생 속도 ${player.playbackRate}배`);
    },
    loop(b) {
      player.loop = !player.loop;
      b.setAttribute('aria-pressed', String(player.loop));
      b.classList.toggle('on', player.loop);
    },
  };
  card.addEventListener('click', (e) => {
    const b = e.target.closest('[data-do]');
    if (b) actions[b.dataset.do](b);
  });
  bar.addEventListener('input', () => {
    sliding = true;
    show();
  });
  bar.addEventListener('change', () => {
    sliding = false;
    if (Number.isFinite(player.duration)) player.currentTime = (bar.value / 1000) * player.duration;
    show();
  });
  for (const type of ['timeupdate', 'durationchange', 'seeked', 'loadedmetadata']) player.addEventListener(type, show);
  for (const type of ['play', 'pause', 'ended']) player.addEventListener(type, state);
  // 빈칸: 재생·멈춤 (단추에 있을 때는 그 단추가 눌린다)
  const key = (e) => {
    if (e.key !== ' ' || e.defaultPrevented || e.target.closest?.('button, input, textarea, dialog, [role="menu"]')) return;
    e.preventDefault();
    toggle();
  };
  window.addEventListener('keydown', key);
  return { card, destroy: () => window.removeEventListener('keydown', key) };
}

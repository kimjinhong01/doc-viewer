// 동영상·소리 파일
const MIME = {
  mp4: 'video/mp4', m4v: 'video/mp4', mov: 'video/mp4', webm: 'video/webm', mkv: 'video/webm', mp3: 'audio/mpeg', m4a: 'audio/mp4',
  aac: 'audio/aac', wav: 'audio/wav', ogg: 'audio/ogg', oga: 'audio/ogg', opus: 'audio/ogg', flac: 'audio/flac', weba: 'audio/webm',
};

export default async function openMedia({ container, bytes, ext }) {
  const type = MIME[ext] ?? 'video/mp4';
  const url = URL.createObjectURL(new Blob([bytes], { type }));
  const stage = document.createElement('div');
  stage.className = 'media-stage';
  const player = document.createElement(type.startsWith('audio') ? 'audio' : 'video');
  player.controls = true;
  player.playsInline = true;
  player.preload = 'auto';
  stage.append(player);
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
    URL.revokeObjectURL(url);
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
      player.pause();
      player.removeAttribute('src');
      player.load();
      URL.revokeObjectURL(url);
    },
  };
}

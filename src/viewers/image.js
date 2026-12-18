const MIME = {
  svg: 'image/svg+xml',
  png: 'image/png',
  apng: 'image/apng',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  ico: 'image/x-icon',
};

export default async function openImage({ container, bytes, ext }) {
  const blob = new Blob([bytes], { type: MIME[ext] || 'image/jpeg' });
  const url = URL.createObjectURL(blob);

  const stage = document.createElement('div');
  stage.className = 'image-stage';
  const img = document.createElement('img');
  img.alt = '';
  img.decoding = 'async';
  img.draggable = false;
  stage.append(img);
  container.append(stage);

  try {
    img.src = url;
    await img.decode();
  } catch {
    URL.revokeObjectURL(url);
    throw Object.assign(new Error('이 이미지 형식을 이 기기에서 표시할 수 없어요.'), { userFacing: true });
  }

  let w = img.naturalWidth || 800;
  let h = img.naturalHeight || 600;
  // 크기 정보가 없는 SVG
  if (ext === 'svg' && (!img.naturalWidth || !img.naturalHeight)) {
    w = 1024;
    h = 768;
  }

  // 돌리기: 그림을 돌리고, 돌린 크기만큼의 자리를 잡는다.
  let turn = 0;
  let zoom = 1;
  const frame = document.createElement('div');
  frame.className = 'image-frame';
  img.replaceWith(frame);
  frame.append(img);
  const side = () => turn % 180 !== 0;
  const layout = () => {
    const iw = Math.round(w * zoom);
    const ih = Math.round(h * zoom);
    frame.style.width = `${side() ? ih : iw}px`;
    frame.style.height = `${side() ? iw : ih}px`;
    img.style.width = `${iw}px`;
    img.style.height = `${ih}px`;
    img.style.transform = `translate(-50%, -50%) rotate(${turn}deg)`;
  };
  // 작은 픽셀 그림을 크게 볼 때 뭉개지지 않게
  const pixelated = ext !== 'svg' && Math.max(w, h) <= 128;
  if (pixelated) img.classList.add('pixelated');

  return {
    pageCount: 0,
    fit: 'page',
    picture: true,
    contentSize: () => (side() ? { width: h, height: w } : { width: w, height: h }),
    setZoom(z) {
      zoom = z;
      layout();
    },
    rotate(deg) {
      turn = (turn + deg + 360) % 360;
      layout();
    },
    async draw() {
      const canvas = document.createElement('canvas');
      const k = Math.min(1, Math.sqrt(16_000_000 / (w * h)));
      canvas.width = Math.max(1, Math.round((side() ? h : w) * k));
      canvas.height = Math.max(1, Math.round((side() ? w : h) * k));
      const g = canvas.getContext('2d');
      g.translate(canvas.width / 2, canvas.height / 2);
      g.rotate((turn * Math.PI) / 180);
      g.drawImage(img, (-w * k) / 2, (-h * k) / 2, w * k, h * k);
      return canvas;
    },
    goToPage() {},
    destroy() {
      URL.revokeObjectURL(url);
    },
  };
}

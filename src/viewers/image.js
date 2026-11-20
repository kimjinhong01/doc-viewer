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

  return {
    pageCount: 0,
    fit: 'page',
    contentSize: () => ({ width: w, height: h }),
    setZoom(z) {
      img.style.width = `${Math.round(w * z)}px`;
      img.style.height = `${Math.round(h * z)}px`;
    },
    goToPage() {},
    destroy() {
      URL.revokeObjectURL(url);
    },
  };
}

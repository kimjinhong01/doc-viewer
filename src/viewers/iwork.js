// 애플 Pages·Numbers·Keynote: 본문 형식이 공개돼 있지 않아서, 파일에 함께 저장된 미리보기를 보여 준다.
export default async function openIwork(options) {
  const { default: JSZip } = await import('jszip');
  const zip = await JSZip.loadAsync(options.bytes);
  const pdf = zip.file(/(^|\/)preview\.pdf$/i)[0];
  if (pdf) {
    const { default: openPdf } = await import('./pdf.js');
    return openPdf({ ...options, bytes: await pdf.async('uint8array'), ext: 'pdf' });
  }
  const image = zip.file(/(^|\/)(preview|thumbnail)\.(jpe?g|png)$/i).sort((a, b) => a.name.length - b.name.length)[0];
  if (!image) {
    throw Object.assign(new Error('미리보기가 들어 있지 않은 애플 문서예요. 맥이나 아이폰에서 PDF로 내보내면 볼 수 있어요.'), { userFacing: true });
  }
  const note = document.createElement('p');
  note.className = 'iwork-note';
  note.textContent = '애플 문서는 첫 쪽 미리보기만 볼 수 있어요. 전체를 보려면 PDF로 내보내 주세요.';
  options.container.append(note);
  const { default: openImage } = await import('./image.js');
  return openImage({ ...options, bytes: await image.async('uint8array'), ext: image.name.split('.').pop().toLowerCase() });
}

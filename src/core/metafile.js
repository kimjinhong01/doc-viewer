// WMF/EMF(옛 윈도우 벡터 그림)는 브라우저가 못 그린다. 이미 있는 RTF 변환기와 오피스 엔진으로 PNG 를 만든다.
import { rtfToDocx } from './rtf-to-docx.js';

const hex = (bytes) => Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');

export async function metafileToPng(bytes, ratio) {
  const emf = bytes[0] === 1 && bytes[40] === 0x20 && bytes[41] === 0x45; // " EMF"
  const w = 9000; // twip
  const h = Math.max(200, Math.min(26000, Math.round(w / ratio)));
  const rtf = `{\\rtf1\\ansi\\paperw${w}\\paperh${h + 1500}\\margl0\\margr0\\margt0\\margb0\\pard{\\pict${emf ? '\\emfblip' : '\\wmetafile8'}\\picwgoal${w}\\pichgoal${h} ${hex(bytes)}}}`;
  const docx = await rtfToDocx(new TextEncoder().encode(rtf));
  const { DocxDocument } = await import('@silurus/ooxml/docx');
  const doc = await DocxDocument.load(docx.buffer.slice(docx.byteOffset, docx.byteOffset + docx.byteLength), {});
  try {
    const page = document.createElement('canvas');
    await doc.renderPage(page, 0, { width: 1600, dpr: 1 });
    const out = document.createElement('canvas');
    out.width = page.width;
    out.height = Math.round((page.width * h) / w);
    out.getContext('2d').drawImage(page, 0, 0);
    return out.toDataURL('image/png');
  } finally {
    doc.destroy?.();
  }
}

// 그려진 SVG 안에서 브라우저가 못 여는 그림만 골라 바꾼다.
export async function replaceMetafiles(svg) {
  for (const img of svg.querySelectorAll('image')) {
    const href = img.getAttribute('href') ?? img.getAttribute('xlink:href') ?? '';
    const m = /^data:image\/(?:x-)?(?:wmf|emf);base64,/.exec(href);
    if (!m) continue;
    try {
      const bytes = Uint8Array.from(atob(href.slice(m[0].length)), (c) => c.charCodeAt(0));
      const png = await metafileToPng(bytes, (parseFloat(img.getAttribute('width')) || 1) / (parseFloat(img.getAttribute('height')) || 1));
      img.setAttribute('href', png);
      img.removeAttribute('xlink:href');
    } catch (err) {
      console.warn('metafile', err);
    }
  }
}

// 엑셀 파일을 엔진에 넘기기 전에 고친다: 옛 차트의 기본 색, 결과가 저장되지 않은 수식.
import { fixCharts } from './chart-fixups.js';

/** 고칠 것이 없거나 열 수 없으면 원본을 그대로 돌려준다. */
export async function fixWorkbook(bytes) {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes.length > 100e6) return bytes;
  try {
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(bytes);
    if (!zip.file('xl/workbook.xml')) return bytes;
    const charts = await fixCharts(zip);
    const formulas = await (await import('./formulas.js')).fillFormulas(zip);
    return charts || formulas ? await zip.generateAsync({ type: 'uint8array' }) : bytes;
  } catch (e) {
    console.warn('엑셀 파일 다듬기 실패', e);
    return bytes;
  }
}

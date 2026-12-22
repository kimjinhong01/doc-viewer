// 워드·엑셀·파워포인트(신형/구형)와 오픈도큐먼트 뷰어.
// @silurus/ooxml: Rust/WASM 해석기 + 캔버스 렌더러. 쪽 나눔, 차트, 조건부 서식, 암호 해제까지 한다.
import { speedUpFontDemand } from '../core/font-demand.js';
import { speedUpFind } from '../core/sheet-find.js';
import { joinText } from '../core/copy-text.js';
import { fixDocx } from '../core/docx-fixups.js';
import { resolveStyleRefs } from '../core/docx-styleref.js';
import '../core/hangul-wrap.js';
import { PagedView, pagedApi } from '../core/paged.js';
import { openLink as openUrl } from '../core/links.js';
import { officeFonts } from '../core/office-fonts.js';

const MAX_CANVAS_PIXELS = 16_000_000; // iOS Safari 캔버스 한계 근처
const PT = 96 / 72;

const baseOptions = () => ({
  fonts: officeFonts(),
  cjkFallback: 'kr',
  regionalFormat: 'ko-KR', // 날짜·음수 표시를 한국어 엑셀과 같게
  errorPlaceholder: { title: '표시하지 못한 부분이에요', detail: null },
});

// 엔진의 기본 한도(25만 칸)는 실제 업무 파일보다 작아서, 넘으면 빈 화면이 된다. 엑셀이 여는 크기까지 넓힌다.
// 휴대폰은 메모리가 적어 그보다 낮춘다.
const SMALL_DEVICE = /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/i.test(navigator.platform));
const MB = 1024 * 1024;
const SHEET_LIMITS = {
  maxRows: 1_048_576,
  maxCells: SMALL_DEVICE ? 1_600_000 : 6_000_000,
  maxOwnedUtf8Bytes: (SMALL_DEVICE ? 128 : 384) * MB,
  maxJsonBytes: (SMALL_DEVICE ? 256 : 1024) * MB,
};
const tooBig = (err) => err?.name === 'OoxmlResourceLimitError' || /resource limit/i.test(String(err?.message));

const exactBuffer = (bytes) => bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength);

const CANCELLED = () => Object.assign(new Error('cancelled'), { cancelled: true });
// 엑셀이 "읽기 전용 보호"에 쓰는 기본 암호. 엑셀도 묻지 않고 이 암호로 연다.
const DEFAULT_PASSWORD = 'VelvetSweatshop';

// 신형(docx/xlsx/pptx): 암호가 걸려 있으면 물어보고, 틀리면 다시 묻는다.
async function withPassword(askPassword, open) {
  let password;
  let asked = false;
  for (;;) {
    try {
      return await open(password);
    } catch (err) {
      if (err?.code !== 'encrypted' && err?.code !== 'invalid-password') throw err;
      if (password === undefined) {
        password = DEFAULT_PASSWORD;
        continue;
      }
      password = await askPassword(asked);
      if (password == null) throw CANCELLED();
      asked = true;
    }
  }
}

// 구형(doc/xls/ppt): 암호를 풀어 평문 파일로 바꿔서 돌려준다.
async function unlockLegacy(bytes, askPassword) {
  if (bytes[0] !== 0xd0 || bytes[1] !== 0xcf) return bytes;
  const { OfficeFile } = await import('office-crypto');
  const open = () => {
    try {
      const file = OfficeFile(bytes);
      return file.format !== 'ooxml' && file.isEncrypted() ? file : null;
    } catch {
      return null; // 암호와 상관없는 문제는 아래 엔진이 판단한다
    }
  };
  if (!open()) return bytes;
  let password = DEFAULT_PASSWORD;
  for (let asked = false; ; asked = true) {
    try {
      const file = open();
      file.loadKey({ password, verifyPassword: true });
      return file.decrypt();
    } catch (err) {
      if (err?.name !== 'InvalidKeyError') {
        throw Object.assign(new Error('지원하지 않는 방식으로 암호가 걸린 파일이에요.'), { userFacing: true });
      }
    }
    password = await askPassword(asked);
    if (password == null) throw CANCELLED();
  }
}

function openLink(target, goInternal) {
  if (target.kind === 'external') openUrl(target.url);
  else goInternal(target);
}

// 캔버스로 그린 쪽들을 세로로 이어 보여 준다. 글자 선택용 투명 글자층을 위에 얹는다.
function pagedCanvas({ container, scroller, onPageChange, sizes, draw, textLayer, runsOf, onDestroy, more }) {
  const view = new PagedView({
    container,
    scroller,
    sizes,
    onPageChange,
    async renderPage(i, el, zoom) {
      const { w, h } = sizes[i];
      const width = Math.round(w * zoom);
      const height = Math.round(h * zoom);
      const dpr = Math.min(window.devicePixelRatio || 1, Math.sqrt(MAX_CANVAS_PIXELS / Math.max(1, width * height)));
      const canvas = document.createElement('canvas');
      const runs = [];
      await draw(canvas, i, { width, dpr, onTextRun: (r) => runs.push(r) });
      canvas.style.width = '100%';
      canvas.style.height = '100%';
      const layer = document.createElement('div');
      layer.className = 'office-text find-layer';
      textLayer(layer, runs, width, height, i);
      releaseCanvas(el);
      el.replaceChildren(canvas, layer);
    },
    releasePage(i, el) {
      releaseCanvas(el);
      el.replaceChildren();
    },
  });
  return {
    view,
    api: pagedApi(view, {
      async draw(i, width) {
        const canvas = document.createElement('canvas');
        const px = Math.min(width, Math.sqrt((MAX_CANVAS_PIXELS * sizes[i].w) / sizes[i].h));
        await draw(canvas, i, { width: Math.round(px), dpr: 1 });
        canvas.style.cssText = '';
        return canvas;
      },
      runs: runsOf,
      pageText: async (i) => (await runsOf(i)).map((r) => r.text).join(''),
      async copyText(i) {
        const layer = document.createElement('div');
        textLayer(layer, await runsOf(i), sizes[i].w, sizes[i].h, i);
        return joinText([layer]);
      },
      ...more,
      destroy() {
        view.destroy();
        onDestroy();
      },
    }),
  };
}

// iOS 는 떼어 낸 캔버스 메모리를 늦게 돌려주므로 크기를 0 으로 만들어 바로 비운다.
function releaseCanvas(el) {
  for (const c of el.querySelectorAll('canvas')) c.width = c.height = 0;
}

/* ───────────────────────── 워드 계열 ───────────────────────── */

export async function openWord({ container, scroller, bytes, onPageChange, askPassword }) {
  const [{ DocxDocument, buildDocxTextLayer }, { legacyDoc }, { odt }] = await Promise.all([
    import('@silurus/ooxml/docx'),
    import('@silurus/ooxml-legacy-office/doc'),
    import('@silurus/ooxml-opendocument/odt'),
  ]);
  const { math } = await import('@silurus/ooxml/math');
  const { bytes: plain, marks, splitWords } = await fixDocx(await unlockLegacy(bytes, askPassword));
  globalThis.docSplitWords = !!splitWords;
  const load = () =>
    withPassword(askPassword, (password) => DocxDocument.load(exactBuffer(plain), { ...baseOptions(), legacyDoc, odt, math, password }));
  let doc = await load();
  let forget = () => {};
  if (marks) {
    // 장 제목이 몇 쪽에 있는지 알았으니 머리말을 맞춰 다시 배치한다
    forget = await resolveStyleRefs(marks, doc);
    doc.destroy();
    doc = await load();
  }
  if (!doc.pageCount) {
    doc.destroy();
    throw new Error('no pages');
  }
  const sizes = Array.from({ length: doc.pageCount }, (_, i) => {
    const s = doc.pageSize(i);
    return { w: s.widthPt * PT, h: s.heightPt * PT };
  });
  const { view, api } = pagedCanvas({
    container,
    scroller,
    onPageChange,
    sizes,
    draw: (canvas, i, o) => doc.renderPage(canvas, i, o),
    textLayer: (layer, runs, w, h) =>
      buildDocxTextLayer(layer, runs, w, h, (t) =>
        openLink(t, ({ ref }) => {
          const page = doc.getBookmarkPage(ref);
          if (page !== undefined) view.goToPage(page);
        }),
      ),
    runsOf: (i) => doc.collectPageRuns(i),
    onDestroy() {
      doc.destroy();
      forget();
    },
    more: {
      outline: () => headings(doc, api),
    },
  });
  return api;
}

// 제목 스타일이 붙은 문단을 순서대로 뽑고, 그 글이 몇 쪽에 있는지 찾는다.
async function headings(doc, api) {
  const { squash } = await import('../core/text-search.js');
  const list = [];
  for (const line of (await doc.toMarkdown()).split('\n')) {
    const m = /^(#{1,6})\s+(.+)$/.exec(line);
    const title = m?.[2].replace(/\\([\\`*_{}[\]()#+.!|>~-])/g, '$1').replace(/\*\*|__|<[^>]+>/g, '').trim();
    if (title) list.push({ title, level: m[1].length - 1 });
  }
  const texts = [];
  let page = 0;
  let from = 0;
  for (const item of list) {
    const key = squash(item.title).text;
    for (let i = page; i < api.pageCount; i++) {
      texts[i] ??= squash(await api.pageText(i)).text;
      const at = texts[i].indexOf(key, i === page ? from : 0);
      if (at < 0) continue;
      item.page = page = i;
      from = at + key.length;
      break;
    }
  }
  return list.filter((o) => o.page !== undefined);
}

export async function openRtf(options) {
  const { rtfToDocx } = await import('../core/rtf-to-docx.js');
  return openWord({ ...options, bytes: await rtfToDocx(options.bytes) });
}

/* ───────────────────────── 파워포인트 계열 ───────────────────────── */

// "파일에 연결"로 넣은 그림은 원본 PC 에만 있고 파일 안에는 없다. 빈자리로 두면 오류처럼 보이므로 찾아서 표시한다.
async function findLinkedPictures(bytes, pres) {
  const missing = new Map(); // 슬라이드 번호 → [{x, y, w, h}] (0~1 비율)
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) return missing;
  try {
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(bytes);
    for (const rels of zip.file(/^ppt\/slides\/_rels\/[^/]+\.rels$/)) {
      if (!/relationships\/image"[^>]*TargetMode="External"|TargetMode="External"[^>]*relationships\/image"/.test(await rels.async('string'))) continue;
      const part = rels.name.replace('/_rels/', '/').replace(/\.rels$/, '');
      const slide = pres.getSlideIndexByPartName(part) ?? pres.getSlideIndexByPartName(`/${part}`);
      const xml = await zip.file(part)?.async('string');
      if (slide === undefined || !xml) continue;
      const boxes = [];
      for (const [pic] of xml.matchAll(/<p:pic>[\s\S]*?<\/p:pic>/g)) {
        if (!/<a:blip\b[^>]*r:link=/.test(pic) || /<a:blip\b[^>]*r:embed=/.test(pic)) continue;
        const off = pic.match(/<a:off x="(-?\d+)" y="(-?\d+)"/);
        const ext = pic.match(/<a:ext cx="(\d+)" cy="(\d+)"/);
        if (off && ext) boxes.push({ x: off[1] / pres.slideWidth, y: off[2] / pres.slideHeight, w: ext[1] / pres.slideWidth, h: ext[2] / pres.slideHeight });
      }
      if (boxes.length) missing.set(slide, boxes);
    }
  } catch (err) {
    console.warn('linked picture scan failed', err);
  }
  return missing;
}

export async function openSlides({ container, scroller, bytes, onPageChange, askPassword }) {
  const [{ PptxPresentation, buildPptxTextLayer }, { legacyPpt }, { odp }] = await Promise.all([
    import('@silurus/ooxml/pptx'),
    import('@silurus/ooxml-legacy-office/ppt'),
    import('@silurus/ooxml-opendocument/odp'),
  ]);
  const { math } = await import('@silurus/ooxml/math');
  const [{ fixPptx }, { fixPpt }, { fixOdp }] = await Promise.all([import('../core/pptx-fixups.js'), import('../core/ppt-fixups.js'), import('../core/odf-fixups.js')]);
  const plain = await fixOdp(await fixPptx(await fixPpt(await unlockLegacy(bytes, askPassword))));
  const pres = await withPassword(askPassword, (password) =>
    PptxPresentation.load(exactBuffer(plain), { ...baseOptions(), legacyPpt, odp, math, password }),
  );
  if (!pres.slideCount) {
    pres.destroy();
    throw Object.assign(new Error('이 파일에는 보여 줄 슬라이드가 없어요.'), { userFacing: true });
  }
  const w = 1280;
  const h = (w * pres.slideHeight) / pres.slideWidth;
  const linked = await findLinkedPictures(bytes, pres);
  const { view, api } = pagedCanvas({
    container,
    scroller,
    onPageChange,
    sizes: Array.from({ length: pres.slideCount }, () => ({ w, h })),
    draw: (canvas, i, o) => pres.renderSlide(canvas, i, { ...o, skipMediaControls: true }),
    textLayer(layer, runs, cw, ch, i) {
      buildPptxTextLayer(layer, runs, cw, ch, (t) => openLink(t, ({ slideIndex }) => slideIndex !== undefined && view.goToPage(slideIndex)), i);
      for (const box of linked.get(i) ?? []) {
        const note = document.createElement('div');
        note.className = 'missing-picture';
        note.textContent = '파일에 들어 있지 않은 그림';
        note.style.cssText = `left:${box.x * 100}%;top:${box.y * 100}%;width:${box.w * 100}%;height:${box.h * 100}%`;
        layer.append(note);
      }
    },
    runsOf: (i) => pres.collectSlideRuns(i),
    onDestroy: () => pres.destroy(),
    more: {
      slides: true,
      isHidden: (i) => pres.isHidden(i),
      notes: (i) => pres.getNotes(i),
    },
  });
  return api;
}

/* ───────────────────────── 엑셀 계열 ───────────────────────── */

// 엑셀 파일은 "기본 서식"을 번호로만 적어 두고, 실제 모양은 엑셀의 언어가 정한다.
// 엔진의 기본값은 영어(음수에 괄호)·일본어(연호 날짜)라서 한국어 엑셀의 모양을 채워 넣는다.
const KOREAN_FORMATS = {
  14: 'yyyy-mm-dd', 22: 'yyyy-mm-dd h:mm',
  5: '"₩"#,##0;-"₩"#,##0', 6: '"₩"#,##0;[Red]-"₩"#,##0',
  7: '"₩"#,##0.00;-"₩"#,##0.00', 8: '"₩"#,##0.00;[Red]-"₩"#,##0.00',
  37: '#,##0;-#,##0', 38: '#,##0;[Red]-#,##0', 39: '#,##0.00;-#,##0.00', 40: '#,##0.00;[Red]-#,##0.00',
  41: '_-* #,##0_-;-* #,##0_-;_-* "-"_-;_-@_-', 42: '_-"₩"* #,##0_-;-"₩"* #,##0_-;_-"₩"* "-"_-;_-@_-',
  43: '_-* #,##0.00_-;-* #,##0.00_-;_-* "-"??_-;_-@_-', 44: '_-"₩"* #,##0.00_-;-"₩"* #,##0.00_-;_-"₩"* "-"??_-;_-@_-',
  27: 'yyyy"年" mm"月" dd"日"', 28: 'mm-dd', 29: 'mm-dd', 30: 'mm-dd-yy', 31: 'yyyy"년" mm"월" dd"일"',
  32: 'h"시" mm"분"', 33: 'h"시" mm"분" ss"초"', 34: 'yyyy"년" mm"월" dd"일"', 35: 'yyyy"년" mm"월" dd"일"',
  36: 'yyyy"年" mm"月" dd"日"', 50: 'yyyy"年" mm"月" dd"日"', 51: 'mm-dd', 52: 'yyyy-mm-dd', 53: 'yyyy-mm-dd',
  54: 'mm-dd', 55: 'yyyy-mm-dd', 56: 'yyyy-mm-dd', 57: 'yyyy"年" mm"月" dd"日"', 58: 'mm-dd',
};

// 서식의 "/" 는 글자가 아니라 "그 나라의 날짜 구분 기호"다. 한국어 윈도우에서는 "-" 로 나온다.
function koreanDateSeparator(code) {
  const bare = code.replace(/"[^"]*"|\\.|\[[^\]]*\]/g, '');
  if (!/[ymd]/i.test(bare) || /[#?0]/.test(bare)) return code; // 분수 서식(# ?/?)은 그대로
  return code.replace(/"[^"]*"|\\.|\[[^\]]*\]|\//g, (m) => (m === '/' ? '-' : m));
}

function useKoreanFormats(workbook) {
  const styles = workbook.parsedWorkbook?.styles; // 공개 API 가 아니므로 없으면 엔진 기본값을 쓴다
  if (!Array.isArray(styles?.numFmts)) return;
  for (const f of styles.numFmts) if (f?.formatCode) f.formatCode = koreanDateSeparator(f.formatCode);
  const own = new Set(styles.numFmts.map((f) => f.numFmtId));
  for (const [id, formatCode] of Object.entries(KOREAN_FORMATS)) {
    if (!own.has(Number(id))) styles.numFmts.push({ numFmtId: Number(id), formatCode });
  }
}

export async function openWorkbook({ container, bytes, askPassword, onZoomChange }) {
  const [{ XlsxViewer, XlsxWorkbook }, { legacyXls }, { ods }, { math }] = await Promise.all([
    import('@silurus/ooxml/xlsx'),
    import('@silurus/ooxml-legacy-office/xls'),
    import('@silurus/ooxml-opendocument/ods'),
    import('@silurus/ooxml/math'),
  ]);
  const [{ fixWorkbook }, { fixOds }] = await Promise.all([import('../core/xlsx-fixups.js'), import('../core/odf-fixups.js')]);
  const plain = await fixOds(await fixWorkbook(await unlockLegacy(bytes, askPassword)));
  const open = (data) => withPassword(askPassword, (password) => XlsxWorkbook.load(exactBuffer(data), { ...baseOptions(), xlsxWorksheetLimits: SHEET_LIMITS, legacyXls, ods, math, password }));
  const workbook = await open(plain).catch(async (err) => {
    if (err?.code !== 'unsupported-content') throw err;
    const { relaxXls, XLS_LEVELS } = await import('../core/xls-fixups.js');
    for (let level = 1; level <= XLS_LEVELS; level++) {
      const simpler = await relaxXls(plain, level);
      if (!simpler) break;
      try {
        return await open(simpler);
      } catch (e) {
        if (e?.code !== 'unsupported-content') throw e;
      }
    }
    throw err;
  });
  if (!workbook.sheetCount) {
    workbook.destroy();
    throw new Error('no sheets');
  }
  useKoreanFormats(workbook);
  speedUpFontDemand(workbook);
  // 시트를 처음 읽을 때 숫자가 안 들어가는 열을 넓힌다
  const { widenColumns } = await import('../core/wide-columns.js');
  const load = workbook.getOrLoadWorksheet;
  const widened = new WeakSet();
  if (typeof load === 'function') {
    workbook.getOrLoadWorksheet = async function (...args) {
      const ws = await load.apply(this, args);
      if (ws && !widened.has(ws)) {
        widened.add(ws);
        try {
          widenColumns(ws, workbook.parsedWorkbook?.styles);
        } catch (e) {
          console.warn('열 너비 맞추기 실패', e);
        }
      }
      return ws;
    };
  }

  container.classList.add('workbook');
  const host = document.createElement('div');
  host.className = 'workbook-host';
  container.replaceChildren(host);

  // Ctrl+휠 확대는 엑셀 뷰어가 직접 처리하므로 바깥 화면이 한 번 더 확대하지 않게 한다.
  container.addEventListener('wheel', (e) => (e.ctrlKey || e.metaKey) && e.stopPropagation());

  // 시트를 읽지 못하면 빈 표 대신 까닭을 보여 준다. 다른 시트로는 그대로 옮겨 갈 수 있다.
  const fail = document.createElement('div');
  fail.className = 'sheet-fail';
  fail.setAttribute('role', 'alert');
  fail.hidden = true;
  host.after(fail);
  const showFail = (err) => {
    const [title, detail] = tooBig(err)
      ? ['시트가 너무 커요', '이 기기에서 한 번에 보여 줄 수 있는 크기를 넘었어요. 다른 시트는 볼 수 있어요.']
      : ['이 시트를 표시하지 못했어요', '시트가 손상됐거나 아직 지원하지 않는 구성이에요. 다른 시트는 볼 수 있어요.'];
    const h = document.createElement('h2');
    h.textContent = title;
    const p = document.createElement('p');
    p.textContent = detail;
    fail.replaceChildren(h, p);
    fail.hidden = false;
  };

  let viewer;
  let applying = false;
  let opened = false;
  let engine = {};
  let moving = 0; // 시트를 옮기는 중
  try {
    let sheetError = null;
    viewer = XlsxViewer.fromWorkbook(host, workbook, {
      zoomMin: 0.1,
      zoomMax: 6,
      showZoomSlider: false,
      errorPlaceholder: baseOptions().errorPlaceholder,
      onScaleChange: (z) => !applying && onZoomChange?.(z),
      onSheetChange: () => (fail.hidden = true),
      onError: (err) => {
        sheetError = err;
        console.error(err);
        // 메모 풍선·줄 높이 같은 작은 오류로 멀쩡한 시트를 가리지 않는다
        if (opened && (moving || tooBig(err) || engine.currentWorksheet === null)) showFail(err);
      },
    });
    speedUpFind(viewer);
    engine = viewer.engine ?? viewer; // 공개 API 가 아니라 없을 수도 있다
    const go = engine.goToSheet;
    if (typeof go === 'function') {
      engine.goToSheet = async function (...args) {
        moving++;
        try {
          return await go.apply(this, args);
        } finally {
          setTimeout(() => moving--, 0); // 오류 알림이 바로 뒤에 온다
        }
      };
    }
    // 처음 보일 시트는 저장할 때 보던 시트가 아니라 숨겨지지 않은 첫 시트로 한다.
    const first = workbook.sheetNames.findIndex((_, i) => !workbook.isHidden(i));
    await viewer.goToSheet(Math.max(0, first));
    if (sheetError) throw sheetError;
    opened = true;
  } catch (err) {
    viewer?.destroy();
    workbook.destroy();
    if (tooBig(err)) throw Object.assign(new Error('이 기기에서 한 번에 보여 줄 수 있는 크기를 넘는 표예요.'), { title: '표가 너무 커요', userFacing: true });
    throw err;
  }

  return {
    pageCount: 0,
    fit: 'none',
    contentSize: () => null,
    setZoom(z) {
      applying = true;
      try {
        viewer.setScale(z);
      } finally {
        applying = false;
      }
    },
    goToPage() {},
    paper: async () => (await import('./sheet-print.js')).paperFor(workbook, viewer),
    position: () => ({ sheet: viewer.sheetIndex, at: viewer.getViewportOffset() }),
    async restore({ sheet, at }) {
      if (!(sheet >= 0 && sheet < viewer.sheetCount)) return;
      await viewer.goToSheet(sheet);
      if (at) await viewer.setViewportOffset(at);
    },
    find: {
      search: (q) => viewer.findText(q),
      next: async () => (await viewer.findNext())?.matchIndex,
      prev: async () => (await viewer.findPrev())?.matchIndex,
      clear: () => viewer.clearFind(),
    },
    destroy() {
      viewer.destroy();
      workbook.destroy();
    },
  };
}

// 엔진이 직접 읽지 못하는 표 파일(xlsb, csv, tsv, 속이 웹 표인 xls)은 xlsx 로 바꿔서 같은 화면으로 보여 준다.
export async function openTable(options) {
  const { bytes, ext } = options;
  const [XLSX, { isTextTable, readTextTable, webSheets }] = await Promise.all([import('xlsx'), import('../core/text-table.js')]);
  const web = isTextTable(bytes, ext) ? webSheets(bytes, ext) : null;
  if (web) {
    const { htmlToXlsx } = await import('../core/html-sheet.js');
    const styled = await htmlToXlsx(web).catch((err) => void console.warn('web table', err));
    if (styled) return openWorkbook({ ...options, bytes: styled });
  }
  const { book, cut } = isTextTable(bytes, ext) ? readTextTable(XLSX, bytes, ext) : { book: XLSX.read(bytes, { type: 'array', cellStyles: true, cellNF: true }) };
  if (!book.SheetNames.length) throw new Error('no sheets');
  const converted = XLSX.write(book, { type: 'array', bookType: 'xlsx', cellStyles: true });
  const viewer = await openWorkbook({ ...options, bytes: new Uint8Array(converted) });
  if (cut) viewer.notice = '표가 너무 커서 앞부분만 보여 드려요.';
  return viewer;
}

// 인쇄: 쪽마다 그림(또는 벡터)으로 만들어 브라우저의 인쇄 창으로 넘긴다.
const $ = (id) => document.getElementById(id);
const MM = 25.4 / 96;

// "1-3, 5" → [0,1,2,4]
export function parseRange(text, count) {
  const out = new Set();
  for (const part of String(text).split(/[,\s]+/).filter(Boolean)) {
    const m = /^(\d+)(?:[-~](\d+)?)?$/.exec(part);
    if (!m) return null;
    const from = Number(m[1]);
    const to = /[-~]/.test(part) ? Number(m[2] ?? count) : from;
    for (let i = Math.max(1, from); i <= Math.min(count, to); i++) out.add(i - 1);
  }
  return [...out].sort((a, b) => a - b);
}

export function createPrint({ getPage, setStatus, hideStatus, toast }) {
  const root = $('print-root');
  const dialog = $('print-dialog');
  let viewer = null;
  let urls = [];
  let style = null;
  let working = false;

  const available = () => !!viewer && typeof window.print === 'function' && !window.Capacitor?.isNativePlatform?.() && !!(viewer.print || viewer.paper || viewer.draw || viewer.textRoot);

  function clear() {
    root.replaceChildren();
    style?.remove();
    style = null;
    urls.forEach((u) => URL.revokeObjectURL(u));
    urls = [];
  }
  window.addEventListener('afterprint', () => setTimeout(clear, 500));

  function askRange(v) {
    const count = v.pageCount;
    $('print-current').parentElement.hidden = !!v.sheetName;
    $('print-note').hidden = !v.sheetName;
    $('print-note').textContent = v.sheetName ? `지금 보는 시트만 인쇄해요: ${v.sheetName}${v.note ? `\n${v.note}` : ''}` : '';
    $('print-all').textContent = `전체 (${count}쪽)`;
    $('print-current').textContent = `지금 보는 쪽 (${getPage() + 1}쪽)`;
    $('print-pages').value = '';
    dialog.querySelector('[value="all"]').checked = true;
    dialog.returnValue = '';
    dialog.showModal();
    return new Promise((resolve) => {
      dialog.addEventListener(
        'close',
        () => {
          if (dialog.returnValue !== 'ok') return resolve(null);
          const kind = dialog.querySelector('[name="print-range"]:checked').value;
          if (kind === 'all') return resolve(Array.from({ length: count }, (_, i) => i));
          if (kind === 'current') return resolve([getPage()]);
          const pages = parseRange($('print-pages').value, count);
          if (!pages?.length) {
            toast('쪽 번호를 알아보지 못했어요. 1-3, 5 처럼 적어 주세요.');
            return resolve(null);
          }
          resolve(pages);
        },
        { once: true },
      );
    });
  }
  $('print-cancel').addEventListener('click', () => dialog.close(''));
  $('print-pages').addEventListener('focus', () => (dialog.querySelector('[value="some"]').checked = true));

  async function printPages(v, pages, owner) {
    const rules = new Map(); // 크기가 다른 쪽(가로·세로)이 섞여 있어도 제 크기대로
    for (let n = 0; n < pages.length; n++) {
      setStatus(`인쇄 준비 중… ${n + 1} / ${pages.length}`);
      const { w, h } = v.pageSize ? v.pageSize(pages[n]) : sizeOnPaper(v);
      const node = await v.draw(pages[n], Math.round(w * Math.min(2.2, 2600 / w)));
      if (viewer !== owner) return false;
      const key = `${(w * MM).toFixed(1)}mm ${(h * MM).toFixed(1)}mm`;
      if (!rules.has(key)) rules.set(key, `s${rules.size}`);
      const sheet = document.createElement('div');
      sheet.className = `sheet ${rules.get(key)}`;
      if (node instanceof HTMLCanvasElement) {
        // 그림으로 바꿔 두면 쪽이 많아도 메모리를 덜 쓴다
        const blob = await new Promise((r) => node.toBlob(r, 'image/jpeg', 0.94));
        node.width = node.height = 0;
        const img = new Image();
        urls.push((img.src = URL.createObjectURL(blob)));
        await img.decode().catch(() => {});
        sheet.append(img);
      } else sheet.append(node);
      root.append(sheet);
    }
    style = document.createElement('style');
    style.textContent = [...rules]
      .map(([size, name]) => {
        const [w, h] = size.split(' ');
        return `@page ${name}{size:${size};margin:0}.${name}{page:${name};width:${w};height:calc(${h} - 0.3mm)}`;
      })
      .join('');
    document.head.append(style);
    return true;
  }

  // 사진: A4 에 꽉 차게, 방향은 그림을 따라
  function sizeOnPaper(v) {
    const s = v.contentSize?.() ?? { width: 1, height: 1 };
    return s.width > s.height ? { w: 1122, h: 793 } : { w: 793, h: 1122 };
  }

  async function print() {
    if (!available() || working) return;
    working = true;
    const v = viewer;
    clear();
    try {
      if (v.print) return v.print();
      if (v.paper || v.draw) {
        const sheets = v.paper ? await v.paper() : v;
        if (!sheets) return toast('이 시트는 비어 있어요.');
        const pages = sheets.pageCount > 1 ? await askRange(sheets) : [0];
        if (!pages) return;
        if (!(await printPages(sheets, pages, v))) return;
      } else {
        const flow = document.createElement('div');
        flow.className = v.textRoot().querySelector('code, .code, pre') || v.textRoot().matches('code, .code, pre') ? 'flow mono' : 'flow';
        // 나눠 둔 긴 글은 화면 밖 부분이 innerText 에서 빠진다. 줄바꿈은 글 안에 그대로 있다
        const text = v.textRoot();
        flow.textContent = text.querySelector('.chunk') ? text.textContent : text.innerText;
        root.append(flow);
        style = document.createElement('style');
        style.textContent = '@page{margin:16mm;background:#fff}';
        document.head.append(style);
      }
      hideStatus();
      await new Promise((r) => setTimeout(r, 60));
      window.print();
    } catch (err) {
      console.error(err);
      clear();
      toast('인쇄할 내용을 만들지 못했어요.');
    } finally {
      hideStatus();
      working = false;
    }
  }

  return {
    available,
    print,
    attach(v) {
      viewer = v;
      if (dialog.open) dialog.close('');
      clear();
    },
  };
}

// 글자 조각이 하나하나 따로 놓인 글자층은 브라우저가 그대로 복사하면 문단이 모두 붙거나 벌어진다.
// 고른 부분을 원래 문단 모양으로 이어서 복사한다.

const paragraphOf = (el) => {
  const d = el.dataset ?? {};
  if (d.sourcePath) return `${d.sourceStoryInstance ?? ''}|${d.sourcePath}`;
  if (d.shapeId) return `${d.shapeId}|${el.style.top}`; // 파워포인트는 문단 번호가 없어 줄마다 나눈다
  return '';
};

// 글자층의 조각들을 원래 문단 모양의 글로 잇는다
export function joinText(nodes) {
  let text = '';
  let last = null; // 바로 앞 글자 조각
  const newline = () => {
    if (text && !text.endsWith('\n')) text += '\n';
    last = null;
  };
  const span = (el) => {
    const now = { para: paragraphOf(el), top: parseFloat(el.style.top) };
    if (last && now.para && last.para !== now.para) {
      // 다른 문단인데 높이가 같으면 표에서 옆 칸이다
      if (el.dataset.sourcePath && Math.abs(last.top - now.top) < 0.4) text += '\t';
      else newline();
    }
    last = now;
  };
  const walk = (node) => {
    if (node.nodeType === Node.TEXT_NODE) text += node.data;
    else if (node.nodeName === 'BR') newline();
    else if (node.nodeName.toLowerCase() !== 'svg') {
      if (node.nodeName === 'SPAN') span(node);
      node.childNodes.forEach(walk);
      if (node.classList?.contains('find-layer')) newline();
    }
  };
  nodes.forEach(walk);
  return text.replace(/\n+$/, '');
}

export const selectedText = (selection) => joinText(Array.from({ length: selection.rangeCount }, (_, i) => selection.getRangeAt(i).cloneContents()));

// Ctrl+A 로 고른 문서. 화면에 그려 두지 않은 쪽까지 모두 복사한다.
let whole = null;
export function selectAll(viewer) {
  const root = viewer.textRoot?.() ?? viewer.view?.root;
  if (!root) return;
  const doc = root.ownerDocument;
  if (doc !== document) doc.defaultView.focus();
  doc.getSelection().selectAllChildren(root);
  whole = viewer.copyText && viewer.pageCount ? viewer : null;
}

async function copyWhole(viewer, notify) {
  const job = (async () => {
    const pages = [];
    for (let i = 0; i < viewer.pageCount; i++) pages.push((await viewer.copyText(i).catch(() => '')).replace(/\n+$/, ''));
    return pages.join('\n');
  })();
  try {
    // 글을 모으는 동안에도 "사용자가 누른 복사"로 인정받도록 약속(Promise)째로 넘긴다
    await navigator.clipboard.write([new ClipboardItem({ 'text/plain': job.then((t) => new Blob([t], { type: 'text/plain' })) })]);
  } catch {
    await navigator.clipboard.writeText(await job);
  }
  notify('문서 전체의 글을 복사했어요.');
}

export function installCopy(notify) {
  document.addEventListener('pointerdown', () => (whole = null), true);
  document.addEventListener('keydown', (e) => {
    if (!/^(Control|Meta|Shift|a|c|A|C|ㅁ|ㅊ)$/.test(e.key)) whole = null;
  }, true);
  document.addEventListener('copy', (e) => {
    if (whole?.view && !whole.view.destroyed && !(e.target instanceof HTMLInputElement)) {
      e.preventDefault();
      copyWhole(whole, notify).catch((err) => {
        console.warn('copy', err);
        notify('복사하지 못했어요. 필요한 부분만 끌어서 골라 주세요.');
      });
      return;
    }
    const picked = window.getSelection();
    const at = picked?.anchorNode;
    const el = at?.nodeType === Node.ELEMENT_NODE ? at : at?.parentElement;
    // PDF 글자층은 자체 줄바꿈이 있어 브라우저에 맡긴다
    if (picked?.isCollapsed || !el?.closest('#doc-host') || !(el.closest('.hwp-text, .office-text') ?? el.querySelector('.hwp-text, .office-text'))) return;
    const text = selectedText(picked);
    if (!text) return;
    e.clipboardData.setData('text/plain', text);
    e.preventDefault();
  });
}

// 글자 조각이 하나하나 따로 놓인 글자층은 브라우저가 그대로 복사하면 문단이 모두 붙거나 벌어진다.
// 고른 부분을 원래 문단 모양으로 이어서 복사한다.

const paragraphOf = (el) => {
  const d = el.dataset ?? {};
  if (d.sourcePath) return `${d.sourceStoryInstance ?? ''}|${d.sourcePath}`;
  if (d.shapeId) return `${d.shapeId}|${el.style.top}`; // 파워포인트는 문단 번호가 없어 줄마다 나눈다
  return '';
};

export function selectedText(selection) {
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
  for (let i = 0; i < selection.rangeCount; i++) walk(selection.getRangeAt(i).cloneContents());
  return text.replace(/\n+$/, '');
}

export function installCopy() {
  document.addEventListener('copy', (e) => {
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

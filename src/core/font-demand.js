// 오피스 엔진은 시트를 읽을 때 칸마다 "이 글꼴에 이 글자가 필요하다"를 처음부터 다시 계산한다.
// 수십만 칸이면 그것만 10초가 넘는다. 같은 글꼴에서 이미 본 글자뿐인 칸은 건너뛴다.
const SIMPLE = /^[\x20-\x7e가-힣]*$/; // 다른 글자와 합쳐지지 않는 것만. 나머지는 원래대로 계산한다

function skipSeen(target, name, read) {
  const work = target[name];
  if (typeof work !== 'function') return;
  const seen = new Map();
  target[name] = function (...args) {
    const { text, font, plain } = read(args);
    if (!plain || typeof text !== 'string' || !SIMPLE.test(text)) return work.apply(this, args);
    let chars = seen.get(font);
    if (!chars) seen.set(font, (chars = new Set()));
    let fresh = false;
    for (const ch of text) {
      if (chars.has(ch)) continue;
      chars.add(ch);
      fresh = true;
    }
    return fresh ? work.apply(this, args) : undefined;
  };
}

export function speedUpFontDemand(workbook) {
  const demand = workbook?.fontDemand;
  if (!demand) return;
  skipSeen(demand, 'addText', ([text, font, symbols, forced]) => ({ text, font: `${font ?? ''}|${!!forced}`, plain: !symbols?.length }));
  skipSeen(demand, 'prove', ([font, text]) => ({ text, font: `${font ?? ''}`, plain: true }));
}

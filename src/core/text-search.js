// 찾기에 쓰는 글자 비교.
// 문서 엔진은 한 줄을 여러 조각으로 나눠 그리고 띄어쓰기도 제각각이라, 빈칸과 대소문자를 무시하고 비교한다.

const SKIP = /[\s­​-‍⁠﻿]/;

// 빈칸을 뺀 글과, 그 글자가 원래 글의 몇 번째였는지를 함께 돌려준다.
export function squash(text) {
  const out = [];
  const starts = [];
  const ends = [];
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (SKIP.test(ch)) continue;
    const code = text.charCodeAt(i);
    // 맥에서 만든 파일은 한글이 초성·중성·종성으로 풀려 있다
    if (code >= 0x1100 && code <= 0x1112) {
      const v = text.charCodeAt(i + 1);
      if (v >= 0x1161 && v <= 0x1175) {
        const t = text.charCodeAt(i + 2);
        const last = t >= 0x11a8 && t <= 0x11c2 ? i + 3 : i + 2;
        out.push(text.slice(i, last).normalize('NFC'));
        starts.push(i);
        ends.push(last);
        i = last - 1;
        continue;
      }
    }
    const low = ch.toLowerCase();
    out.push(low.length === 1 ? low : ch);
    starts.push(i);
    ends.push(i + 1);
  }
  return { text: out.join(''), starts, ends };
}

export const squashQuery = (q) => squash(q.normalize('NFC')).text;

export function countIn(squashed, query) {
  let n = 0;
  for (let at = squashed.indexOf(query); at >= 0; at = squashed.indexOf(query, at + query.length)) n++;
  return n;
}

// 한 번에 표시하는 최대 개수. 이보다 많으면 표시하느라 화면이 느려진다
export const MAX_RANGES = 5000;

// root 안의 글자에서 query 를 찾아 DOM Range 목록으로 돌려준다.
export function findRanges(root, query, limit = MAX_RANGES) {
  const doc = root.ownerDocument;
  const walker = doc.createTreeWalker(root, 4 /* 글자 */, {
    acceptNode: (n) => (/^(STYLE|SCRIPT|TITLE)$/.test(n.parentNode?.nodeName) ? 2 : 1),
  });
  const nodes = [];
  const offsets = [];
  let length = 0;
  const parts = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    nodes.push(n);
    offsets.push(length);
    parts.push(n.data);
    length += n.data.length;
  }
  if (!nodes.length || !query) return [];
  const { text, starts, ends } = squash(parts.join(''));
  const locate = (pos, isEnd) => {
    let lo = 0;
    let hi = nodes.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (isEnd ? offsets[mid] < pos : offsets[mid] <= pos) lo = mid;
      else hi = mid - 1;
    }
    return [nodes[lo], pos - offsets[lo]];
  };
  const ranges = [];
  for (let at = text.indexOf(query); at >= 0 && ranges.length < limit; at = text.indexOf(query, at + query.length)) {
    const range = doc.createRange();
    range.setStart(...locate(starts[at], false));
    range.setEnd(...locate(ends[at + query.length - 1], true));
    ranges.push(range);
  }
  return ranges;
}

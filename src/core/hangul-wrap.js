// 워드의 한글 줄바꿈 규칙.
// "한글 단어 잘림 허용"(w:wordWrap=0)이 꺼진 문단에서 워드는 한글 단어를 쪼개지 않고 통째로 다음 줄로 넘긴다. 붙임표 뒤만 예외다.
// 엔진은 한글을 한자처럼 아무 데서나 나누므로, 쪼개면 안 되는 조각에 표시를 달아 준다. (vite.config.js 의 FIELD_FIXES 가 부른다.)
const HANGUL = /[가-힣ᄀ-ᇿ㄰-㆏ꥠ-꥿ힰ-퟿]/;
const GAP = /[\u3000\u200b\t]/;

globalThis.docKeepWords = (runs, segments) => {
  if (globalThis.docSplitWords) return;
  let word = [];
  const close = () => {
    const text = word.map((s) => s.text).join('');
    if (HANGUL.test(text) && !GAP.test(text) && word.every((s) => runs[s.sourceRunIndex]?.keepWords)) {
      word.forEach((s, i) => {
        s.keepWord = true;
        if (i) s.joinPrev = true;
      });
    }
    word = [];
  };
  for (const s of segments) {
    const plain = 'text' in s && s.text && !s.ruby && !s.rubyGroup && !s.tateChuYoko && s.fitTextRegionIndex === undefined;
    if (!plain) {
      close();
      continue;
    }
    if (/^\s/.test(s.text)) close();
    word.push(s);
    if (/\s$/.test(s.text)) close();
  }
  close();
};

// "반각·전각 문자 폭 맞춤"(balanceSingleByteDoubleByteWidth). 한국어 워드가 저장한 문서에는 대부분 켜져 있다.
// 워드는 한글·한자 옆의 빈칸을 글자 폭의 절반으로 넓힌다. 엔진은 빈칸이 두 칸 이상 이어질 때만 그렇게 하므로 한 칸짜리에도 표시를 단다.
const WIDE = /[\u1100-\u11ff\u2e80-\u2fdf\u3001-\u318f\u31c0-\u9fff\ua960-\ua97f\uac00-\ud7ff\uf900-\ufaff\uff01-\uffef]/;
globalThis.docWideSpaces = (segments) => {
  let before = '';
  for (let i = 0; i < segments.length; i++) {
    const s = segments[i];
    if (!('text' in s) || !s.text) {
      before = '';
      continue;
    }
    const word = s.text.replace(/ +$/, '');
    if (word) before = word.at(-1);
    if (word.length === s.text.length) continue;
    let next = '';
    for (let j = i + 1; j < segments.length && 'text' in segments[j] && !next; j++) next = segments[j].text.trimStart()[0] ?? '';
    const around = before + next;
    if (WIDE.test(around)) s.wideSpace = true;
    if (HANGUL.test(around)) s.hangulSpace = true;
  }
};

// 줄 끝에서 빈칸을 좁혀 낱말 하나를 더 넣는 일은, 위의 "폭 맞춤"이 켜진 문서에서는 글자 폭이 일정한 글꼴에만 일어난다.
globalThis.docSqueezes = (compat, font) =>
  !compat.balanceSingleByteDoubleByteWidth || /courier|consolas|mono|console|typewriter|고딕체|돋움체|굴림체|바탕체|궁서체|(?:dotum|gulim|batang|gungsuh)che/i.test(font?.requestedFamily ?? '');

// 양쪽 맞춤 줄에서 워드는 낱말 사이를 조금 좁혀 한글 한 글자를 더 넣는다(워드 2013 이후 방식의 문서).
// 엔진은 "낱말 하나를 더 넣을지"로 셈하므로, 글자 단위로 나뉘는 한글은 마지막 글자를 뺀 나머지까지 이미 줄에 있는 것으로 치게 한다.
globalThis.docTightens = (segment, line) => HANGUL.test(segment.text ?? '') && line.some((s) => 'text' in s && / /.test(s.text));
globalThis.docPrefix = (segment, text) => {
  if (!segment || segment.keepWord || !HANGUL.test(text ?? '')) return '';
  return text.trimEnd().replace(/[\s\S][^\uac00-\ud7a3]*$/, '');
};

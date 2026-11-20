// 문서에 지정된 글꼴이 기기에 없을 때(특히 휴대폰) 앱에 들어 있는 한글 글꼴로 대신 보여 준다.
// 글꼴 파일은 public/fonts (scripts/copy-assets.mjs 가 만든다). 한글·한자 조각만 들어 있어서
// 영문은 기기의 기본 글꼴(명조 계열이면 serif, 아니면 sans-serif)로 그려진다.
//
// 원래 글꼴이 설치돼 있으면 그대로 쓰고, 없을 때만 대체 글꼴로 넘어가도록
// font-family 목록 "뒤에" 덧붙인다. (@font-face 로 이름을 덮어쓰면 PC 에 깔린 원본 글꼴까지 가려진다)

export const SERIF = "'Nanum Myeongjo'";
export const SANS = "'Noto Sans KR'";
const BUNDLED = new Set(['nanum myeongjo', 'noto sans kr']);

const GENERIC = new Set([
  'serif', 'sans-serif', 'monospace', 'cursive', 'fantasy', 'system-ui', 'math', 'emoji', 'fangsong',
  'ui-serif', 'ui-sans-serif', 'ui-monospace', 'ui-rounded', 'inherit', 'initial', 'unset', 'revert',
]);
const MONO = /mono|courier|consolas|menlo|monaco|lucida console|d2coding|fixedsys/i;
const SANS_HINT = /sans|gothic|고딕|돋움|굴림|dotum|gulim|맑은|malgun|pretendard|arial|helvetica|calibri|verdana|tahoma|segoe|roboto|나눔바른|헤드라인|headline/i;
const SERIF_HINT = /serif|바탕|명조|궁서|batang|myeong|myung|gungsuh|mincho|song|times|georgia|garamond|palatino|cambria|antiqua|century|bodoni|didot|baskerville/i;
// 한글 글꼴로 보이는 이름 (워드는 "영문 글꼴, 한글 글꼴" 순서로 적는다)
const KOREAN_NAME = /[가-힣]|batang|gulim|dotum|gungsuh|malgun|myeong|myung|hcr |^hy|nanum|kopub|apple ?sd|applemyungjo|noto (sans|serif) (kr|cjk)|source han|pretendard|spoqa/i;

/** 'serif' | 'sans' | 'mono' */
export function fontKind(name) {
  const n = String(name ?? '');
  if (MONO.test(n)) return 'mono';
  if (SANS_HINT.test(n)) return 'sans';
  if (SERIF_HINT.test(n)) return 'serif';
  return 'sans';
}

// font-family 값을 쉼표로 나눈다 (따옴표·괄호 안의 쉼표는 무시).
function splitFamilies(value) {
  const out = [];
  let cur = '';
  let quote = '';
  let depth = 0;
  for (const ch of value) {
    if (quote) {
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
      continue;
    }
    cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

const unquote = (s) => s.replace(/^(['"])(.*)\1$/, '$2').trim();
const isGeneric = (s) => GENERIC.has(unquote(s).toLowerCase());

/**
 * 원래 목록은 그대로 두고, 맨 뒤에 한글용 대체 글꼴과 기본 계열을 붙인다.
 * vars: 값 안의 var(--x) 를 풀어 볼 때 쓰는 사용자 정의 속성 값
 */
export function withFallback(value, vars = {}) {
  if (!value) return value;
  const expanded = value.replace(/var\(\s*(--[\w-]+)\s*(?:,([^)]*))?\)/g, (_, n, def) => vars[n] ?? def ?? '');
  const names = splitFamilies(expanded).map(unquote);
  if (!names.length || names.some((n) => BUNDLED.has(n.toLowerCase()))) return value;

  const named = names.filter((n) => !GENERIC.has(n.toLowerCase()));
  const korean = named.find((n) => KOREAN_NAME.test(n));
  const bundled = korean && fontKind(korean) === 'serif' ? SERIF : SANS;

  const parts = splitFamilies(value);
  const generics = parts.filter(isGeneric);
  let tail = generics;
  if (!tail.length) {
    const latin = named.length ? fontKind(named[0]) : 'sans';
    tail = [latin === 'serif' ? 'serif' : latin === 'mono' ? 'monospace' : 'sans-serif'];
  }
  return [...parts.filter((p) => !isGeneric(p)), bundled, ...tail].join(', ');
}

function eachStyleRule(rules, fn) {
  for (const rule of rules ?? []) {
    if (rule.cssRules) eachStyleRule(rule.cssRules, fn);
    // @font-face 의 font-family 는 "이름 정의"라서 건드리면 안 된다.
    if (rule.selectorText && rule.style) fn(rule.style);
  }
}

/** 렌더러가 만든 HTML/SVG 안의 글꼴 지정(스타일시트, style 속성, SVG font-family 속성)을 고친다. */
export function patchFonts(root) {
  const sheets = [...root.querySelectorAll('style')].map((s) => {
    try {
      return s.sheet?.cssRules;
    } catch {
      return null;
    }
  });
  // docx-preview 는 테마 글꼴을 --docx-...-font 변수로 넘긴다.
  const vars = {};
  for (const rules of sheets) {
    eachStyleRule(rules, (st) => {
      for (let i = 0; i < st.length; i++) {
        if (st[i].startsWith('--')) vars[st[i]] = st.getPropertyValue(st[i]).trim();
      }
    });
  }
  for (const rules of sheets) {
    eachStyleRule(rules, (st) => {
      if (st.fontFamily) st.fontFamily = withFallback(st.fontFamily, vars);
    });
  }
  for (const el of root.querySelectorAll('[style*="font-family"]')) {
    el.style.fontFamily = withFallback(el.style.fontFamily, vars);
  }
  for (const el of root.querySelectorAll('[font-family]')) {
    el.setAttribute('font-family', withFallback(el.getAttribute('font-family'), vars));
  }
}

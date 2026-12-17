// PC 에 깔려 있는데도 브라우저가 이름으로 못 찾는 글꼴을 찾아 연결한다.
//
// 윈도우용 크롬/일렉트론은 글꼴 이름 끝의 굵기 표시(M, B, Medium, Light …)를 떼고 묶어서 관리한다.
// 그래서 "HY헤드라인M"은 "HYHeadLine" 이라는 이름으로만 잡히고, 문서에 적힌 이름으로 쓰면
// 설치된 글꼴인데도 엉뚱한 기본 글꼴로 바뀐다. @font-face 의 local() 은 전체 이름으로 찾으므로
// 문서에 적힌 이름 그대로 별명을 만들어 준다. 깔려 있지 않으면 아무 일도 하지 않는다.

const HY = {
  HY헤드라인M: 'HYHeadLine-Medium', HY그래픽M: 'HYGraphic-Medium', HY궁서B: 'HYGungSo-Bold', HY견고딕: 'HYGothic-Extra',
  HY중고딕: 'HYGothic-Medium', HY견명조: 'HYMyeongJo-Extra', HY신명조: 'HYSinMyeongJo-Medium', HY목각파임B: 'HYPMokGak-Bold',
  HY엽서L: 'HYPost-Light', HY엽서M: 'HYPost-Medium', HY얕은샘물M: 'HYShortSamul-Medium', HY울릉도M: 'HYUlreungdo-Medium',
  HY울릉도B: 'HYUlreungdo-Bold', HY수평선M: 'HYHorizon-Medium', HY수평선B: 'HYHorizon-Bold', HY동녘M: 'HYDongNyuk-Medium',
  HY동녘B: 'HYDongNyuk-Bold', HY태백B: 'HYTaeBaek-Bold', HY크리스탈M: 'HYCrystal-Medium', HY나무M: 'HYNamu-Medium',
  HY나무B: 'HYNamu-Bold', HY나무L: 'HYNamu-Light', HY강B: 'HYKang-Bold', HY강M: 'HYKang-Medium', HY산B: 'HYSan-Bold',
  HY바다L: 'HYBada-Light', HY바다M: 'HYBada-Medium', HY백송B: 'HYBaekSong-Bold', HY센스L: 'HYSense-Light',
  휴먼옛체: 'Yet R', 휴먼편지체: 'Pyunji R', 휴먼아미체: 'Ami R', 휴먼매직체: 'Magic R', 휴먼둥근헤드라인: 'Headline R',
  휴먼엑스포: 'Expo M', 휴먼모음T: 'MoeumT R',
};
const WEIGHTED = {
  Pretendard: ['Thin', 'ExtraLight', 'Light', 'Medium', 'SemiBold', 'ExtraBold', 'Black'],
  'Pretendard Variable': ['Thin', 'ExtraLight', 'Light', 'Medium', 'SemiBold', 'ExtraBold', 'Black'],
  'Noto Sans KR': ['Thin', 'DemiLight', 'Light', 'Medium', 'SemiBold', 'ExtraBold', 'Black'],
  'Noto Sans CJK KR': ['Thin', 'DemiLight', 'Light', 'Medium', 'Black'],
  '본고딕 KR': ['ExtraLight', 'Light', 'Normal', 'Medium', 'Heavy'],
  '나눔스퀘어': ['Light', 'ExtraBold'], NanumSquare: ['Light', 'ExtraBold'],
  '나눔스퀘어 네오': ['Light', 'ExtraBold', 'Heavy'], '나눔스퀘어_ac': ['Light', 'ExtraBold'],
  '나눔고딕': ['Light', 'ExtraBold'], NanumGothic: ['Light', 'ExtraBold'], '나눔명조': ['ExtraBold'], NanumMyeongjo: ['ExtraBold'],
  '나눔바른고딕': ['Light', 'UltraLight'], NanumBarunGothic: ['Light', 'UltraLight'],
  'KoPub돋움체': ['Light', 'Medium', 'Bold'], 'KoPub바탕체': ['Light', 'Medium', 'Bold'],
  'KoPubWorld돋움체': ['Light', 'Medium', 'Bold'], 'KoPubWorld바탕체': ['Light', 'Medium', 'Bold'],
  'KoPubWorldDotum': ['Light', 'Medium', 'Bold'], 'KoPubWorldBatang': ['Light', 'Medium', 'Bold'],
  'G마켓 산스': ['Light', 'Medium', 'Bold'], 'G마켓 산스 TTF': ['Light', 'Medium', 'Bold'],
  'Gmarket Sans': ['Light', 'Medium', 'Bold'], 'Gmarket Sans TTF': ['Light', 'Medium', 'Bold'],
  '에스코어 드림': ['1 Thin', '2 ExtraLight', '3 Light', '4 Regular', '5 Medium', '6 Bold', '7 ExtraBold', '8 Heavy', '9 Black'],
  'S-Core Dream': ['1 Thin', '2 ExtraLight', '3 Light', '4 Regular', '5 Medium', '6 Bold', '7 ExtraBold', '8 Heavy', '9 Black'],
  '맑은 고딕': ['Semilight'], 'Malgun Gothic': ['Semilight'],
  'Segoe UI': ['Light', 'Semilight', 'Semibold', 'Black'], Calibri: ['Light'], Arial: ['Black', 'Narrow'],
  Montserrat: ['Thin', 'ExtraLight', 'Light', 'Medium', 'SemiBold', 'ExtraBold', 'Black'],
  Roboto: ['Thin', 'Light', 'Medium', 'Black'], 'Open Sans': ['Light', 'SemiBold', 'ExtraBold'],
  'Franklin Gothic': ['Book', 'Medium', 'Demi', 'Heavy'], 'Gill Sans MT': ['Condensed'], Rockwell: ['Extra Bold', 'Condensed'],
};

const checked = new Map(); // 이름 → 확인 작업
let ctx = null;

// 이름만으로 이미 찾아지는 글꼴이면 건드리지 않는다. (굵은 글꼴까지 제대로 묶여 있으므로)
function resolvable(name) {
  ctx ??= document.createElement('canvas').getContext('2d');
  const width = (family) => {
    ctx.font = `40px ${family}`;
    return ctx.measureText('가나다라마 뷁 AWMil1234 ,.').width;
  };
  return ['monospace', 'serif'].some((g) => width(`"${name}", ${g}`) !== width(g));
}

const escape = (s) => s.replace(/["\\]/g, '\\$&');

function connect(name, fullNames) {
  const key = name.toLowerCase();
  if (!checked.has(key)) {
    checked.set(
      key,
      (async () => {
        if (resolvable(name)) return;
        try {
          const face = new FontFace(name, fullNames.map((n) => `local("${escape(n)}")`).join(', '));
          await face.load();
          document.fonts.add(face);
        } catch {
          // 깔려 있지 않은 글꼴 → 대체 글꼴로 넘어간다
        }
      })(),
    );
  }
  return checked.get(key);
}

/** 이 이름들로 문서를 그리기 전에, 설치된 글꼴이 있으면 연결해 둔다. */
export function connectLocalFonts(names) {
  return Promise.all([...new Set(names)].filter(Boolean).map((n) => connect(n, [n, ...(HY[n] ? [HY[n]] : [])])));
}

let known = null;
/** 문서에 자주 쓰이는 이름을 미리 확인한다. 앱이 켜져 있는 동안 한 번만 한다. */
export function connectKnownFonts() {
  return (known ??= (async () => {
    if (typeof FontFace === 'undefined' || !document.fonts) return;
    const jobs = [];
    for (const [ko, en] of Object.entries(HY)) jobs.push(connect(ko, [ko, en]), connect(en, [en, ko]));
    for (const [family, weights] of Object.entries(WEIGHTED)) {
      for (const w of weights) jobs.push(connect(`${family} ${w}`, [`${family} ${w}`]));
    }
    // 글꼴 검색이 멈춰도 문서는 열려야 한다
    await Promise.race([Promise.all(jobs), new Promise((r) => setTimeout(r, 1500))]);
  })());
}

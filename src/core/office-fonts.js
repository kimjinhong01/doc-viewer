// 오피스 문서에 지정된 글꼴이 기기에 없을 때 앱에 든 무료 한글 글꼴로 대신한다.
// 기기에 깔린 글꼴은 엔진이 먼저 쓰므로 여기 있는 대체는 "없을 때만" 적용되고,
// 글자 범위별 조각 중 그 문서에 실제로 나온 글자 조각만 내려받는다.
import { fontCss, officeFontSubstitutions } from '@silurus/ooxml/docx';

const SERIF = [
  '바탕', 'Batang', '바탕체', 'BatangChe', '궁서', 'Gungsuh', '궁서체', 'GungsuhChe', '새바탕', 'New Batang',
  '함초롬바탕', 'HCR Batang', '함초롬바탕 확장', '한컴바탕', 'HCR Batang Ext', '한양신명조', 'HY신명조', 'HYSinMyeongJo-Medium',
  'HY견명조', 'HYMyeongJo-Extra', 'HY궁서B', 'HYGungSo-Bold', 'HY중명조', '휴먼명조', '신명 신명조', '신명조', '명조',
  '나눔명조', 'NanumMyeongjo', 'Nanum Myeongjo', 'KoPub바탕체', 'KoPubBatang', 'KoPubWorld바탕체', 'AppleMyungjo',
  '휴먼옛체', '본명조', 'Noto Serif KR', 'Noto Serif CJK KR', 'Source Han Serif K', 'SM신명조', '산돌명조',
];
const SANS = [
  '맑은 고딕', 'Malgun Gothic', '맑은 고딕 Semilight', 'Malgun Gothic Semilight', '돋움', 'Dotum', '돋움체', 'DotumChe',
  '굴림', 'Gulim', '굴림체', 'GulimChe', '새굴림', 'New Gulim', '함초롬돋움', 'HCR Dotum', '함초롬돋움 확장', '한컴돋움',
  '한컴 고딕', 'Hancom Gothic', '한컴산뜻돋움', 'HY견고딕', 'HYGothic-Extra', 'HY중고딕', 'HYGothic-Medium',
  'HY헤드라인M', 'HYHeadLine-Medium', 'HY그래픽M', 'HYGraphic-Medium', 'HY울릉도M', '휴먼고딕', '휴먼둥근헤드라인',
  '휴먼엑스포', '휴먼모음T', '휴먼아미체', '휴먼매직체', '휴먼편지체', '중고딕', '태고딕', '윤고딕',
  '나눔고딕', 'NanumGothic', 'Nanum Gothic', '나눔바른고딕', 'NanumBarunGothic', '나눔스퀘어', 'NanumSquare',
  'KoPub돋움체', 'KoPubDotum', 'KoPubWorld돋움체', 'Pretendard', 'Spoqa Han Sans', 'Spoqa Han Sans Neo',
  'Apple SD Gothic Neo', 'AppleGothic', '본고딕', 'Noto Sans KR', 'Noto Sans CJK KR', 'Source Han Sans K',
  'S-Core Dream', '에스코어 드림', 'G마켓 산스', 'Gmarket Sans', '서울남산체', '서울한강체',
];

let sources = null;

export function officeFonts() {
  sources ??= [
    fontCss({
      url: new URL('./fonts/fonts.css', document.baseURI).href,
      credentials: 'same-origin',
      substitutions: [
        ...officeFontSubstitutions,
        ...SERIF.filter((f) => f !== 'Nanum Myeongjo').map((f) => ({ for: f, use: 'Nanum Myeongjo' })),
        ...SANS.filter((f) => f !== 'Noto Sans KR').map((f) => ({ for: f, use: 'Noto Sans KR' })),
      ],
    }),
  ];
  return sources;
}

import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';

// 배포본에만 적용하는 보안 정책: 문서 안의 스크립트가 실행되지 않게 막는다.
// 안드로이드 앱(--mode android)은 오래된 WebView 에서 Capacitor 가 인라인 스크립트로
// 브리지를 넣으므로 그 경우만 inline 을 허용한다.
const csp = (android) => [
  "default-src 'self'",
  `script-src 'self' 'wasm-unsafe-eval'${android ? " 'unsafe-inline'" : ''}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data: blob:",
  "media-src 'self' data: blob:",
  "worker-src 'self' blob:",
  // 안드로이드 앱은 새 버전이 있는지 GitHub 릴리스 정보를 확인한다.
  `connect-src 'self' data: blob:${android ? ' https://api.github.com' : ''}`,
  "object-src 'none'",
  "frame-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join('; ');

const cspPlugin = (android) => ({
  name: 'doc-viewer-csp',
  apply: 'build',
  transformIndexHtml(html) {
    return html.replace(
      '<meta charset="UTF-8" />',
      `<meta charset="UTF-8" />\n    <meta http-equiv="Content-Security-Policy" content="${csp(android)}" />`,
    );
  },
});

// 워드는 머리말·꼬리말을 언제나 본문 뒤에 그리는데, 오피스 엔진은 꼬리말을 본문 위에 그린다.
// 그래서 꼬리말에 쪽 배경 도형이 있는 문서는 본문이 통째로 가려진다. 그리는 순서를 바로잡는다.
// 엔진을 올린 뒤 이 줄을 못 찾으면 빌드를 멈춰서 다시 확인하게 한다.
const FOOTER_ROOTS = '...T?.blocks.map(e1=>({layer:"footer",node:e1,coordinateSpace:v}))??[]';
const HEADER_ROOTS = '...w?.blocks.map(e1=>({layer:"header",node:e1,coordinateSpace:v}))??[],...ae.slice(se)]';
const ENGINE_FIXES = [
  [`...ce.slice(ue),${FOOTER_ROOTS}]`, '...ce.slice(ue)]'],
  [HEADER_ROOTS, HEADER_ROOTS.replace('...ae.slice(se)]', `${FOOTER_ROOTS},...ae.slice(se)]`)],
  // 단 구분선은 본문과 함께 그려져야 하므로 꼬리말 다음으로 민다.
  ['e1.sourceLayer!=="behindText"&&e1.sourceLayer!=="header")', 'e1.sourceLayer!=="behindText"&&e1.sourceLayer!=="header"&&e1.sourceLayer!=="footer")'],
  // 머리말이 길어 본문이 내려간 쪽에서는 "여백 기준" 개체도 워드처럼 함께 내려가야 한다.
  ['return Object.freeze({pageIndex:e1.flow.pageIndex,columnIndex:e1.flow.columnIndex,flowDomainId:', 'return Object.freeze({bodyTopPt:e1.flow.pageContentStartBlockPt,bodyEndPt:e1.flow.pageContentEndBlockPt,pageIndex:e1.flow.pageIndex,columnIndex:e1.flow.columnIndex,flowDomainId:'],
  ['t1.marginTop=we(r.marginTop),t1.marginBottom=we(r.marginBottom),', 't1.marginTop=n.bodyTopPt??we(r.marginTop),t1.marginBottom=n.bodyEndPt===void 0?we(r.marginBottom):Math.max(0,r.pageHeight-n.bodyEndPt),'],
  ['s=t1.location.section.geometry,c=we(s.marginTop),l=we(s.marginBottom),u=Object.freeze({page:', 's=t1.location.section.geometry,c=t1.location.bodyTopPt??we(s.marginTop),l=t1.location.bodyEndPt===void 0?we(s.marginBottom):Math.max(0,s.pageHeight-t1.location.bodyEndPt),u=Object.freeze({page:'],
];
// 쪽 번호 필드: "04" 같은 숫자 모양과, 쪽마다 바뀌는 장 제목(src/core/docx-styleref.js)을 넣는다.
const FIELD_FIXES = [
  ['if(e.fieldType==="page")return Rt(t.displayPageNumber??t.pageIndex+1,', 'if(e.fieldType==="page")return globalThis.docField?.(e.instruction,t.pageIndex,t.displayPageNumber??t.pageIndex+1)??Rt(t.displayPageNumber??t.pageIndex+1,'],
  ['if(e.fieldType==="numPages"){let n=rn(e.instruction)??"decimal";return Rt(', 'if(e.fieldType==="numPages"){let n=rn(e.instruction)??"decimal";return globalThis.docField?.(e.instruction,t.pageIndex,t.totalPages)??Rt('],
  // 한글 단어를 쪼개지 않는 문단(src/core/hangul-wrap.js): 표시가 달린 조각은 영어 단어처럼 다룬다.
  ['...f?.length?{noBreakRanges:Object.freeze(f)}:{},', '...f?.length?{noBreakRanges:Object.freeze(f)}:{},...g.wordWrap===!1?{}:{keepWords:!0},'],
  ['function km(e,t,n){nh(e,n);', 'function km(e,t,n){nh(e,n);globalThis.docKeepWords?.(e,n);'],
  ['u=e=>e==="AL"||e==="HL"||e==="NU";', 'kw=a.some(e=>e.keepWord),u=e=>e==="AL"||e==="HL"||e==="NU"||kw&&(e==="H2"||e==="H3");'],
  ['&&vu(e.text)){d=0;', '&&!e.keepWord&&vu(e.text)){d=0;'],
  ['else if(vu(r)){let e=[...r]', 'else if(!t.keepWord&&vu(r)){let e=[...r]'],
  ['n=vu(t.text),r=0,a=!1', 'n=!t.keepWord&&vu(t.text),r=0,a=!1'],
  ['else if(vu(m.text)&&m.seaBreaks', 'else if(!m.keepWord&&vu(m.text)&&m.seaBreaks'],
  ['||!vu(s.text))&&(n.queue', '||s.keepWord||!vu(s.text))&&(n.queue'],
  ['!a)continue;if(!vu(a)){', '!a)continue;if(!vu(a)||s.some(e=>e.segment.keepWord)){'],
  // 한글 옆 빈칸의 폭(src/core/hangul-wrap.js)
  ['if(Gf(t).balanceSingleByteDoubleByteWidth){let e=', 'if(Gf(t).balanceSingleByteDoubleByteWidth){globalThis.docWideSpaces?.(n);let e='],
  ['o=()=>{if(ai(a))for(let e of i){', 'o=()=>{if(ai(a)||i.some(e=>e.wideSpace))for(let e of i){'],
  ['Se=r.characterSpacingControl==="compressPunctuation"&&', 'Se=r.characterSpacingControl==="compressPunctuation"&&globalThis.docSqueezes(Gf(r),W?.font)&&'],
  ['Ce=di(Gf(r),r.characterSpacingControl)&&', 'Ce=di(Gf(r),r.characterSpacingControl)&&globalThis.docSqueezes(Gf(r),W?.font)&&'],
  ['if(!P&&n.currentLine.length>0&&f_(e)&&(hd(e,C)>0||', 'if(!P&&n.currentLine.length>0&&f_(e)&&(globalThis.docTightens(C,n.currentLine)||hd(e,C)>0||'],
  ['if(e.justifiedCompressionAdmissionOnly!==!0)return ri({overflow:o', 'let c=globalThis.docPrefix(t,n);c&&(i=hh([v_(e,{...t,...sd,text:c,...Td(t,0,c.length),measuredWidth:e.strAdvance(t,c)})],i,!1));if(e.justifiedCompressionAdmissionOnly!==!0)return ri({overflow:o'],
  ['l=n.visibleWidthPx-e.availW(),u=l>0?ri(', 'l=n.visibleWidthPx-e.availW();let c=l>0&&globalThis.docPrefix(i[0],i[0].text);c&&(t=hh([v_(e,{...i[0],...sd,text:c,...Td(i[0],0,c.length),measuredWidth:e.strAdvance(i[0],c)})],t,!1)),u=l>0?ri('],
  ['&&t.justifiedInterwordCompression}', '&&t.justifiedInterwordCompression&&!t.balanceSingleByteDoubleByteWidth}'],
  ['t.kerning??"none"].join("|");(i.canvas', 't.kerning??"none",t.hangulSpace].join("|");(i.canvas'],
  ['l=n.shape({...tl(i,"一"),', 'l=n.shape({...tl(i,t.hangulSpace?"가":"一"),'],
];
// 슬라이드의 한글 줄바꿈: "낱말 유지"(src/core/pptx-fixups.js 가 eaLnBrk 로 바꿔 적는다)면 빈칸에서만 넘긴다.
const SLIDE_FIXES = [
  ['let w=i.eastAsianLineBreak!==!1,', 'let w=!0,hk=i.eastAsianLineBreak===!0,HG=/[\\u1100-\\u11ff\\u3130-\\u318f\\uac00-\\ud7a3]/,HX=/[\\s\\-\\u2013\\u2014\\u200b\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}]/u,HJ=(t,n)=>{let a=[...t].at(-1)??"",b=[...n][0]??"";return(HG.test(a)||HG.test(b))&&!HX.test(a)&&!/[\\s\\u200b\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}]/u.test(b)},'],
  ['if(t.type==="tab")return!1;if(m(t)||m(n)||y.has(e)', 'if(t.type==="tab")return!1;if(hk&&t.type==="text"&&n.type==="text"&&HJ(t.text,n.text))return!1;if(m(t)||m(n)||y.has(e)'],
];
// 차트의 세로축 눈금: 글자가 겹칠 만큼 촘촘하면 오피스처럼 간격을 넓힌다.
const CHART_FIXES = [
  ['let f=c??d;c==null&&ca(l,u,f)>512', 'let f=c??d;if(c==null&&e.axisLenPt>0&&(o==null||s==null)){let Z=e.labelPt||10,W=e.axisOrientation==="horizontal"?(String(Math.round(Math.max(Math.abs(l),Math.abs(u)))).length*.65+1)*Z:1.5*Z;for(let k=0;k<12&&(u-l)/f>1.01&&e.axisLenPt/((u-l)/f)<W;k++){f=ia(f*1.01);o==null&&(l=Math.floor(r/f+1e-9)*f);s==null&&(u=Math.ceil(i/f-1e-9)*f)}}c==null&&ca(l,u,f)>512'],
  ['axisLenPt:r,axisOrientation:a,', 'axisLenPt:r,labelPt:e.valAxisFontSizeHpt/100,axisOrientation:a,'],
];
// 차트 범례: 상자가 조금 모자라면 마지막 항목을 버리지 말고 줄 간격을 좁힌다.
const LEGEND_FIXES = [
  ['O=D.map((e,t)=>e.length*x[t]+4),k=0,j=0;', 'O=(q=>{let s=q.reduce((a,b)=>a+b,0);return s>a&&s<a*1.5?q.map(v=>v*a/s*.9999):q})(D.map((e,t)=>e.length*x[t]+Math.min(4,x[t]*.35))),k=0,j=0;'],
];
// 엑셀: 칸에 안 들어가는 숫자를 자르지 말고 #### 로 보여 주고, 열을 미리 넓힐 때 쓸 변환 함수를 꺼내 둔다.
const NUMBER_FIXES = [
  // 회계 서식의 "* " 는 칸이 찰 때까지 되풀이한다. 자리를 표시(\u2060)해 두었다가 그릴 때 늘린다.
  ['else if(c==="*")u(e[d+1]??""),d+=2;', 'else if(c==="*")u((e[d+1]??"")+"\\u2060"),d+=2;'],
  ['function D(t,n,i,a=!1,o,s=e()){', 'function D(...t){let n=D0(...t),r=n.text?.indexOf("\\u2060")??-1;return r<0?n:{...n,text:n.text.replace(/\\u2060/g,""),star:r}}function D0(t,n,i,a=!1,o,s=e()){'],
  [
    'function W(t,n,r,i=e()){if(t.value.type!=="number"||!n.general||r(n.text))return n;',
    'globalThis.docFormatCell=D;function W(t,n,r,i=e()){if(t.value.type!=="number")return n;if(r(n.text)){if(!(n.star>0))return n;let e=n.text.slice(0,n.star),t=n.text.slice(n.star),i=e.slice(-1),a=0,o=500;for(;a<o;){let n=a+o+1>>1;r(e+i.repeat(n)+t)?a=n:o=n-1}return{...n,text:e+i.repeat(a)+t}}if(!n.general)return{...n,fill:!0};',
  ],
];
const FIXES = { 'number-format': NUMBER_FIXES, 'plot-area-frame': CHART_FIXES, 'renderer-D0BxVZ_N': LEGEND_FIXES, 'document-pull-client': ENGINE_FIXES, 'document-content': FIELD_FIXES, 'stacked-glyphs': SLIDE_FIXES };
const officeLayerPlugin = () => {
  const patched = new Set();
  return {
    name: 'office-footer-behind-body',
    enforce: 'pre',
    transform(code, id) {
      const part = /@silurus\/ooxml\/dist\/(document-pull-client|document-content|stacked-glyphs|plot-area-frame|renderer-D0BxVZ_N|number-format)/.exec(id)?.[1];
      if (!part) return null;
      for (const [from, to] of FIXES[part]) {
        if (code.split(from).length !== 2) this.error('@silurus/ooxml 이 바뀌었어요. vite.config.js 의 ENGINE_FIXES 를 확인하세요.');
        code = code.replace(from, () => to);
      }
      patched.add(part);
      return { code, map: null };
    },
    buildEnd(err) {
      if (!err && this.environment?.mode === 'build' && patched.size < 6) this.error('@silurus/ooxml 의 쪽 조립 코드를 찾지 못했어요. vite.config.js 의 officeLayerPlugin 을 확인하세요.');
    },
  };
};

// 바탕화면 PWA 에서 "연결 프로그램"으로 열 수 있는 형식
const FILE_TYPES = {
  'application/x-hwp': ['.hwp', '.hwt'],
  'application/hwp+zip': ['.hwpx'],
  'application/pdf': ['.pdf'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
  'application/msword': ['.doc'],
  'application/vnd.oasis.opendocument.text': ['.odt'],
  'application/rtf': ['.rtf'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
  'application/vnd.ms-excel.sheet.macroEnabled.12': ['.xlsm'],
  'application/vnd.ms-excel.sheet.binary.macroEnabled.12': ['.xlsb'],
  'application/vnd.ms-excel': ['.xls'],
  'application/vnd.oasis.opendocument.spreadsheet': ['.ods'],
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['.pptx'],
  'application/vnd.openxmlformats-officedocument.presentationml.slideshow': ['.ppsx'],
  'application/vnd.ms-powerpoint': ['.ppt', '.pps'],
  'application/vnd.oasis.opendocument.presentation': ['.odp'],
  'text/csv': ['.csv'],
  'text/plain': ['.txt', '.log'],
  'text/markdown': ['.md'],
  'text/html': ['.html', '.htm'],
  'application/x-ipynb+json': ['.ipynb'],
  'application/epub+zip': ['.epub'],
  'message/rfc822': ['.eml'],
  'application/vnd.ms-outlook': ['.msg'],
  'application/zip': ['.zip'],
  'application/x-7z-compressed': ['.7z'],
  'application/vnd.rar': ['.rar'],
  'application/x-tar': ['.tar'],
  'application/gzip': ['.gz', '.tgz'],
  'application/vnd.comicbook+zip': ['.cbz'],
  'image/vnd.dxf': ['.dxf'],
  'model/stl': ['.stl'],
  'model/obj': ['.obj'],
  'model/gltf-binary': ['.glb'],
  'model/3mf': ['.3mf'],
  'font/ttf': ['.ttf'],
  'font/otf': ['.otf'],
  'image/jpeg': ['.jpg', '.jpeg'],
  'image/png': ['.png'],
  'image/gif': ['.gif'],
  'image/webp': ['.webp'],
  'image/heic': ['.heic', '.heif'],
  'image/tiff': ['.tif', '.tiff'],
  'image/vnd.adobe.photoshop': ['.psd'],
};

export default defineConfig(({ mode }) => ({
  base: './',
  define: { __APP_VERSION__: JSON.stringify(JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')).version) },
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 5000,
    assetsInlineLimit: 0,
  },
  worker: { format: 'es' },
  resolve: {
    alias: [{ find: /^crypto$/, replacement: fileURLToPath(new URL('./src/core/node-crypto-shim.js', import.meta.url)) }],
  },
  optimizeDeps: {
    // WASM·워커 파일을 import.meta.url 로 찾는 패키지는 미리 묶으면 경로가 깨진다.
    exclude: ['7z-wasm', '@rhwp/core', '@silurus/ooxml', '@silurus/ooxml-legacy-office', '@silurus/ooxml-opendocument', '@discourse/heic'],
  },
  server: {
    port: 5178,
    strictPort: true,
    // 빌드 결과나 시험 파일이 바뀔 때 개발 서버가 새로고침되거나 꺼지지 않게
    watch: { ignored: ['**/test-samples/**', '**/dist/**', '**/release/**', '**/android/**', '**/public/fonts/**'] },
  },
  plugins: [
    officeLayerPlugin(),
    cspPlugin(mode === 'android'),
    // 안드로이드 앱은 파일이 앱 안에 들어 있으므로 오프라인 캐시(서비스 워커)가 필요 없다.
    mode !== 'android' &&
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.js',
      injectRegister: false,
      showMaximumFileSizeToCacheInBytesWarning: true, // 아래 한도를 넘는 파일은 오류가 아니라 일부러 빼는 것
      manifestFilename: 'manifest.webmanifest',
      injectManifest: {
        globPatterns: ['**/*.{js,mjs,css,html,svg,png}', 'licenses.txt'],
        globIgnores: ['pdfjs/**', '**/*.wasm'],
        // 큰 엔진은 미리 받지 않고, 그 형식을 처음 열 때 받아서 보관한다 (src/sw.js).
        maximumFileSizeToCacheInBytes: 600 * 1024,
      },
      manifest: {
        id: './',
        name: '문서 뷰어',
        short_name: '문서 뷰어',
        description: '광고 없이 어떤 파일이든 보는 뷰어 — 한글, PDF, 워드, 엑셀, 파워포인트, 사진, 압축 파일, 메일, 전자책, 도면, 3D',
        lang: 'ko',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#eceef2',
        theme_color: '#ffffff',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        file_handlers: [{ action: './', accept: FILE_TYPES }],
        launch_handler: { client_mode: 'focus-existing' },
        share_target: {
          action: './share-target',
          method: 'POST',
          enctype: 'multipart/form-data',
          params: { files: [{ name: 'file', accept: ['*/*'] }] },
        },
      },
    }),
  ],
}));

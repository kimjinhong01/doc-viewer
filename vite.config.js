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
];
const officeLayerPlugin = () => {
  let patched = false;
  return {
    name: 'office-footer-behind-body',
    enforce: 'pre',
    transform(code, id) {
      if (!id.includes('@silurus/ooxml/dist/document-pull-client')) return null;
      for (const [from, to] of ENGINE_FIXES) {
        if (code.split(from).length !== 2) this.error('@silurus/ooxml 이 바뀌었어요. vite.config.js 의 ENGINE_FIXES 를 확인하세요.');
        code = code.replace(from, () => to);
      }
      patched = true;
      return { code, map: null };
    },
    buildEnd(err) {
      if (!err && this.environment?.mode === 'build' && !patched) this.error('@silurus/ooxml 의 쪽 조립 코드를 찾지 못했어요. vite.config.js 의 officeLayerPlugin 을 확인하세요.');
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

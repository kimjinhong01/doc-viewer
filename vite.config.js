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

// 바탕화면 PWA 에서 "연결 프로그램"으로 열 수 있는 형식
const FILE_TYPES = {
  'application/x-hwp': ['.hwp', '.hwt'],
  'application/hwp+zip': ['.hwpx'],
  'application/pdf': ['.pdf'],
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': ['.docx'],
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx'],
  'application/vnd.ms-excel': ['.xls'],
  'application/vnd.openxmlformats-officedocument.presentationml.presentation': ['.pptx'],
  'text/csv': ['.csv'],
  'text/plain': ['.txt', '.log', '.md'],
};

export default defineConfig(({ mode }) => ({
  base: './',
  build: {
    target: 'es2022',
    chunkSizeWarningLimit: 5000,
    assetsInlineLimit: 0,
  },
  optimizeDeps: {
    exclude: ['@rhwp/core'],
  },
  server: {
    port: 5178,
    strictPort: true,
  },
  plugins: [
    cspPlugin(mode === 'android'),
    // 안드로이드 앱은 파일이 앱 안에 들어 있으므로 오프라인 캐시(서비스 워커)가 필요 없다.
    mode !== 'android' &&
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.js',
      injectRegister: false,
      manifestFilename: 'manifest.webmanifest',
      injectManifest: {
        globPatterns: ['**/*.{js,mjs,css,html,svg,png}'],
        globIgnores: ['pdfjs/**', '**/*.wasm'],
        maximumFileSizeToCacheInBytes: 8 * 1024 * 1024,
      },
      manifest: {
        id: './',
        name: '문서 뷰어',
        short_name: '문서 뷰어',
        description: '광고 없는 문서 뷰어 — 한글, PDF, 워드, 엑셀, 파워포인트, 이미지, 텍스트',
        lang: 'ko',
        start_url: './',
        scope: './',
        display: 'standalone',
        background_color: '#14171d',
        theme_color: '#1f2430',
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

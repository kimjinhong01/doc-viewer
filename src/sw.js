// 오프라인 사용 + 안드로이드 "공유하기"로 파일 받기
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';

self.skipWaiting();
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// 큰 파일(한글 엔진 WASM, PDF 글꼴/CMap, 문서용 대체 글꼴)은 처음 쓸 때 받아서 보관한다.
registerRoute(
  ({ url, request }) =>
    request.method === 'GET' &&
    url.origin === self.location.origin &&
    (url.pathname.endsWith('.wasm') || url.pathname.includes('/pdfjs/') || url.pathname.includes('/fonts/files/')),
  new CacheFirst({ cacheName: 'doc-viewer-large' }),
);

// share_target: 다른 앱에서 공유한 파일을 캐시에 잠깐 넣고 앱으로 넘긴다.
self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'POST' || !url.pathname.endsWith('/share-target')) return;
  event.respondWith(
    (async () => {
      try {
        const form = await event.request.formData();
        const file = form.getAll('file').find((f) => f && typeof f !== 'string');
        if (file) {
          const cache = await caches.open('shared-files');
          await cache.put(
            new URL('shared-file', self.registration.scope).href,
            new Response(file, {
              headers: {
                'content-type': file.type || 'application/octet-stream',
                'x-file-name': encodeURIComponent(file.name || 'shared'),
              },
            }),
          );
        }
      } catch (err) {
        console.error('share-target', err);
      }
      return Response.redirect(new URL('./?shared=1', self.registration.scope).href, 303);
    })(),
  );
});

// 오프라인 사용 + 안드로이드 "공유하기"로 파일 받기
import { cleanupOutdatedCaches, precacheAndRoute } from 'workbox-precaching';
import { registerRoute } from 'workbox-routing';
import { CacheFirst } from 'workbox-strategies';

// 새 버전은 문서를 보고 있지 않을 때만 바꿔 끼운다 (보는 도중 바뀌면 아직 안 받은 조각을 찾지 못한다)
self.addEventListener('message', (event) => event.data === 'use-new-version' && self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));

cleanupOutdatedCaches();
precacheAndRoute(self.__WB_MANIFEST);

// 큰 파일(형식별 엔진, PDF 글꼴/CMap, 문서용 대체 글꼴)은 처음 쓸 때 받아서 보관한다.
// 파일 이름에 내용 해시가 들어 있어서 한 번 받은 것은 바뀌지 않는다.
const LARGE = 'doc-viewer-large';
registerRoute(
  ({ url, request }) =>
    request.method === 'GET' &&
    url.origin === self.location.origin &&
    (/\/assets\/|\/pdfjs\/|\/fonts\/files\//.test(url.pathname) || url.pathname.endsWith('.wasm')),
  new CacheFirst({ cacheName: LARGE, plugins: [{ cacheWillUpdate: async ({ response }) => (response.status === 200 ? response : null) }] }),
);

// 새 버전이 되면 지난 버전의 엔진(수십 MB)을 지운다. 이름이 같고 해시만 다른 것 중 마지막 것만 남긴다.
self.addEventListener('activate', (event) =>
  event.waitUntil(
    (async () => {
      const cache = await caches.open(LARGE);
      const latest = new Map();
      for (const req of await cache.keys()) {
        const m = /\/assets\/(.+)-[\w-]{8}\.wasm$/.exec(new URL(req.url).pathname);
        if (!m) continue;
        if (latest.has(m[1])) await cache.delete(latest.get(m[1]));
        latest.set(m[1], req);
      }
    })(),
  ),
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

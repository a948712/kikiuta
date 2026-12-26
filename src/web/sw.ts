import { isApi } from '../worker/routes.ts';

// 讓「加入主畫面」的 Kikiuta 開得比較快：畫面檔案和振假名字典存在手機裡。
// 畫面檔案（__FILES__，build.js 列好的）安裝時一次存好，所以第一次打開之後就能離線用。
// 版本號由 build.js 在建置時填入，每次更新網頁版都會換新，舊的畫面快取自動丟掉。
// 振假名字典（約 17 MB）另外放一個用 kuromoji 版本命名的快取，更新網頁版時不用重新下載。
const VERSION = __BUILD__;
const DICT_VERSION = __DICT__;
const CACHE = 'kikiuta-' + VERSION;
const DICT_CACHE = 'kikiuta-dict-' + DICT_VERSION;

const sw = self as unknown as ServiceWorkerGlobalScope;
sw.addEventListener('install', (e) => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(['/', ...__FILES__.map((f) => '/' + f)])).then(() => sw.skipWaiting()));
});
sw.addEventListener('activate', (e) => {
  const keep = new Set([CACHE, DICT_CACHE]);
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k.startsWith('kikiuta-') && !keep.has(k)).map(k => caches.delete(k))))
    .then(() => sw.clients.claim()));
});
sw.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || isApi(u.pathname)) return;
  // 字典很大又不會變：先用手機裡的；其他畫面檔案：先上網拿新的，沒網路才用舊的
  if (u.pathname.startsWith('/kuromoji/')) {
    e.respondWith(caches.open(DICT_CACHE).then(async c => (await c.match(e.request)) || fetch(e.request).then(r => { if (r.ok) c.put(e.request, r.clone()); return r; })));
    return;
  }
  e.respondWith(fetch(e.request).then(r => {
    if (r.ok && !r.redirected) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
    return r;
  }).catch(() => caches.match(e.request).then(r => {
    if (r) return r;
    // 沒網路時只有「開網頁」才給首頁；JS、CSS 等其他檔案找不到就照實回報失敗，不要拿 HTML 冒充
    if (e.request.mode === 'navigate') return caches.match('/');
    return Response.error();
  })));
});

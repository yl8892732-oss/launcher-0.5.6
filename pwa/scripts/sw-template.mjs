import {letters} from '../src/letters.mjs';
// Hosting instructions are not public assets on Pages; precaching them would fail installation.
export const isMemoryAsset = path => path==='licenses.txt'||path==='icons/icon-512.png'||path==='icons/apple-touch-icon.png'|| /^assets\/(ApiSettings-|personal-|AgentPlan-|memory-worker-|sqlite3-).+\.(js|wasm)$/.test(path);
export const isRuntimeAsset = path => (!path.endsWith('.wasm') || isMemoryAsset(path)) && !['sw.js', '_headers', '_redirects', '_routes.json'].includes(path) && !path.endsWith('.map');

export function renderServiceWorker(assets, revision) {
  const optional=assets.filter(isMemoryAsset);
  assets=assets.filter(path=>!isMemoryAsset(path));
  return `/* Generated offline shell. Task data stays on this device. */
const PREFIX = 'launcher-pwa-shell:' + self.registration.scope + ':';
const CACHE = PREFIX + ${JSON.stringify(revision)};
const OPTIONAL = ${JSON.stringify(optional)}.map(path=>new URL(path,self.registration.scope).href);
const ASSETS = ${JSON.stringify(assets)}.map(path => new URL(path, self.registration.scope).href);
const SHELL = new URL('index.html', self.registration.scope).href;
self.addEventListener('install', event => {
  event.waitUntil((async()=>{
    const cache=await caches.open(CACHE);
    await cache.addAll(ASSETS);
  })());
});
// No automatic skipWaiting: never replace the app in the middle of editing.
self.addEventListener('activate', event => {
  event.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(key => key.startsWith(PREFIX) && key !== CACHE).map(key => caches.delete(key)))).then(() => self.clients.claim()));
});
self.addEventListener('push', event => {
  const letters=${JSON.stringify(letters)};
  let day,ref;
  try {
    const data=event.data.json();
    day=data.letter;
    if(/^resume_[a-zA-Z0-9_-]{16,110}$/.test(data.resume)&&Number.isSafeInteger(data.revision))
      ref=data.resume+'.'+data.revision;
  } catch {}
  const letter=Number.isSafeInteger(day) && day>=0;
  event.waitUntil(self.registration.showNotification(letter?'今日来信':'启动器', {
    ...(ref?{data:{ref}}:{}), body: ref?'想接着做吗？上次停下的位置还在。':letter?letters[day%letters.length]:'有一件事等你处理', icon: new URL('icons/icon-192.png', self.registration.scope).href
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil(self.clients.matchAll({type:'window'}).then(windows => {
    const app = windows.find(client => client.url.startsWith(self.registration.scope));
    const ref=event.notification.data?.ref;
    if(app&&ref)app.postMessage({resume:ref});
    return app ? app.focus() : self.clients.openWindow(self.registration.scope+(ref?'#resume='+encodeURIComponent(ref):''));
  }));
});
self.addEventListener('fetch', event => {
  const request = event.request;
  const url = new URL(request.url);
  if (url.pathname.startsWith('/api/')) return;
  if (request.method !== 'GET' || url.origin !== self.location.origin || !url.href.startsWith(self.registration.scope)) return;
  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).then(response => {
      if (response.ok) return response;
      return caches.open(CACHE).then(cache => cache.match(SHELL)).then(cached => cached || response);
    }).catch(() => caches.open(CACHE).then(cache => cache.match(SHELL)).then(cached => cached || new Response('离线资源尚未就绪，请联网重试。', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } }))));
  } else if (OPTIONAL.includes(url.href)) {
    event.respondWith((async()=>{
      const cache=await caches.open(CACHE);
      const hit=await cache.match(request);
      if(hit)return hit;
      const response=await fetch(request);
      if(response.ok)await cache.put(request,response.clone()).catch(()=>{});
      return response;
    })());
  } else if (ASSETS.includes(url.href)) {
    event.respondWith(caches.open(CACHE).then(cache => cache.match(request)).then(cached => cached || fetch(request)));
  }
});
`;
}

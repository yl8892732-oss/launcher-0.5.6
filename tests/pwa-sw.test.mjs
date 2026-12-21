import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { renderServiceWorker, isRuntimeAsset } from '../pwa/scripts/sw-template.mjs';
test('SW excludes Cloudflare deployment directives and source maps from precache', () => {
  const files = ['index.html', 'assets/app.js', 'manifest.webmanifest', '_headers', '_redirects', '_routes.json', 'sw.js', 'assets/app.js.map','assets/wllama-optional.wasm'];
  assert.deepEqual(files.filter(isRuntimeAsset), ['index.html', 'assets/app.js', 'manifest.webmanifest']);
});

function harness(modelInstalled=false) {
  const scope = 'https://unit.test/launcher/';
  const listeners = {};
  const stored = new Map();
  const deleted = [];
  let claimed = false;
  const cache = {
    async put(request,response){stored.set(request.url,response);},
    async addAll(urls) { for (const url of urls) stored.set(url, new Response(url.endsWith('index.html') ? 'offline shell' : 'cached asset')); },
    async match(request) { return stored.get(typeof request === 'string' ? request : request.url)?.clone(); },
  };
  vm.runInNewContext(renderServiceWorker(['index.html', 'assets/app.js','assets/memory-worker-test.js','assets/sqlite3-test.wasm'], 'r2'), {
    URL, Response,
    self: { registration: { scope }, location: { origin: 'https://unit.test' }, clients: { claim: async () => { claimed = true; } }, addEventListener: (type, cb) => { listeners[type] = cb; } },
    caches: { has: async name=>modelInstalled&&name==='launcher-local-qwen-06b-v1', open: async () => cache, keys: async () => [`launcher-pwa-shell:${scope}:r1`, `launcher-pwa-shell:${scope}:r2`, 'unrelated', 'launcher-pwa-shell:https://unit.test/other/:r1'], delete: async key => { deleted.push(key); return true; } },
    fetch: async req => {if(req.url.endsWith('sqlite3-test.wasm'))return new Response('sqlite');throw new Error('offline');},
  });
  return { scope, listeners, stored, deleted, claimed: () => claimed };
}
async function lifecycle(h, name) {
  let promise;
  h.listeners[name]({ waitUntil: value => { promise = value; } });
  await promise;
}
async function request(h, overrides = {}) {
  let response;
  h.listeners.fetch({ request: { url: h.scope, method: 'GET', mode: 'navigate', ...overrides }, respondWith: value => { response = value; } });
  return response;
}
test('SW install precaches only versioned same-scope build resources', async () => {
  const h = harness(); await lifecycle(h, 'install');
  assert.deepEqual([...h.stored.keys()], [h.scope + 'index.html', h.scope + 'assets/app.js']);
});
test('upgrade with old weights precaches only shell',async()=>{
  const h=harness(true); await lifecycle(h,'install');
  assert.deepEqual([...h.stored.keys()], [h.scope+'index.html',h.scope+'assets/app.js']);
});
test('SW offline navigation serves app shell, cached assets work offline', async () => {
  const h = harness(); await lifecycle(h, 'install');
  assert.equal(await (await request(h)).text(), 'offline shell');
  assert.equal(await (await request(h, { url: h.scope + 'assets/app.js', mode: 'cors' })).text(), 'cached asset');
});
test('SW never intercepts mutation, cross-origin or unlisted user-data requests', async () => {
  const h = harness();
  assert.equal(await request(h, { method: 'POST' }), undefined);
  assert.equal(await request(h, { url: 'https://external.test/' }), undefined);
  assert.equal(await request(h, { url: h.scope + 'private.json', mode: 'cors' }), undefined);
  assert.equal(await request(h, { url: 'https://unit.test/other/' }), undefined);
});
test('SW activation removes only this scope old cache and claims clients', async () => {
  const h = harness(); await lifecycle(h, 'activate');
  assert.deepEqual(h.deleted, [`launcher-pwa-shell:${h.scope}:r1`]);
  assert.equal(h.claimed(), true);
});
test('SW incomplete cache fails honestly; updates do not force skipWaiting', async () => {
  const h = harness();
  assert.equal((await request(h)).status, 503);
  assert.doesNotMatch(renderServiceWorker(['index.html'], 'r3'), /self\.skipWaiting\s*\(/);
});

test('SW: API navigation bypasses shell, push ignores untrusted text and clicks only open app scope', async () => {
  const scope='https://example.test/';
  const listeners={}, shown=[], opened=[];
  const clients={matchAll:async()=>[],openWindow:async url=>opened.push(url)};
  const registration={scope,showNotification:async(title,options)=>shown.push({title,...options})};
  vm.runInNewContext(renderServiceWorker(['index.html'],'push'),{
    URL,self:{registration,clients,location:{origin:'https://example.test'},addEventListener:(name,fn)=>listeners[name]=fn}
  });
  listeners.fetch({request:{method:'GET',mode:'navigate',url:scope+'api/reminders/config'},
    respondWith(){assert.fail('API must not use the cached shell');}});
  let pending,closed=false;
  const waitUntil=p=>{pending=p;};
  listeners.push({data:{text:()=> 'private task title'},waitUntil});
  await pending;
  assert.equal(shown[0].body,'有一件事等你处理');
  assert.ok(!JSON.stringify(shown).includes('private task title'));
  listeners.push({data:{json:()=>({letter:1,body:'private task title'})},waitUntil});
  await pending;
  assert.equal(shown[1].title,'今日来信');
  assert.match(shown[1].body,/书签/);
  const click=()=>listeners.notificationclick({notification:{close(){closed=true;}},waitUntil});
  click(); await pending;
  assert.ok(closed);
  assert.deepEqual(opened,[scope]);
  let focused=false;
  clients.matchAll=async()=>[{url:scope,focus:async()=>{focused=true;}}];
  click(); await pending;
  assert.ok(focused);
  assert.equal(opened.length,1);
  const resume='resume_1234567890abcdef';
  listeners.push({data:{json:()=>({resume,revision:2,title:'private task title'})},waitUntil});
  await pending;
  assert.match(shown[2].body,/接着做/);
  assert.ok(!JSON.stringify(shown[2]).includes('private task title'));
  clients.matchAll=async()=>[];
  const route=()=>listeners.notificationclick({notification:{data:shown[2].data,close(){}},waitUntil});
  route();await pending;
  assert.equal(opened[1],scope+'#resume='+resume+'.2');
  let ref;
  clients.matchAll=async()=>[{url:scope,focus:async()=>{},postMessage:m=>{ref=m.resume;}}];
  route();await pending;
  assert.equal(ref,resume+'.2');
});

test('SQLite optional runtime cached on first request only',async()=>{
  const h=harness(); await lifecycle(h,'install');
  const url=h.scope+'assets/sqlite3-test.wasm';
  assert.equal(h.stored.has(url),false);
  assert.equal(await (await request(h,{url,mode:'cors'})).text(),'sqlite');
  assert.equal(h.stored.has(url),true);
});

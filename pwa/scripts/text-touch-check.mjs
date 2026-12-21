// Real CDP touch/wheel regression for the locked text editor. Loopback only.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
const appUrl = process.env.LAUNCHER_PWA_TEST_URL ?? 'http://127.0.0.1:4173/';
assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/$/.test(appUrl), 'Loopback origin required');
const out = new URL('../../.cache/', import.meta.url);
await mkdir(out, { recursive: true });
const targets = await (await fetch('http://127.0.0.1:9223/json/list')).json();
const target = targets.find(t => t.type === 'page' && t.url === 'about:blank');
assert.ok(target, 'Fresh isolated about:blank target required');
const socket = new WebSocket(target.webSocketDebuggerUrl);
await new Promise((resolve, reject) => { socket.addEventListener('open', resolve, { once: true }); socket.addEventListener('error', reject, { once: true }); });
let next = 0;
const pending = new Map();
const listeners = new Set();
function nextLoad() {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { listeners.delete(listener); reject(new Error('Page load timeout')); }, 20000);
    const listener = message => { if (message.method === 'Page.loadEventFired') { clearTimeout(timer); listeners.delete(listener); resolve(); } };
    listeners.add(listener);
  });
}
socket.addEventListener('message', event => {
  const message = JSON.parse(event.data);
  if (!message.id) { for (const listener of listeners) listener(message); return; }
  const entry = pending.get(message.id); if (!entry) return;
  pending.delete(message.id); clearTimeout(entry.timer);
  message.error ? entry.reject(new Error(JSON.stringify(message.error))) : entry.resolve(message.result);
});
function call(method, params = {}) {
  return new Promise((resolve, reject) => {
    const id = ++next;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`CDP timeout: ${method}`)); }, 20000);
    pending.set(id, { resolve, reject, timer });
    socket.send(JSON.stringify({ id, method, params }));
  });
}
async function evaluate(expression) {
  const result = await call('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  if (result.exceptionDetails) throw new Error(JSON.stringify(result.exceptionDetails));
  return result.result.value;
}
const wait = expression => evaluate(`(async()=>{const end=Date.now()+12000;while(!(${expression})){if(Date.now()>end)throw new Error('Condition timeout: '+${JSON.stringify(expression)});await new Promise(r=>setTimeout(r,60));}return true;})()`);
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function drag(x, y, dy, steps = 12) {
  await call('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y, id: 1, radiusX: 2, radiusY: 2, force: 1 }] });
  for (let i = 1; i <= steps; i++) {
    await call('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x, y: y + (dy * i) / steps, id: 1, radiusX: 2, radiusY: 2, force: 1 }] });
    await pause(16);
  }
  await call('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await pause(120);
}
const snapshot = () => evaluate(`(()=>{const d=document.querySelector('.text-editor-dialog'),t=document.querySelector('.text-editor-dialog textarea'),h=document.querySelector('.text-editor-toolbar');const r=d.getBoundingClientRect();return {dialog:{top:Math.round(r.top),height:Math.round(r.height),scrollTop:d.scrollTop,scrollHeight:d.scrollHeight,clientHeight:d.clientHeight},windowScroll:window.scrollY,docScroll:document.scrollingElement.scrollTop,textScroll:t.scrollTop,textScrollHeight:t.scrollHeight,textClientHeight:t.clientHeight,active:document.activeElement===t,open:d.open,headerTop:Math.round(h.getBoundingClientRect().top)};})()`);
const ready = "document.querySelector('[aria-label=\"新任务标题\"]') && !document.querySelector('[aria-label=\"新任务标题\"]').disabled";
try {
  await call('Page.enable'); await call('Runtime.enable'); await call('Network.enable');
  await call('Emulation.setDeviceMetricsOverride', { width: 402, height: 874, deviceScaleFactor: 1, mobile: true });
  await call('Emulation.setTouchEmulationEnabled', { enabled: true });
  const load = nextLoad();
  await call('Page.navigate', { url: appUrl });
  await load; await wait(ready);
  const title = `触摸锁定验收 ${Date.now()}`;
  await evaluate("document.querySelector('[aria-label=\"新任务标题\"]').focus()");
  await call('Input.insertText', { text: title });
  await evaluate("document.querySelector('.quick-add').requestSubmit()");
  await wait(`Array.from(document.querySelectorAll('.task-title')).some(n=>n.textContent===${JSON.stringify(title)})`);
  await evaluate(`Array.from(document.querySelectorAll('.task-card')).find(n=>n.textContent.includes(${JSON.stringify(title)})).querySelector('.task-main').click()`);
  await wait("document.querySelector('.detail-notes-trigger')");
  // Sample rendered frames, including a dismissal before entrance completes.
  const motion = await evaluate(`(async()=>{
    const frame=()=>new Promise(resolve=>requestAnimationFrame(resolve));
    const trigger=document.querySelector('.detail-notes-trigger');
    trigger.click();
    await frame();
    const d=document.querySelector('.text-editor-dialog');
    const ghost=d.querySelector('.text-editor-motion-ghost');
    const fade=d.getAnimations()[0];
    const start=Number(fade.effect.getKeyframes()[0].opacity);
    const decorated=ghost.getAnimations().length===1 && getComputedStyle(ghost).pointerEvents==='none';
    const opacity=()=>Number(getComputedStyle(d).opacity);
    const samples=[opacity()];
    while(opacity()<.35 && d.getAnimations().length) {await frame();samples.push(opacity());}
    d.querySelector('.text-editor-cancel').click();
    await Promise.resolve();
    const exitStart=opacity();
    const locked=d.querySelector('textarea').readOnly && [...d.querySelectorAll('button')].every(b=>b.disabled);
    const exit=[];
    for(let i=0;i<60 && d.isConnected;i++){exit.push(opacity());await frame();}
    return {start,decorated,samples,exitStart,locked,exit,closed:!d.isConnected};
  })()`);
  assert.equal(motion.start, 0);
  assert.ok(motion.decorated && motion.locked && motion.closed, JSON.stringify(motion));
  assert.ok(motion.exitStart > 0 && motion.exitStart < 1);
  assert.ok(Math.abs(motion.exitStart-motion.samples.at(-1)) < .01);
  assert.ok(motion.samples.every((v,i,a)=>!i || v>=a[i-1]));
  assert.ok(motion.exit.every((v,i,a)=>!i || v<=a[i-1]));
  await evaluate("document.querySelector('.detail-notes-trigger').click()");
  await wait("!!document.querySelector('.text-editor-dialog[open]')");
  for (let frame = 0; frame < 4; frame++) {
    const shot = await call('Page.captureScreenshot', { format: 'png' });
    await writeFile(new URL(`pwa-editor-enter-${frame}.png`, out), Buffer.from(shot.data, 'base64'));
  }
  await evaluate("document.querySelector('.text-editor-dialog').getAnimations().map(a=>a.finished).length ? Promise.all(document.querySelector('.text-editor-dialog').getAnimations().map(a=>a.finished)) : true");
  assert.equal(await evaluate("document.activeElement.tagName"), 'TEXTAREA');
  const short = await snapshot();
  assert.ok(await evaluate("document.querySelector('.text-editor-motion-ghost').hidden"));
  const fixed = async () => {
    const state = await snapshot();
    assert.deepEqual(state.dialog, short.dialog);
    assert.equal(state.headerTop, short.headerTop);
    assert.equal(state.windowScroll, 0);
    assert.equal(state.docScroll, 0);
    assert.ok(state.active && state.open);
    assert.equal(await evaluate('visualViewport.offsetTop'), 0);
    return state.textScroll;
  };
  assert.equal(short.dialog.scrollHeight, short.dialog.clientHeight, 'Outer frame must not overflow');

  // A. Short notes: dragging inside the textarea must not scroll anything.
  await evaluate("{const t=document.querySelector('.text-editor-dialog textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,'短备注');t.dispatchEvent(new Event('input',{bubbles:true}));t.focus({preventScroll:true});}");
  const box = await evaluate("(()=>{const r=document.querySelector('.text-editor-dialog textarea').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()");
  await drag(box.x, box.y, -160);
  const afterShort = await snapshot();
  assert.equal(afterShort.textScroll, 0, 'Short textarea must not scroll');
  assert.equal(afterShort.dialog.top, short.dialog.top, 'Dialog must not move on short drag');
  assert.equal(afterShort.windowScroll, 0);
  assert.equal(afterShort.docScroll, 0);
  await drag(box.x, box.y, 160);
  assert.equal(await fixed(), 0);
  for (const x of [4, 16]) { // backdrop and inner gutter
    await drag(x, box.y, 140);
    assert.equal(await fixed(), 0);
  }

  // B. Header drag: no movement, no blur, dialog stays open.
  const header = await evaluate("(()=>{const r=document.querySelector('.text-editor-toolbar h2').getBoundingClientRect();return {x:r.left+r.width/2,y:r.top+r.height/2};})()");
  await drag(header.x, header.y, -120);
  const afterHeader = await snapshot();
  assert.equal(afterHeader.dialog.top, short.dialog.top);
  assert.equal(afterHeader.open, true, 'Header drag must not close the dialog');
  assert.equal(afterHeader.active, true, 'Header drag must not blur the input');

  // C. Long notes: textarea scrolls internally, outer frame stays put.
  await evaluate("{const t=document.querySelector('.text-editor-dialog textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(t,('长备注内容'+String.fromCharCode(10)).repeat(400));t.dispatchEvent(new Event('input',{bubbles:true}));t.focus({preventScroll:true});}");
  await pause(100);
  await evaluate("document.querySelector('.text-editor-dialog textarea').scrollTop=0");
  await drag(box.x, box.y, 160);
  assert.equal(await fixed(), 0);
  await call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: box.x, y: box.y, deltaX: 0, deltaY: 120 });
  await pause(200);
  assert.ok(await fixed() > 0);
  await evaluate("document.querySelector('.text-editor-dialog textarea').scrollTop=0");
  await drag(box.x, box.y, -220);
  await drag(box.x, box.y, -220);
  const afterLong = await snapshot();
  assert.ok(afterLong.textScroll > 0, 'Long textarea should scroll natively');
  assert.equal(afterLong.dialog.top, short.dialog.top, 'Dialog must not move while textarea scrolls');
  assert.equal(afterLong.windowScroll, 0);
  assert.equal(afterLong.docScroll, 0);
  assert.ok(afterLong.dialog.scrollHeight <= afterLong.dialog.clientHeight + 1, 'Outer frame still must not overflow');

  // D. Bottom edge: continuing the drag must not chain to the page/outer frame.
  await evaluate("document.querySelector('.text-editor-dialog textarea').scrollTop=1e7");
  const atBottom = await snapshot();
  await drag(box.x, box.y, -200);
  const afterBottom = await snapshot();
  assert.equal(afterBottom.dialog.top, atBottom.dialog.top);
  assert.equal(afterBottom.windowScroll, 0);
  assert.equal(afterBottom.docScroll, 0);
  assert.ok(afterBottom.textScroll >= atBottom.textScroll - 1, 'Bottom drag must not bounce the textarea away');

  // E. Wheel on the header must not move the page or the frame.
  await call('Input.dispatchMouseEvent', { type: 'mouseWheel', x: header.x, y: header.y, deltaX: 0, deltaY: 240 });
  await pause(150);
  const afterWheel = await snapshot();
  await fixed();
  assert.equal(afterWheel.dialog.top, short.dialog.top);
  assert.equal(afterWheel.windowScroll, 0);

  const image = await call('Page.captureScreenshot', { format: 'png' });
  await writeFile(new URL('pwa-text-touch.png', out), Buffer.from(image.data, 'base64'));
  const report = {
    motion,
    browser: 'isolated Chromium/Edge headless, synthetic trusted touch, not Safari/iOS',
    viewport: await evaluate('({w:innerWidth,h:innerHeight,dpr:devicePixelRatio})'),
    shortNotes: { textareaScroll: afterShort.textScroll, dialogTop: afterShort.dialog.top, windowScroll: afterShort.windowScroll },
    headerDrag: { dialogOpen: afterHeader.open, inputStillFocused: afterHeader.active, dialogTop: afterHeader.dialogTop ?? afterHeader.dialog.top },
    longNotes: { textareaScroll: afterLong.textScroll, dialogTop: afterLong.dialog.top, outerOverflow: afterLong.dialog.scrollHeight - afterLong.dialog.clientHeight },
    bottomEdge: { textareaScroll: afterBottom.textScroll, dialogTop: afterBottom.dialog.top, windowScroll: afterBottom.windowScroll },
    headerWheel: { dialogTop: afterWheel.dialog.top, windowScroll: afterWheel.windowScroll },
    iosVerification: 'not tested',
  };
  await writeFile(new URL('pwa-touch-report.json', out), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  await call('Browser.close').catch(() => {});
  socket.close();
}

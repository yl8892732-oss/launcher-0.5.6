// Optional real Chromium smoke test. Start an isolated headless browser on 127.0.0.1:9223 first.
// Never point this at a personal browser profile: this writes synthetic tasks to the test origin.
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { checkDeadline } from './calendar-browser-steps.mjs';
import { checkActions } from './action-browser-steps.mjs';
const appUrl = process.env.LAUNCHER_PWA_TEST_URL ?? 'http://127.0.0.1:4173/';
assert.ok(/^http:\/\/127\.0\.0\.1:\d+\/$/.test(appUrl), 'This smoke test only writes to an explicit loopback origin');
const output = new URL('../../.cache/', import.meta.url);
await mkdir(output, { recursive: true });
const targets = await (await fetch('http://127.0.0.1:9223/json/list')).json();
const target = targets.find(t => t.type === 'page' && t.url === 'about:blank');
assert.ok(target, 'Use a fresh isolated browser with an about:blank page');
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
  const entry = pending.get(message.id);
  if (!entry) return;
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
async function screenshot(name) {
  const image = await call('Page.captureScreenshot', { format: 'png' });
  await writeFile(new URL(name, output), Buffer.from(image.data, 'base64'));
}
const ready = "document.querySelector('[aria-label=\"新任务标题\"]') && !document.querySelector('[aria-label=\"新任务标题\"]').disabled";
try {
  await call('Page.enable'); await call('Runtime.enable'); await call('Network.enable');
  await call('Emulation.setDeviceMetricsOverride', { width: 402, height: 874, deviceScaleFactor: 1, mobile: true });
  await call('Emulation.setTouchEmulationEnabled', { enabled: true });
  const initialLoad = nextLoad();
  await call('Page.navigate', { url: appUrl });
  await initialLoad; await wait(ready);
  const layout = await evaluate('({width:innerWidth,scroll:document.documentElement.scrollWidth,loading:!!document.querySelector(\'[aria-busy="true"]\')})');
  assert.equal(layout.width, 402); assert.ok(layout.scroll <= layout.width, JSON.stringify(layout));
  await wait("navigator.serviceWorker.controller && document.documentElement.dataset.offlineReady === 'true'");
  for(const width of [320,375,402]){
    await call('Emulation.setDeviceMetricsOverride',{width,height:874,deviceScaleFactor:1,mobile:true});
    assert.ok(await evaluate(`(()=>{
      const h=document.querySelector('.greeting h1');
      return h.offsetHeight <= parseFloat(getComputedStyle(h).lineHeight)+1 &&
        h.getBoundingClientRect().right<=document.querySelector('.settings-button').getBoundingClientRect().left &&
        !document.body.textContent.includes('今日来信');
    })()`),'single-line greeting '+width);
  }
  assert.ok(await evaluate(`(()=>{
    const root=document.documentElement;
    root.style.fontSize='26px';
    const h=document.querySelector('.greeting h1');
    const fits=h.scrollWidth<=h.clientWidth+1 && h.getBoundingClientRect().right<document.querySelector('.settings-button').getBoundingClientRect().left;
    root.style.removeProperty('font-size');
    return fits;
  })()`),'large font wraps without clipping');
  await wait("document.querySelector('.first-use button')");
  const iphone = await call('Page.addScriptToEvaluateOnNewDocument', {
    source: "Object.defineProperty(navigator,'userAgent',{value:'iPhone Safari'})"
  });
  const safariLoad = nextLoad();
  await call('Page.reload');
  await safariLoad;
  await wait("document.querySelector('.first-use')?.textContent.includes('作为网页 App 打开')");
  await screenshot('pwa-browser-home.png');
  await call('Page.removeScriptToEvaluateOnNewDocument', { identifier: iphone.identifier });
  const standalone = await call('Page.addScriptToEvaluateOnNewDocument', {
    source: "Object.defineProperty(navigator,'standalone',{value:true})"
  });
  const desktopLoad = nextLoad();
  await call('Page.reload');
  await desktopLoad;
  await wait(ready);
  await wait("document.querySelector('.first-use dl') && !document.querySelector('.first-use button')");
  await screenshot('pwa-first-task.png');
  await call('Page.removeScriptToEvaluateOnNewDocument', { identifier: standalone.identifier });
  const browserLoad = nextLoad();
  await call('Page.reload');
  await browserLoad;
  await wait("document.querySelector('.first-use button')");
  await evaluate("document.querySelector('.first-use button').click()");
  await wait("document.querySelector('.first-use dl')");
  const title = `离线验收测试 ${Date.now()}`;
  await evaluate("document.querySelector('[aria-label=\"新任务标题\"]').click()");
  await wait("document.activeElement.matches('.text-editor-dialog textarea')");
  await call('Input.insertText', { text: title });
  await evaluate("Promise.all(document.querySelector('.text-editor-dialog').getAnimations().map(a=>a.finished)).then(()=>true)");
  await screenshot('entry-quick.png');
  await evaluate("document.querySelector('.text-editor-save').click()");
  await wait("!document.querySelector('.text-editor-dialog')");
  await evaluate("document.querySelector('.quick-add').requestSubmit()");
  await wait(`Array.from(document.querySelectorAll('.task-title')).some(n=>n.textContent===${JSON.stringify(title)})`);
  assert.equal(await evaluate("!!document.querySelector('.first-use')"), false);
  if (process.env.LAUNCHER_PUSH_TEST === 'local') {
    await evaluate("navigator.serviceWorker.register('/sw.js?upgrade').then(()=>true)");
    await wait("navigator.serviceWorker.controller?.scriptURL.endsWith('?upgrade')");
    const upgraded = nextLoad();
    await call('Page.reload');
    await upgraded;
    await wait(ready);
    await wait(`document.querySelector('.task-title')?.textContent===${JSON.stringify(title)}`);
  }
  await evaluate(`Array.from(document.querySelectorAll('.task-card')).find(n=>n.textContent.includes(${JSON.stringify(title)})).querySelector('.task-main').click()`);
  await wait("document.querySelector('dialog').open");
  await evaluate("document.querySelector('.detail-notes-trigger').click()");
  await wait("!!document.querySelector('.text-editor-dialog[open]')");
  assert.equal(await evaluate("document.activeElement.tagName"), 'TEXTAREA', 'Dedicated text popup must focus its own field');
  const keyboardGeometry = await evaluate(`(async()=>{
    await Promise.all(document.querySelector('.text-editor-dialog').getAnimations().map(animation=>animation.finished));
    const original = Object.getOwnPropertyDescriptor(window, 'visualViewport');
    const fake = Object.assign(new EventTarget(), {height:420,offsetTop:130});
    Object.defineProperty(window,'visualViewport',{configurable:true,value:fake});
    const input=document.querySelector('.text-editor-dialog textarea'); input.focus({preventScroll:true}); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,('长备注回归'+String.fromCharCode(10)).repeat(400)); input.dispatchEvent(new Event('input',{bubbles:true}));
    window.dispatchEvent(new Event('resize'));
    await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));
    const rect = n=>{const r=n.getBoundingClientRect();return {top:r.top,bottom:r.bottom,height:r.height};};
    const sheet=document.querySelector('.text-editor-dialog'), body=document.querySelector('.text-editor-dialog textarea');
    const before=rect(document.querySelector('.text-editor-toolbar'));
    const css=getComputedStyle(sheet);
    const corners=[css.borderTopLeftRadius,css.borderTopRightRadius,css.borderBottomLeftRadius,css.borderBottomRightRadius];
    body.scrollTop=body.scrollHeight;
    const result={sheet:rect(sheet),header:before,headerAfterScroll:rect(document.querySelector('.text-editor-toolbar')),footer:rect(document.querySelector('.text-editor-status')),scrollable:body.scrollHeight>body.clientHeight,outerScrollHeight:sheet.scrollHeight,outerClientHeight:sheet.clientHeight,keyboard:document.documentElement.dataset.keyboard};
    result.corners=corners;
    result.inputGap=result.footer.top-rect(body).bottom;
    if(original)Object.defineProperty(window,'visualViewport',original);else delete window.visualViewport;
    window.dispatchEvent(new Event('resize'));
    return result;
  })()`);
  assert.equal(keyboardGeometry.sheet.top, 138);
  assert.equal(keyboardGeometry.sheet.bottom, 542);
  assert.deepEqual(keyboardGeometry.corners, Array(4).fill('22px'));
  assert.ok(keyboardGeometry.inputGap >= 4);
  assert.equal(keyboardGeometry.header.top, keyboardGeometry.headerAfterScroll.top);
  assert.ok(keyboardGeometry.footer.bottom <= 551 && keyboardGeometry.scrollable);
  assert.equal(keyboardGeometry.keyboard, 'true');
  assert.ok(keyboardGeometry.outerScrollHeight <= keyboardGeometry.outerClientHeight + 1, 'Text popup outer frame must not overflow');
  await call('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value: 'reduce' }] });
  await evaluate("{const input=document.querySelector('.text-editor-dialog textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'');input.dispatchEvent(new Event('input',{bubbles:true}));input.focus({preventScroll:true});}");
  await call('Input.insertText', { text: '浏览器保存回归' });
  const noMotion = `(()=> {
    const d = document.querySelector('.text-editor-dialog');
    return d.getAnimations({subtree:true}).length === 0 &&
      d.querySelector('.text-editor-motion-ghost').hidden && getComputedStyle(d).opacity === '1';
  })()`;
  assert.ok(await evaluate(noMotion));
  assert.equal(await evaluate("getComputedStyle(document.querySelector('.segments'),'::before').transitionDuration"), '0s');
  await screenshot('pwa-editor-review.png');
  await evaluate("document.querySelector('.text-editor-save').click()");
  await wait("!document.querySelector('.text-editor-dialog') && document.querySelector('.detail-notes')?.textContent==='浏览器保存回归'");
  await evaluate("document.querySelector('.detail-notes-trigger').click()");
  await wait("!!document.querySelector('.text-editor-dialog[open]')");
  assert.ok(await evaluate(noMotion), 'Reduced motion must skip entrance on a fresh editor');
  await evaluate("document.querySelector('.text-editor-dialog textarea').focus({preventScroll:true})");
  await call('Input.insertText', { text: '不保存的草稿' });
  await evaluate("document.querySelector('.text-editor-cancel').click()");
  await wait("!document.querySelector('.text-editor-dialog') && document.querySelector('.detail-notes')?.textContent==='浏览器保存回归'");
  assert.equal(await evaluate("document.activeElement.classList.contains('detail-notes-trigger')"),true,'Cancel returns focus to the original field without keyboard');
  await evaluate("document.querySelector('.detail-title-trigger').click()");
  await wait("!!document.querySelector('.text-editor-dialog[open]')");
  await evaluate("{const input=document.querySelector('.text-editor-dialog textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,'');input.dispatchEvent(new Event('input',{bubbles:true}));} ");
  await evaluate("document.querySelector('.text-editor-save').click()");
  await wait("document.querySelector('.text-editor-error')?.textContent.includes('请输入任务标题')");
  await evaluate(`(()=>{const input=document.querySelector('.text-editor-dialog textarea');Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(input,${JSON.stringify(title + ' ')});input.dispatchEvent(new Event('input',{bubbles:true}));})()`);
  await evaluate("document.querySelector('.text-editor-save').click()");
  await wait("!document.querySelector('.text-editor-dialog')");
  const deadline = await checkDeadline({ call, evaluate, wait, screenshot, output, listeners });
  const pushTest = process.env.LAUNCHER_PUSH_TEST === 'local';
  if (pushTest) {
    await evaluate(`(async()=>{
      const pair=await crypto.subtle.generateKey({name:'ECDH',namedCurve:'P-256'},true,['deriveBits']);
      const encode=bytes=>btoa(String.fromCharCode(...new Uint8Array(bytes))).replaceAll('+','-').replaceAll('/','_').replaceAll('=','');
      const keys={p256dh:encode(await crypto.subtle.exportKey('raw',pair.publicKey)),auth:encode(crypto.getRandomValues(new Uint8Array(16)))};
      let permission='default';
      Object.defineProperty(Notification,'permission',{get:()=>permission});
      Notification.requestPermission=async()=>permission=window.allowPush?'granted':'denied';
      PushManager.prototype.subscribe=async()=>({toJSON:()=>({endpoint:'https://web.push.apple.com/fixture',keys})});
      document.querySelector('.sheet-header button').click();
    })()`);
    await wait("!document.querySelector('.sheet').open");
    await evaluate("document.querySelector('.settings-button').click()");
    await wait("!!document.querySelector('.push-reminder button:not(:disabled)')");
    await evaluate("document.querySelector('.push-reminder button').click()");
    await wait("document.querySelector('.error-box')?.textContent.includes('通知权限未开启')");
    await evaluate("window.allowPush=true;document.querySelector('.push-reminder button').click()");
    await wait("document.querySelector('.push-reminder [role=status]').textContent.includes('已安排')");
    await evaluate("document.querySelector('.push-reminder').scrollIntoView()");
    await screenshot('pwa-push-review.png');
    await call('Network.emulateNetworkConditions', {offline:true,latency:0,downloadThroughput:0,uploadThroughput:0});
    await wait("!navigator.onLine");
  }
  await evaluate("document.querySelector('[aria-label=\"关闭面板\"]').click()");
  await wait("!document.querySelector('dialog').open");
  await evaluate(`Array.from(document.querySelectorAll('.task-card')).find(n=>n.textContent.includes(${JSON.stringify(title)})).querySelector('.check-button').click()`);
  await wait(`!document.querySelector('[aria-label="新任务标题"]').disabled && !Array.from(document.querySelectorAll('.task-title')).some(n=>n.textContent===${JSON.stringify(title)})`);
  if (pushTest) {
    await wait("document.body.textContent.includes('条推送更改待同步')");
    { const loaded=nextLoad(); await call('Page.reload'); await loaded; await wait(ready); }
    await wait("document.body.textContent.includes('条推送更改待同步')");
    await call('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
    await wait("navigator.onLine && !document.body.textContent.includes('条推送更改待同步')");
    await evaluate("document.querySelector('.settings-button').click()");
    await wait("document.querySelector('.push-reminder [role=status]')?.textContent.includes('已安排')");
    assert.equal(await evaluate("document.querySelectorAll('.push-reminder button').length"),1);
    await screenshot('daily-letter.png');
    await evaluate("document.querySelector('.push-reminder button').click()");
    await wait("document.querySelector('.push-reminder [role=status]')?.textContent==='已关闭'");
    await evaluate("document.querySelector('[aria-label=关闭面板]').click()");
    await wait("!document.querySelector('dialog').open");
    let modelRequests=0;
    const trackModel=event=>{
      if(event.method==='Network.requestWillBeSent' && new URL(event.params.request.url).pathname==='/api/organize')modelRequests++;
    };
    listeners.add(trackModel);
    await evaluate(`(()=>{
      Object.defineProperty(window,'SpeechRecognition',{configurable:true,value:undefined});
      Object.defineProperty(window,'webkitSpeechRecognition',{configurable:true,value:class{
        start(){
          this.onstart();this.onend();
          setTimeout(()=>this.onresult({results:{0:{0:{transcript:'我很累，不过先回电话，买菜已经有人去了'}}}}),180);
        }
        abort(){}
      }});
      document.querySelector('.voice-toggle').click();
    })()`);
    await wait("!!document.querySelector('.voice-help .secondary-button')");
    await evaluate("document.querySelector('.voice-help .secondary-button').click()");
    await wait("document.querySelector('.quick-add input').value==='我很累，不过先回电话，买菜已经有人去了'");
    await wait("!!document.querySelector('.sort-link')");
    await evaluate("document.querySelector('.sort-link').click()");
    assert.equal(await evaluate("!!document.querySelector('.ask')"),false);
    const tap=async selector=>{
      const node=`document.querySelector(${JSON.stringify(selector)})`;
      await wait(node+' && !'+node+'.disabled');
      await evaluate(node+'.click()');
    };
    await tap('.manual');
    await tap('.revise');
    await evaluate(`window.webkitSpeechRecognition.prototype.start=function(){
      this.onstart();this.onresult({results:[[{transcript:'第一件先做'}]]});
    }`);
    await tap('.revision .voice-toggle');
    await tap('.revision .voice-help .secondary-button');
    await tap('.revise-send');
    await wait("document.querySelector('.thoughts select')?.value==='first'");
    await tap('.undo-revision');
    await wait("document.querySelector('.thoughts select')?.value==='skip'");
    await tap('.append-row');
    await wait("document.activeElement.getAttribute('aria-label')==='想法 2'");
    await call('Input.insertText',{text:'补记还书'});
    await tap('.text-editor-save');
    await wait("!document.querySelector('.text-editor-dialog')");
    await tap('.revise');
    await tap('#change-note');
    await wait("document.activeElement.matches('.text-editor-dialog textarea')");
    await call('Input.insertText',{text:'改到明天，先取快递'});
    await tap('.text-editor-save');
    await wait("!document.querySelector('.text-editor-dialog')");
    await wait("document.querySelector('.revise-send').disabled");
    await tap('.revision-back');
    await wait("document.querySelectorAll('.thoughts input')[1]?.value==='补记还书'");
    assert.equal(modelRequests,0,'voice, review and corrections remain local');
    listeners.delete(trackModel);
  }
  { const loaded = nextLoad(); await call('Page.reload'); await loaded; await wait(ready); }
  await evaluate("document.querySelectorAll('.segments button')[2].click()");
  await wait(`document.body.textContent.includes(${JSON.stringify(title)})`);
  // Seed synthetic local history only in the disposable test origin.
  await evaluate(`new Promise((resolve,reject)=>{
    const request=indexedDB.open('launcher-pwa');
    request.onsuccess=()=>{
      const db=request.result, tx=db.transaction('tasks','readwrite');
      const now=new Date();
      const end=Date.now()-86400000;
      const events=[{kind:'start',at:end-3000000},...Array.from({length:5},(_,i)=>({kind:'step',at:end-(4-i)*600000})),{kind:'finish',at:end}];
      tx.objectStore('tasks').add({id:'pace-fixture',title:'节奏样例',notes:'',bucket:'today',dueAt:null,reminderAt:null,
        notificationId:null,createdAt:end-3000000,updatedAt:end,completedAt:end,progress:{events,cue:'',next:'',mode:'done'}});
      for(const [offset,day,title] of [[-1,7,'整理旅行照片'],[-1,7,'给阳台的花浇水'],[-1,18,'完成读书笔记'],[-1,21,'散步半小时']]){
        const time=new Date(now.getFullYear(),now.getMonth()+offset,day,title==='整理旅行照片'?9:18,30).getTime();
        tx.objectStore('tasks').add({id:crypto.randomUUID(),title,notes:'',bucket:'today',dueAt:null,reminderAt:null,
          notificationId:null,createdAt:time,updatedAt:time,completedAt:time});
      }
      tx.oncomplete=()=>{db.close();resolve(true);};
      tx.onabort=()=>reject(tx.error);
    };
  })`);
  { const loaded=nextLoad();await call('Page.reload');await loaded;await wait(ready); }
  await evaluate("document.querySelector('.settings-button').click()");
  await wait("document.querySelector('.memory-settings')?.textContent.includes('SQLite')");
  await wait("document.querySelector('.memory-settings')?.textContent.includes('建议每步 10 分钟')");
  // A second reader uses the production worker and the same origin-private files.
  assert.equal(await evaluate(`(async()=>{
    const cache=await caches.open((await caches.keys()).find(k=>k.startsWith('launcher-pwa-shell:')));
    const url=(await cache.keys()).find(r=>r.url.includes('assets/memory-worker-')).url;
    const read=key=>new Promise((resolve,reject)=>{
      const thread=new Worker(url,{type:'module'});
      thread.onerror=()=>{thread.terminate();reject(Error('memory worker failed'))};
      thread.onmessage=e=>{thread.terminate();resolve(e.data.result?.pace.learned)};
      thread.postMessage({key});
    });
    return (await Promise.all([read(1),read(2)])).every(m=>m===10);
  })()`),true,'concurrent readers serialize SQLite access');
  await screenshot('memory-settings.png');
  await call('Network.emulateNetworkConditions', { offline: true, latency: 0, downloadThroughput: 0, uploadThroughput: 0 });
  { const loaded = nextLoad(); await call('Page.reload'); await loaded; await wait(ready); }
  await evaluate("document.querySelectorAll('.segments button')[2].click()");
  await wait(`document.body.textContent.includes(${JSON.stringify(title)})`);
  assert.ok(!await evaluate("document.querySelector('.task-list').textContent.includes('整理旅行照片')"));
  await screenshot('pwa-browser-offline.png');
  await evaluate("document.querySelector('.review-link').click()");
  await wait(`document.querySelector('.review-items')?.textContent.includes(${JSON.stringify(title)})`);
  await evaluate("document.querySelector('[aria-label=上个月]').click()");
  await wait("document.querySelector('.review-items')?.textContent.includes('散步半小时')");
  await evaluate("document.querySelectorAll('.review-grid button')[6].click()");
  await wait("document.querySelectorAll('.review-items li').length===2");
  assert.equal(await evaluate("document.querySelector('.review-items span').textContent"),'整理旅行照片');
  await screenshot('pwa-review-month.png');
  await evaluate("document.querySelector('.review-items button').click()");
  await wait("document.querySelector('.detail-title-value')?.textContent==='整理旅行照片'");
  await evaluate("document.querySelector('[aria-label=关闭面板]').click()");
  await wait("!document.querySelector('dialog').open");
  assert.equal(await evaluate("document.querySelector('.review-grid [aria-pressed=true]').textContent"),'7');
  await evaluate("document.querySelector('.review-grid button').click()");
  await wait("!!document.querySelector('.review-empty')");
  await call('Emulation.setDeviceMetricsOverride', { width: 320, height: 640, deviceScaleFactor: 1, mobile: true });
  assert.ok(await evaluate("document.documentElement.scrollWidth<=innerWidth"));
  const monthLabel = await evaluate("document.querySelector('.review-month h2').textContent");
  async function slide(xs,y=280){
    for(const [i,x] of xs.entries())await call('Input.dispatchTouchEvent',{type:i?'touchMove':'touchStart',touchPoints:[{x,y}]});
    await call('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
  }
  await slide([55,68,80]);
  assert.ok(await evaluate("!!document.querySelector('.review')"));
  await slide([55,100,165,210]);
  await wait(ready);
  await slide([265,210,145,85],45);
  await wait("!!document.querySelector('.review')");
  await evaluate("document.querySelector('[aria-label=上个月]').click()");
  await wait(`document.querySelector('.review-month h2').textContent===${JSON.stringify(monthLabel)}`);
  await call('Emulation.setDeviceMetricsOverride', { width: 402, height: 874, deviceScaleFactor: 1, mobile: true });
  await evaluate("document.querySelector('.review-today').click()");
  await wait("!!document.querySelector('.review-grid [aria-current=date][aria-pressed=true]')");
  await evaluate("document.querySelector('.review-back').click()");
  await wait(ready);
  await evaluate(`Array.from(document.querySelectorAll('.task-card')).find(n=>n.textContent.includes(${JSON.stringify(title)})).querySelector('.task-main').click()`);
  await wait("document.querySelector('.detail-notes')?.textContent==='浏览器保存回归'");
  const actions = await checkActions({evaluate,wait,call,ready,nextLoad,screenshot});
  if(pushTest){
    await call('Network.emulateNetworkConditions',{offline:true,latency:0,downloadThroughput:-1,uploadThroughput:-1});
    const loaded=nextLoad();await call('Page.reload');await loaded;await wait(ready);
    await evaluate(`new Promise((resolve,reject)=>{
      const request=indexedDB.open('launcher-pwa');
      request.onsuccess=()=>{
        const db=request.result,tx=db.transaction(['tasks','push-plans','push-device'],'readwrite');
        const now=new Date().setHours(12,0,0,0),at=now-1800000;
        Date.now=()=>now;
        const tasks=tx.objectStore('tasks');
        const read=tasks.getAll();
        read.onsuccess=()=>{
          for(const task of read.result)if(task.progress?.mode==='active')tasks.put({...task,completedAt:now,progress:{...task.progress,mode:'done'}});
          tasks.put({id:'resume-fixture',title:'论文断点测试',notes:'',bucket:'today',dueAt:null,reminderAt:null,
            notificationId:null,createdAt:at,updatedAt:at,completedAt:null,progress:{events:[{kind:'pause',at}],cue:'完成文献回顾',next:'检查第三段引文',mode:'paused'}});
        };
        tx.objectStore('push-device').put({enabled:true},'nudges');
        tx.objectStore('push-plans').put({taskId:'@resume',id:'resume_0123456789abcdef',revision:7,state:'accepted',pending:false,
          target:'resume-fixture',episode:'resume-fixture_'+at,due:now});
        tx.oncomplete=()=>{db.close();resolve(true)};
        tx.onabort=()=>reject(tx.error);
      };
    })`);
    await evaluate("navigator.serviceWorker.dispatchEvent(new MessageEvent('message',{data:{resume:'resume_0123456789abcdef.7'}}))");
    await wait("document.querySelector('.task-detail')?.textContent.includes('检查第三段引文')");
    assert.equal(await evaluate("document.querySelector('.detail-title-value').textContent"),'论文断点测试');
    assert.ok(await evaluate("getComputedStyle(document.querySelector('.nudge-detail strong')).color!=='rgb(255, 255, 255)'"));
    await screenshot('resume-detail.png');
    await evaluate("document.querySelector('[aria-label=关闭面板]').click()");
    await wait("!document.querySelector('dialog').open");
    await evaluate("navigator.serviceWorker.dispatchEvent(new MessageEvent('message',{data:{resume:'resume_0123456789abcdef.6'}}))");
    await wait("document.body.textContent.includes('进度已变化')");
    actions.resumeRoute=true;
    await call('Network.emulateNetworkConditions',{offline:false,latency:0,downloadThroughput:-1,uploadThroughput:-1});
    const goApi=nextLoad();
    await call('Page.navigate',{url:appUrl+'?api=1'});await goApi;
    await wait("document.querySelector('dialog[open] .api-settings[open] input[type=password]')");
    const tapField=async(selector,text)=>{
      await wait('!!document.querySelector('+JSON.stringify(selector)+')');
      await evaluate('document.querySelector('+JSON.stringify(selector)+').click()');
      await wait("document.activeElement.matches('.text-editor-dialog textarea,.text-editor-dialog input')");
      assert.ok(await evaluate(`(async()=>{
        const item=document.activeElement,d=item.closest('dialog'),before=Object.getOwnPropertyDescriptor(window,'visualViewport');
        Object.defineProperty(window,'visualViewport',{configurable:true,value:{height:265,offsetTop:83}});
        const settle=async()=>{window.dispatchEvent(new Event('resize'));await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)));};
        await settle();
        const rect=d.getBoundingClientRect();
        const fits=rect.top>=83&&rect.bottom<=348&&d.scrollHeight<=d.clientHeight+1&&parseFloat(getComputedStyle(item).fontSize)>=16;
        if(before)Object.defineProperty(window,'visualViewport',before);else delete window.visualViewport;
        await settle();return fits;
      })()`),'keyboard fit '+selector);
      await call('Input.insertText',{text});
      await evaluate("document.querySelector('.text-editor-save').click()");
      await wait("!document.querySelector('.text-editor-dialog')");
    };
    const hit=async text=>{
      const find="[...document.querySelectorAll('button')].find(b=>b.textContent==="+JSON.stringify(text)+"&&!b.disabled)";
      await wait('!!'+find);await evaluate(find+'.click()');
    };
    await screenshot('api-settings.png');
    await tapField('.api-controls input','sk-local-fixture-123456789');
    await hit('本页启用 · 暂不调用');
    await wait("!!document.querySelector('.api-controls .primary-button')");
    assert.equal(await evaluate("document.querySelector('.api-controls').textContent.includes('sk-local-fixture')"),false);
    await evaluate("document.querySelector('.api-controls .primary-button').click()");
    await wait("document.querySelector('.api-controls [role=status]') && !document.querySelector('.api-controls [role=status]').textContent.includes('正在测试')");
    assert.match(await evaluate("document.querySelector('.api-controls [role=status]').textContent"),/摘出一条证据/);
    await screenshot('api-result.png');
    await evaluate("document.querySelector('.api-controls .secondary-button').click()");
    await wait("!!document.querySelector('.api-controls input')");
    assert.equal(await evaluate("document.querySelector('.api-controls input').value"),'');
    assert.equal(await evaluate("JSON.stringify([localStorage,sessionStorage]).includes('sk-local-fixture')"),false);
    await tapField('.api-controls input','sk-local-fixture-123456789');
    await hit('加密记住 30 天 · 暂不调用');
    await wait("document.querySelector('.api-controls')?.textContent.includes('已记住')");
    assert.equal(await evaluate("document.cookie.includes('launcher-key')"),false);
    const refreshApi=nextLoad();await call('Page.reload');await refreshApi;
    await wait("document.querySelector('.api-controls')?.textContent.includes('已记住')");
    assert.equal(await evaluate("document.querySelector('.api-controls input')===null"),true);
    await screenshot('api-saved.png');
    await evaluate("document.querySelector('.api-controls .primary-button').click()");
    await wait("document.querySelector('.api-controls [role=status]')?.textContent.includes('摘出一条证据')");
    await evaluate("document.querySelector('.api-controls .secondary-button').click()");
    await wait("!!document.querySelector('.api-controls input')");
    const afterDelete=nextLoad();await call('Page.reload');await afterDelete;
    await wait("!!document.querySelector('.api-controls input')");
    await tapField('.api-controls input','sk-local-fixture-123456789');
    await hit('本页启用 · 暂不调用');
    await wait("!!document.querySelector('.api-controls .primary-button')");
    await evaluate("document.querySelector('.sheet-header button').click()");
    await wait("!document.querySelector('.sheet').open");
    for(const title of ['每天背单词','论文投稿']){
      await tapField('.quick-add input',title);
      await evaluate("document.querySelector('.add-options input').click()");
      await evaluate("document.querySelector('.add-button').click()");
      await wait("document.querySelector('.pins')?.textContent.includes("+JSON.stringify(title)+")");
    }
    await evaluate('window.scrollTo(0,0)');
    await screenshot('pins-home.png');
    await evaluate("document.querySelector('.pins .check-button').click()");
    await wait("document.querySelectorAll('.pin-title').length===1");
    await evaluate("document.querySelector('.segments button:last-child').click()");
    await wait("document.querySelector('.task-list')?.textContent.includes('论文投稿')");
    await evaluate("document.querySelector('.segments button:first-child').click()");
    await tapField('.quick-add input','好累，先回信\n买菜');
    await hit('帮我分行');
    await hit('同意计费并帮我分行');
    await wait("document.querySelectorAll('.thoughts select').length===2");
    assert.equal(await evaluate("document.querySelector('.thoughts input').value"),'回信');
    await screenshot('api-organized.png');
    await hit('保存 2 件');
    await wait("document.querySelector('.task-list')?.textContent.includes('回信')");
    await evaluate("document.querySelector('[aria-label=查看任务：回信]').closest('li').querySelector('.task-start').click()");
    await hit('我卡住了');
    await tapField('[aria-label=说说卡在哪里]','怕做不好，不知道写什么');
    await wait("document.querySelector('.support-note')?.textContent.includes('顾虑')");
    await screenshot('stuck-reason.png');
    await hit('带着原因找下一步');
    await wait("document.querySelector('.agent-plan textarea')?.value.includes('怕做不好')");
    await hit('同意计费并生成草稿');
    await wait("document.querySelector('.agent-follow')?.textContent.includes('补充一点')");
    await screenshot('api-clarify.png');
    await tapField('[aria-label=补充回答]','给老师的回信');
    await hit('同意计费并继续');
    await wait("document.querySelector('.agent-follow')?.textContent.includes('还可补充 1 次')");
    await tapField('[aria-label=补充回答]','只写开头');
    await hit('同意计费并继续');
    await wait("document.querySelector('.agent-plan')?.textContent.includes('这轮先到这里')");
    assert.equal(await evaluate("!!document.querySelector('.agent-follow')"),false);
    await hit('返回，不修改');
    await evaluate("document.querySelector('.action-back').click()");
    await wait("!document.querySelector('.focus-dialog')");
    await evaluate("document.querySelector('.segments button:nth-child(2)').click()");
    await wait("!!document.querySelector('[aria-label=查看任务：买菜]')");
    await evaluate("document.querySelector('[aria-label=查看任务：买菜]').closest('li').querySelector('.task-start').click()");
    await hit('暂停并切换');
    await wait("document.querySelector('.action-view h1')?.textContent==='买菜'");
    actions.sortAndFollowUp=actions.switchTask=true;
    actions.savedKey=true;
    actions.personalApi=true;
  }
  const report = { actions, browser: 'isolated Chromium/Edge, not Safari', origin: appUrl, viewport: layout, deadline, keyboardFrameSimulation: keyboardGeometry, externalFormSave: true, cancelPreservesSavedNotes: true, reducedMotion: true, creation: true, completion: true, reloadPersistence: true, serviceWorkerControlled: true, offlineReload: true, testTask: title };
  await writeFile(new URL('pwa-browser-report.json', output), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
} finally {
  await call('Network.emulateNetworkConditions', { offline: false, latency: 0, downloadThroughput: -1, uploadThroughput: -1 }).catch(() => {});
  await call('Browser.close').catch(() => {});
  socket.close();
}

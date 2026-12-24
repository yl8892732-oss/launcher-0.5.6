'use strict';
// Run production TS in a VM against real fake-indexeddb transactions, not a map mock.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const webcrypto = require('node:crypto').webcrypto;
const root = path.resolve(__dirname, '..');
const pwaRequire = createRequire(path.join(root, 'pwa/package.json'));
const ts = pwaRequire('typescript');
const { IDBFactory, forceCloseDatabase } = pwaRequire('fake-indexeddb');

function load(relative, globals = {}) {
  const filename = path.join(root, relative);
  const module = { exports: {} };
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    fileName: filename, compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  vm.runInNewContext(code, { module, exports: module.exports, Date, Promise, Uint8Array, crypto: webcrypto,
    ...globals, require: id => {
      if (id === '../../app/src/domain') return load('app/src/domain.ts');
      if (id === './nudges.ts' || id === './work.ts' || id === './backup.ts') return load('pwa/src/' + id.slice(2));
      throw new Error('Unexpected dependency: ' + id);
    } }, { filename });
  return module.exports;
}
const plain = value => JSON.parse(JSON.stringify(value));
const input = (overrides = {}) => ({ title: '任务', notes: '', bucket: 'today', dueAt: null, reminderAt: null, ...overrides });
function harness(globals = {}) {
  const factory = new IDBFactory();
  const state = { connections: [], active: 0, maxActive: 0, abortNext: false };
  const indexedDB = { open(...args) {
    const request = factory.open(...args);
    request.addEventListener('success', () => {
      const db = request.result;
      state.connections.push(db);
      const original = db.transaction.bind(db);
      db.transaction = (...params) => {
        const tx = original(...params);
        state.active++;
        state.maxActive = Math.max(state.maxActive, state.active);
        tx.addEventListener('complete', () => state.active--);
        tx.addEventListener('abort', () => state.active--);
        if (state.abortNext && params[1] === 'readwrite') {
          state.abortNext = false;
          // A successful IDB request followed by abort must still reject the API call.
          tx.addEventListener('success', () => tx.abort(), { once: true, capture: true });
        }
        return tx;
      };
    });
    return request;
  } };
  return { factory, state, load: () => load('pwa/src/storage.ts', { indexedDB, ...globals }),
    close: () => state.connections.forEach(db => forceCloseDatabase(db)) };
}

test('PWA storage: CRUD, SQL-like strings, reopen persistence and completion-preserving edits', async () => {
  const h = harness();
  try {
    let data = h.load();
    const title = "  O'Brien'); DROP TABLE tasks; --  ";
    const created = await data.createTask(input({ title, notes: "' ? ; 中文" }));
    assert.equal(created.title, title.trim());
    assert.equal(created.notificationId, null);
    assert.equal(created.reminderAt, null);
    h.close();
    data = h.load();
    assert.deepEqual(plain(await data.listTasks()), [plain(created)]);
    const completed = await data.toggleTask(created.id);
    assert.notEqual(completed.completedAt, null);
    const edited = await data.updateTask(created.id, input({ title: '编辑', bucket: 'later', dueAt: Date.now() - 10000 }));
    assert.equal(edited.createdAt, created.createdAt);
    assert.equal(edited.completedAt, completed.completedAt);
    assert.equal(edited.bucket, 'later');
    assert.equal((await data.toggleTask(created.id)).completedAt, null);
    await data.deleteTask(created.id);
    await data.deleteTask(created.id); // Idempotent deletion.
    assert.equal((await data.listTasks()).length, 0);
    await assert.rejects(data.updateTask(created.id, input()), /任务不存在/);
    await assert.rejects(data.toggleTask(created.id), /任务不存在/);
  } finally { h.close(); }
});

test('PWA storage: parallel queue recovers after validation failure and post-request transaction abort; snapshots input', async () => {
  const h = harness();
  try {
    const data = h.load();
    await data.listTasks();
    h.state.abortNext = true;
    const mutable = input({ title: 'snapshot' });
    const operations = [data.createTask(input({ title: '' })), data.createTask(input({ title: 'aborted' })),
      data.createTask(mutable), ...Array.from({ length: 10 }, (_, i) => data.createTask(input({ title: String(i) })))];
    mutable.title = '';
    const results = await Promise.allSettled(operations);
    assert.equal(results[0].status, 'rejected');
    assert.equal(results[1].status, 'rejected');
    assert.equal(results[2].status, 'fulfilled');
    assert.equal(results[2].value.title, 'snapshot');
    const rows = await data.listTasks();
    assert.equal(rows.length, 11);
    assert.equal(rows.some(row => row.title === 'aborted'), false);
    assert.equal(new Set(rows.map(row => row.id)).size, 11);
    assert.equal(h.state.maxActive, 1);
    const id = rows[0].id;
    await Promise.all([data.toggleTask(id), data.toggleTask(id)]);
    assert.equal((await data.listTasks()).find(row => row.id === id).completedAt, null);
  } finally { h.close(); }
});

test('PWA storage: reminders explicitly refused, validation enforced, past DDL accepted and grouped by shared domain', async () => {
  const h = harness();
  try {
    const data = h.load();
    for (const reminderAt of [Date.now() + 10000, Date.now() - 1, 0, 'bad']) {
      await assert.rejects(data.createTask(input({ reminderAt })), /后台提醒未启用/);
    }
    for (const invalid of [{ title: ' ' }, { title: 'a'.repeat(201) }, { notes: 'a'.repeat(10001) }, { bucket: 'bad' }, { dueAt: NaN }]) {
      await assert.rejects(data.createTask(input(invalid)));
    }
    const now = Date.now();
    const tomorrow = new Date(now); tomorrow.setHours(24, 0, 0, 0);
    const past = await data.createTask(input({ bucket: 'later', dueAt: now - 1000 }));
    const future = await data.createTask(input({ bucket: 'later', dueAt: tomorrow.getTime() }));
    const { classifyTask } = load('app/src/domain.ts');
    assert.equal(classifyTask(past, now), 'today');
    assert.equal(classifyTask(future, now), 'later');
    assert.equal(classifyTask(await data.toggleTask(past.id), now), 'completed');
    await assert.rejects(data.updateTask(past.id, input({ reminderAt: now + 10000 })), /后台提醒未启用/);
    assert.equal((await data.listTasks()).find(row => row.id === past.id).completedAt !== null, true);
  } finally { h.close(); }
});

test('PWA storage: local JSON export contains schema, timestamp and exact persisted tasks; no network API', async () => {
  const h = harness({ fetch: () => assert.fail('must not upload data') });
  try {
    const data = h.load();
    await data.createTask(input({ title: '私密任务', notes: '不上传' }));
    const exported = JSON.parse(await data.exportTasks());
    assert.deepEqual(Object.keys(exported).sort(), ['exportedAt', 'schemaVersion', 'tasks']);
    assert.equal(exported.schemaVersion, 1);
    assert.ok(Number.isFinite(Date.parse(exported.exportedAt)));
    assert.deepEqual(exported.tasks, plain(await data.listTasks()));
  } finally { h.close(); }
});

test('PWA storage: secure random fallback; no insecure ID fallback', async () => {
  const h = harness({ crypto: { getRandomValues: bytes => webcrypto.getRandomValues(bytes) } });
  try {
    const data = h.load();
    const tasks = await Promise.all(Array.from({ length: 30 }, () => data.createTask(input())));
    assert.equal(new Set(tasks.map(task => task.id)).size, 30);
    assert.match(tasks[0].id, /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  } finally { h.close(); }
  const unavailable = harness({ crypto: undefined });
  try { await assert.rejects(unavailable.load().createTask(input()), /安全随机数不可用/); }
  finally { unavailable.close(); }
});

test('PWA storage: versionchange closes existing connection; newer schema errors explicitly', async () => {
  const h = harness();
  try {
    const data = h.load();
    await data.createTask(input());
    const newer = await new Promise((resolve, reject) => {
      const request = h.factory.open('launcher-pwa', 3);
      request.onerror = () => reject(request.error);
      request.onblocked = () => reject(new Error('storage failed to close on versionchange'));
      request.onsuccess = () => resolve(request.result);
    });
    newer.close();
    await assert.rejects(data.listTasks(), /version|Version/i);
    await assert.rejects(data.listTasks(), /version|Version/i);
  } finally { h.close(); }
});

test('PWA storage: blocked open rejects, closes late result and allows retry; open errors recover', async () => {
  let request;
  let closed = false;
  let mode = 'blocked';
  const factory = new IDBFactory();
  const data = load('pwa/src/storage.ts', { indexedDB: { open: (...args) => {
    if (mode === 'real') return factory.open(...args);
    request = {};
    queueMicrotask(() => {
      if (mode === 'blocked') request.onblocked();
      else { request.error = new Error('injected open failure'); request.onerror(); }
    });
    return request;
  } } });
  await assert.rejects(data.listTasks(), /阻止/);
  request.result = { close() { closed = true; } };
  request.onsuccess();
  assert.equal(closed, true);
  mode = 'error';
  await assert.rejects(data.listTasks(), /injected open failure/);
  mode = 'real';
  assert.equal((await data.listTasks()).length, 0);
  await assert.rejects(load('pwa/src/storage.ts', { indexedDB: undefined }).listTasks(), /IndexedDB 不可用/);
});

test('PWA push: v1 upgrade preserves tasks, revision guards and offline cancellation survive reopen', async () => {
  const h=harness({ btoa });
  try {
    const original={...input({dueAt:Date.now()+3600000}),id:'existing',completedAt:null,createdAt:1,updatedAt:1,notificationId:null};
    await new Promise((resolve,reject)=>{
      const req=h.factory.open('launcher-pwa',1);
      req.onupgradeneeded=()=>req.result.createObjectStore('tasks',{keyPath:'id'}).put(original);
      req.onsuccess=()=>{req.result.close();resolve();};
      req.onerror=()=>reject(req.error);
    });
    const data=h.load();
    assert.deepEqual(plain(await data.listTasks()),[original]);
    assert.equal(await data.pushDevice(false),undefined);
    const device=await data.pushDevice(true);
    await data.setPush(original.id,original.dueAt);
    const [first]=await data.pushPlans();
    await data.updateTask(original.id,input({dueAt:original.dueAt+60000}));
    await data.recordPush(first,'queued',false);
    const [second]=await data.pushPlans();
    assert.equal(second.revision,2);
    assert.ok(second.pending);
    assert.equal(second.due,original.dueAt+60000);
    assert.equal(second.id,first.id);
    await data.toggleTask(original.id);
    await data.recordPush(second,'queued',false);
    const [cancel]=await h.load().pushPlans();
    assert.equal(cancel.due,null);
    assert.equal(cancel.revision,3);
    assert.ok(cancel.pending);
    await data.toggleTask(original.id);
    assert.equal((await data.pushPlans())[0].due,null);
    await data.setPush(original.id,second.due);
    const exported=await data.exportTasks();
    assert.ok(!exported.includes(device.secret) && !exported.includes(first.id));
    h.state.abortNext=true;
    await assert.rejects(data.deleteTask(original.id));
    assert.equal((await data.pushPlans())[0].due,second.due);
    assert.equal((await data.listTasks()).length,1);
    await data.deleteTask(original.id);
    const reopened=h.load();
    assert.equal((await reopened.listTasks()).length,0);
    assert.equal((await reopened.pushPlans())[0].due,null);
    assert.equal((await reopened.pushDevice(false)).secret,device.secret);
  } finally { h.close(); }
});

test('backup: preview, reject partial input, merge once without overwriting or importing push data',async()=>{
  const h=harness();
  try {
    const data=h.load();
    const a=await data.createTask(input({title:'旧标题'}));
    const b=await data.createTask(input({title:'第二件'}));
    const raw=await data.exportTasks();
    await data.updateTask(a.id,input({title:'新标题'}));
    await data.deleteTask(b.id);
    assert.deepEqual(plain(await data.previewBackup(raw)),{total:2,fresh:1});
    const invalid=JSON.parse(raw);
    invalid.tasks.push({...a,id:'bad',title:''});
    await assert.rejects(data.restoreBackup(JSON.stringify(invalid)));
    assert.equal((await data.listTasks()).length,1);
    h.state.abortNext=true;
    await assert.rejects(data.restoreBackup(raw));
    assert.equal((await data.listTasks()).length,1);
    assert.equal(await data.restoreBackup(raw),1);
    assert.equal(await data.restoreBackup(raw),0);
    assert.equal((await data.listTasks()).find(t=>t.id===a.id).title,'新标题');
    assert.equal((await data.pushPlans()).length,0);
  } finally {h.close();}
});
test('work: only one active task, pause cue survives reload, interrupted write rolls back and one child returns',async()=>{
  const h=harness();
  try {
    const data=h.load();
    const a=await data.createTask(input());
    const b=await data.createTask(input());
    await data.work(a.id,{kind:'start'});
    await assert.rejects(h.load().work(b.id,{kind:'start'}),/先暂停/);
    await data.work(a.id,{kind:'pause',cue:'写完第二段',next:'写第三段'});
    const restored=h.load();
    assert.equal((await restored.listTasks()).find(t=>t.id===a.id).progress.cue,'写完第二段');
    await restored.work(a.id,{kind:'start'});
    h.state.abortNext=true;
    await assert.rejects(restored.work(a.id,{kind:'interrupt',title:'取快递'}));
    const tasks=await data.listTasks();
    assert.equal(tasks.length,2);
    assert.equal(tasks.find(t=>t.id===a.id).progress.mode,'active');
    const [parent,child]=await data.work(a.id,{kind:'interrupt',title:'取快递'});
    assert.equal(child.progress.returnTo,parent.id);
    assert.equal(parent.progress.next,'写第三段');
    await assert.rejects(data.work(child.id,{kind:'interrupt',title:'又一件'}));
    await data.toggleTask(child.id);
    const [back]=await data.work(a.id,{kind:'start'});
    assert.equal(back.progress.events.at(-1).kind,'resume');
    await data.work(a.id,{kind:'restart',next:'先写一句'});
    const [step]=await data.work(a.id,{kind:'step'});
    assert.equal(step.progress.next,'');
    assert.equal(step.completedAt,null);
    const raw=await data.exportTasks();
    assert.equal(JSON.parse(raw).schemaVersion,3);
    await data.deleteTask(a.id);
    await data.restoreBackup(raw);
    assert.equal((await data.listTasks()).find(t=>t.id===a.id).progress.mode,'paused');
  } finally {h.close();}
});

test('a temporary task can be interrupted once its parent is deleted or completed', async () => {
  for (const operation of ['deleteTask', 'toggleTask']) {
    const h = harness();
    try {
      const data = h.load();
      const original = await data.createTask(input());
      await data.work(original.id, {kind:'start'});
      const [, child] = await data.work(original.id, {kind:'interrupt', title:'取快递'});
      await data[operation](original.id);
      const [paused, next] = await data.work(child.id, {kind:'interrupt', title:'接电话'});
      assert.equal(paused.progress.returnTo, undefined);
      assert.equal(next.progress.returnTo, child.id);
    } finally { h.close(); }
  }
});

test('PWA storage: choosing and starting one thought is atomic and cannot replace current work',async()=>{
  const h=harness();
  try{
    const a=h.load(), b=h.load();
    const items=[{title:'回电话',bucket:'today'},{title:'写信',bucket:'later'}];
    await assert.rejects(a.createThoughts(items.slice(1),true),/先选/);
    const saved=await a.createThoughts(items,true);
    assert.equal(saved[0].progress.events[0].kind,'start');
    assert.equal(saved[1].progress,undefined);
    await assert.rejects(b.createThoughts(items,true),/进行中/);
    assert.equal((await b.listTasks()).length,2);
    await b.createThoughts([{title:'取书',bucket:'later'}]);
    assert.equal((await a.listTasks()).length,3);
  }finally{h.close();}
});


test('plan: stale saves and duplicate steps cannot advance, restore keeps position but pauses',async()=>{
  const h=harness(),target=harness();
  try{
    const db=h.load(),second=h.load();
    const task=await db.createTask(input());
    const rows=[{id:'a',title:'提纲',done:false,parts:[]},
      {id:'b',title:'写作',done:false,parts:[{id:'c',title:'论点',done:false},{id:'d',title:'证据',done:false}]}];
    const saved=await db.savePlan(task,rows);
    await assert.rejects(second.savePlan(task,[]),/进度/);
    const [started]=await db.work(task.id,{kind:'start'});
    const command={kind:'step',stepId:'a',revision:started.revision};
    const [first]=await db.work(task.id,command);
    await assert.rejects(second.work(task.id,command),/变化/);
    await assert.rejects(db.savePlan(first,[]),/保留/);
    const [part]=await db.work(task.id,{kind:'step',stepId:'c',revision:first.revision});
    assert.equal(part.plan[1].done,false);
    const raw=await db.exportTasks(),copy=target.load();
    const bad=JSON.parse(raw);
    bad.tasks[0].plan[1].parts[0].id='a';
    await assert.rejects(copy.restoreBackup(JSON.stringify(bad)),/核对步骤/);
    assert.equal(await copy.restoreBackup(raw),1);
    const [restored]=await copy.listTasks();
    assert.equal(restored.progress.mode,'paused');
    assert.deepEqual(plain(restored.plan),plain(part.plan));
    const [last]=await db.work(task.id,{kind:'step',stepId:'d',revision:part.revision});
    assert.equal(last.plan[1].done,true);
    assert.equal(last.completedAt,null);
    await assert.rejects(db.savePlan(saved,[]),/进度/);
  }finally{h.close();target.close();}
});
test('work timer: excludes pauses, interruptions and stuck time, deduplicates reason changes',()=>{
  const {advance,stats}=load('pwa/src/work.ts');
  let row={...input(),completedAt:null};
  const act=(at,kind,extra={})=>{row=advance(row,{kind,...extra},at);};
  act(0,'start');act(100,'stuck');act(200,'stuck');act(300,'continue');
  act(500,'pause',{cue:'',next:''});act(600,'start');act(800,'interrupt',{title:'插入'});
  act(1000,'start');act(1100,'disrupted');act(1150,'disrupted');act(1200,'restart',{next:'继续'});
  assert.deepEqual(plain(stats(row.progress,1300)),{ms:700,stuck:1,interrupts:2,pauses:1,uncertain:false});
  assert.equal(stats(row.progress,99999999).uncertain,true);
});


test('memory: settings persist separately, clearing removes edits and keeps the plan',async()=>{
  const h=harness();
  try{
    const db=h.load(),task=await db.createTask(input());
    const row={id:'one',title:'write',done:false,parts:[]};
    const first=await db.savePlan(task,[row]);
    await db.savePlan(first,[{...row,parts:[{id:'a',title:'a',done:false},{id:'b',title:'b',done:false}]}],Date.now()-10);
    assert.equal((await db.listTasks())[0].adoptions[0].id,'a');
    assert.ok(!(await db.exportTasks()).includes('adoptions'));
    assert.equal((await db.listTasks())[0].paceEdits[0].direction,1);
    assert.ok(!(await db.exportTasks()).includes('paceEdits'));
    const prefs={enabled:false,since:Date.now(),minutes:10};
    await db.memoryPreferences(prefs);
    assert.deepEqual(plain(await h.load().memoryPreferences()),prefs);
    const [after]=await db.listTasks();
    assert.equal(after.paceEdits,undefined);
    assert.equal(after.adoptions,undefined);
    assert.equal(after.plan[0].parts.length,2);
    await db.savePlan(after,[row],Date.now());
    assert.equal((await db.listTasks())[0].adoptions,undefined);
    assert.equal((await db.listTasks())[0].paceEdits,undefined);
  }finally{h.close();}
});


test('agent: changing the title invalidates a draft and preserves the new title',async()=>{
  const h=harness();
  try{
    const db=h.load(),snapshot=await db.createTask(input());
    await db.updateTask(snapshot.id,input({title:'新任务'}));
    await assert.rejects(db.savePlan(snapshot,[]),/进度/);
    assert.equal((await db.listTasks())[0].title,'新任务');
  }finally{h.close();}
});

test('继续提醒仅选当前停滞，不催临时任务、普通收集、已重启或临近截止的任务',()=>{
  const {decide}=load('pwa/src/nudges.ts');
  const at=new Date(2026,11,18,11).getTime(),m=60000;
  const task={id:'paper',bucket:'today',completedAt:null};
  const work=(kind,mode='active')=>({...task,progress:{mode,events:[{kind,at}]}});
  const next=(tasks,plans=[])=>decide(tasks,plans,{enabled:true},at).next;
  assert.equal(next([task]),undefined);
  assert.equal(next([{...task,firstAt:at}]).due,at+120*m);
  assert.equal(next([work('pause','paused')]).due,at+30*m);
  assert.equal(next([work('stuck')]).due,at+15*m);
  assert.equal(next([work('interrupt','paused'),{...work('start'),temporary:true}]),undefined);
  for(const kind of ['resume','step','restart','continue'])assert.equal(next([work(kind)]),undefined);
  assert.equal(next([work('stuck')],[{due:at+25*m}]),undefined);
  assert.equal(next([{...task,firstAt:at+9*60*m}]),undefined);
  assert.equal(next([{...task,firstAt:at-86400000}]),undefined);
  assert.equal(next([{...task,firstAt:at,bucket:'later'}]),undefined);
});
test('继续提醒计数跨重载去重、主动稍后、静音与跨天复位',()=>{
  const {decide}=load('pwa/src/nudges.ts');
  const at=new Date(2026,11,18,11).getTime(),m=60000;
  const task={id:'x',bucket:'today',completedAt:null,firstAt:at};
  let prefs={enabled:true},plans=[];
  function advance(now,choice){
    const res=decide([task],plans,prefs,now,choice);
    prefs=res.prefs;
    if(res.next?.due!==plans[0]?.due)plans=[{...res.next,taskId:'@resume',revision:(plans[0]?.revision||0)+1}];
    return res.next?.due;
  }
  assert.equal(advance(at),at+120*m);
  advance(at+121*m);
  assert.equal(advance(at+121*m,'later'),at+151*m);
  assert.equal(prefs.count,1);
  advance(at+152*m);
  assert.equal(advance(at+152*m,'later'),undefined);
  assert.equal(prefs.count,2);
  advance(at+152*m,'mute');
  assert.ok(prefs.muted);
  advance(at+86400000);
  assert.equal(prefs.count,0);
  assert.equal(prefs.muted,undefined);
});
test('继续提醒默认关闭、离线撤销、旧响应无效且不覆盖到期推送',async()=>{
  const h=harness(), db=h.load(),clock=Date.now;
  Date.now=()=>new Date(2026,11,18,11).getTime();
  try{
    const [task]=await db.createThoughts([{title:'写论文',bucket:'today'}]);
    assert.equal((await db.reconcile()).enabled,false);
    await db.updateTask(task.id,input({title:'写论文',dueAt:Date.now()+3600000}));
    await db.setPush(task.id,Date.now()+3600000);
    await db.reconcile('on');
    const read=async()=>(await db.pushPlans()).find(p=>p.taskId==='@resume');
    const old=await read();
    assert.equal(old.target,task.id);
    assert.ok(old.pending);
    await db.work(task.id,{kind:'start'});
    await db.recordPush(old,'queued',false);
    const cancel=await read();
    assert.ok(cancel.pending);
    assert.equal(cancel.due,null);
    assert.equal(cancel.revision,old.revision+1);
    assert.equal((await db.pushPlans()).find(p=>p.taskId===task.id).due,Date.now()+3600000);
    await db.work(task.id,{kind:'stuck'});
    await db.reconcile();
    assert.equal((await read()).due,Date.now()+900000);
    await db.deleteTask(task.id);
    assert.equal((await read()).due,null);
  }finally{Date.now=clock;h.close();}
});

test('切换任务需要匹配当前任务，原子暂停并保留断点',async()=>{
  const h=harness(),db=h.load();
  try{
    const [a,b]=await db.createThoughts([{title:'论文',bucket:'today'},{title:'买菜',bucket:'later'}],true);
    await db.work(a.id,{kind:'restart',next:'给段落加例子'});
    await assert.rejects(db.work(b.id,{kind:'start'},'wrong'));
    const [started,paused]=await db.work(b.id,{kind:'start'},a.id);
    assert.equal(paused.progress.mode,'paused');
    assert.equal(paused.progress.next,'给段落加例子');
    assert.equal(started.progress.mode,'active');
    assert.equal((await db.listTasks()).filter(t=>t.progress.mode==='active').length,1);
  }finally{h.close();}
});
test('情绪回应保留行动选择，不给无关或明确否认情绪的输入贴标签',()=>{
  const {reassurance}=load('pwa/src/guidance.ts');
  assert.match(reassurance('我好累'),/歇/);
  assert.match(reassurance('刚刚被打断'),/注意力/);
  assert.equal(reassurance('今天不累'), '');
  assert.equal(reassurance('买鸡蛋'), '');
});

test('截止推送按设备同意，覆盖现有与新任务，关闭后不再自动安排',async()=>{
  const h=harness(),db=h.load(),dueAt=Date.now()+3600000;
  try{
    const a=await db.createTask(input({dueAt}));
    const scheduled=async()=> (await db.pushPlans()).filter(p=>p.due!==null).map(p=>p.taskId);
    assert.equal(await db.deadlineSetting(),false);
    assert.equal((await scheduled()).length,0);
    await db.deadlineSetting(true);
    assert.ok((await scheduled()).includes(a.id));
    await db.createTask(input({dueAt:Date.now()+91*86400000}));
    const b=await db.createTask(input({dueAt}));
    assert.equal((await scheduled()).length,2);
    await db.toggleTask(a.id);
    assert.equal((await scheduled())[0],b.id);
    await db.toggleTask(a.id);
    assert.equal((await scheduled()).length,2);
    await db.deadlineSetting(false);
    await db.createTask(input({dueAt}));
    assert.equal((await scheduled()).length,0);
    assert.ok((await db.pushPlans()).every(p=>p.pending));
  }finally{h.close();}
});

test('长期提醒最多三件，完成腾出位置，撤销和导入也不能超限',async()=>{
  const h=harness(),db=h.load();
  try{
    const add=n=>db.createTask(input({title:'长期'+n}),true);
    const [a,b,c]=await Promise.all([add(1),add(2),add(3)]);
    assert.equal(a.pinned,true);
    await assert.rejects(add(4),/长期提醒/);
    const saved=await db.exportTasks();
    await db.toggleTask(a.id);
    const d=await add(4);
    await assert.rejects(db.toggleTask(a.id),/长期提醒/);
    await db.deleteTask(a.id);
    await assert.rejects(db.restoreBackup(saved),/长期提醒/);
    await db.toggleTask(d.id);
    await db.restoreBackup(saved);
    assert.equal((await db.listTasks()).filter(t=>t.pinned&&!t.completedAt).length,3);
    assert.equal((await db.pushPlans()).length,0);
  }finally{h.close();}
});
test('统一通知同步来信与继续提醒，过期回执不能覆盖离线关闭',async()=>{
  const h=harness(),db=h.load();
  try{
    await db.deadlineSetting(true,540);
    const on=await db.letterState();
    assert.equal(on.minute,540);
    assert.equal((await db.reconcile()).enabled,true);
    await db.deadlineSetting(false,540);
    assert.equal((await db.reconcile()).enabled,false);
    const off=await db.letterState(on.id);
    assert.equal(off.pending,true);
    assert.equal(off.enabled,false);
    assert.equal((await db.letterState(off.id)).pending,false);
  }finally{h.close();}
});

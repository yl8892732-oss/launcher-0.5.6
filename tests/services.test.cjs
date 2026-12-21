'use strict';
// Contract tests: real service source transpiled in a VM; native APIs are explicit stubs.
const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const { createRequire } = require('node:module');
const { randomUUID } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const root = path.resolve(__dirname, '..');
const ts = createRequire(path.join(root, 'pwa/package.json'))('typescript');

function load(name, stubs = {}, warnings = []) {
  const filename = path.join(root, 'app/src', name + '.ts');
  const code = ts.transpileModule(fs.readFileSync(filename, 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 }, fileName: filename,
  }).outputText;
  const module = { exports: {} };
  vm.runInNewContext(code, {
    module, exports: module.exports, Date, Map, Set, Promise,
    console: { warn: (...args) => warnings.push(args) },
    require: id => {
      if (Object.hasOwn(stubs, id)) return stubs[id];
      if (id === './domain') return load('domain');
      throw new Error('Unexpected native dependency: ' + id);
    },
  }, { filename });
  return module.exports;
}
const NOW = Date.now();
function task(overrides = {}) {
  return { id: 'a', title: '下一步', notes: '', bucket: 'later', dueAt: null,
    reminderAt: NOW + 3600000, completedAt: null, notificationId: null,
    createdAt: NOW, updatedAt: NOW, ...overrides };
}
function nativeNotifications(options = {}) {
  const state = { requests: [...(options.scheduled || [])], calls: [], asked: 0 };
  const api = {
    AndroidImportance: { DEFAULT: 3 }, IosAuthorizationStatus: { PROVISIONAL: 3 },
    SchedulableTriggerInputTypes: { DATE: 'date' },
    setNotificationHandler: handler => { state.handler = handler; },
    setNotificationChannelAsync: async () => { state.calls.push('channel'); },
    getPermissionsAsync: async () => ({ granted: options.granted !== false, ios: options.ios }),
    requestPermissionsAsync: async () => { state.asked++; state.calls.push('permission'); return { granted: true }; },
    getAllScheduledNotificationsAsync: async () => [...state.requests],
    cancelScheduledNotificationAsync: async id => {
      state.calls.push('cancel:' + id);
      if (options.cancelFails) throw new Error('cancel unavailable');
      state.requests = state.requests.filter(request => request.identifier !== id);
    },
    scheduleNotificationAsync: async request => {
      state.calls.push('schedule:' + request.identifier);
      if (options.scheduleFails) throw new Error('scheduler unavailable');
      state.requests = state.requests.filter(item => item.identifier !== request.identifier);
      state.requests.push(request);
      return request.identifier;
    },
  };
  return { api, state, service: load('notifications', { 'expo-notifications': api, 'react-native': { Platform: { OS: 'android' } } }) };
}
function request(t = task(), identifier = 'launcher-task:' + t.id) {
  return { identifier, content: { title: t.title, data: { owner: 'launcher-task-v1', taskId: t.id, reminderAt: t.reminderAt } }, trigger: { type: 'date', date: t.reminderAt } };
}

test('notifications: denied permission cancels owned plans without prompting; unrelated plan untouched', async () => {
  const unrelated = { identifier: 'other-feature', content: { title: 'other' } };
  const { service, state } = nativeNotifications({ granted: false, scheduled: [request(), unrelated] });
  const result = await service.reconcile([task()], NOW);
  assert.equal(result.notificationIds.get('a'), null);
  assert.equal(state.asked, 0);
  assert.equal(state.requests.length, 1);
  assert.equal(state.requests[0].identifier, unrelated.identifier);
});
test('notifications: create uses DATE bestEffort, foreground handler, explicit permission follows channel', async () => {
  const { service, state } = nativeNotifications();
  const result = await service.reconcile([task()], NOW);
  assert.equal(result.notificationIds.get('a'), 'launcher-task:a');
  assert.equal(state.requests[0].trigger.type, 'date');
  assert.equal(state.requests[0].trigger.delivery, 'bestEffort');
  assert.equal(state.requests[0].content.body, undefined);
  assert.equal(state.asked, 0);
  const behavior = await state.handler.handleNotification();
  assert.equal(behavior.shouldShowBanner, true);
  assert.equal(behavior.shouldPlaySound, true);
  await service.requestPermission();
  assert.equal(state.asked, 1);
  assert.deepEqual(state.calls.slice(-2), ['channel', 'permission']);
});
test('notifications: recover unrecorded identifier and reuse matching plan without duplicates', async () => {
  const { service, state } = nativeNotifications({ scheduled: [request()] });
  const result = await service.reconcile([task()], NOW);
  assert.equal(result.notificationIds.get('a'), 'launcher-task:a');
  assert.equal(state.calls.some(call => call.startsWith('schedule:')), false);
  assert.equal(state.calls.some(call => call.startsWith('cancel:')), false);
});
test('notifications: changed time/title cancels old before scheduling new; orphan cleared', async () => {
  const { service, state } = nativeNotifications({ scheduled: [request(), request(task({ id: 'orphan' }))] });
  const changed = task({ title: '新标题', reminderAt: NOW + 7200000 });
  const result = await service.reconcile([changed], NOW);
  assert.equal(result.errors.length, 0);
  assert.ok(state.calls.indexOf('cancel:launcher-task:a') < state.calls.indexOf('schedule:launcher-task:a'));
  assert.ok(state.calls.includes('cancel:launcher-task:orphan'));
  assert.equal(state.requests.length, 1);
  assert.equal(state.requests[0].content.title, changed.title);
});
test('notifications: completion and elapsed reminder cancel without replay; provisional iOS can schedule', async () => {
  const { service, state } = nativeNotifications({ scheduled: [request(), request(task({ id: 'expired' }))] });
  await service.reconcile([task({ completedAt: NOW }), task({ id: 'expired', reminderAt: NOW - 1 })], NOW);
  assert.equal(state.requests.length, 0);
  const provisional = nativeNotifications({ granted: false, ios: { status: 3 } });
  assert.equal((await provisional.service.reconcile([task()], NOW)).notificationIds.get('a'), 'launcher-task:a');
});
test('notifications: cancellation failure blocks replacement, scheduling failure retains null and error', async () => {
  const cancel = nativeNotifications({ scheduled: [request()], cancelFails: true });
  const result = await cancel.service.reconcile([task({ reminderAt: NOW + 7200000 })], NOW);
  assert.equal(result.notificationIds.get('a'), null);
  assert.equal(result.errors.length, 1);
  assert.equal(cancel.state.calls.some(call => call.startsWith('schedule:')), false);
  const schedule = nativeNotifications({ scheduleFails: true });
  const failed = await schedule.service.reconcile([task()], NOW);
  assert.equal(failed.notificationIds.get('a'), null);
  assert.equal(failed.errors.length, 1);
});

// A real SQLite engine/filesystem exercises SQL, constraints, migration and reopening.
function databaseHarness() {
  const testRoot = path.join(root, '.cache', 'service-tests');
  fs.mkdirSync(testRoot, { recursive: true });
  const directory = fs.mkdtempSync(path.join(testRoot, 'launcher-service-test-'));
  const filename = path.join(directory, 'tasks.db');
  const connections = [];
  const state = { active: 0, maxActive: 0, failNextInsert: false, bindings: [] };
  const sqlite = {
    openDatabaseAsync: async () => {
      const connection = new DatabaseSync(filename);
      connections.push(connection);
      async function query(sql, params, kind) {
        state.active++;
        state.maxActive = Math.max(state.maxActive, state.active);
        try {
          // Force an async yield so accidental overlap is observable.
          await Promise.resolve();
          if (state.failNextInsert && sql.startsWith('INSERT')) {
            state.failNextInsert = false;
            throw new Error('injected disk write failure');
          }
          state.bindings.push({ sql, params });
          const statement = connection.prepare(sql);
          return statement[kind](...params);
        } finally { state.active--; }
      }
      return {
        execAsync: async sql => connection.exec(sql),
        runAsync: (sql, ...params) => query(sql, params, 'run'),
        getFirstAsync: async (sql, ...params) => (await query(sql, params, 'get')) || null,
        getAllAsync: (sql, ...params) => query(sql, params, 'all'),
        closeAsync: async () => { connection.close(); connections.splice(connections.indexOf(connection), 1); },
        withTransactionAsync: async fn => {
          connection.exec('BEGIN');
          try { await fn(); connection.exec('COMMIT'); }
          catch (error) { connection.exec('ROLLBACK'); throw error; }
        },
      };
    },
  };
  return {
    sqlite, state, filename,
    close: () => { while (connections.length) connections.pop().close(); },
    cleanup: () => {
      while (connections.length) connections.pop().close();
      const resolved = path.resolve(directory);
      assert.equal(path.dirname(resolved), path.resolve(testRoot));
      assert.ok(path.basename(resolved).startsWith('launcher-service-test-'));
      fs.rmSync(resolved, { recursive: true });
    },
  };
}
const input = (overrides = {}) => ({ title: '任务', notes: '', bucket: 'today', dueAt: null, reminderAt: null, ...overrides });
function dataService(harness, notifications = { reconcile: async tasks => ({ notificationIds: new Map(tasks.map(t => [t.id, null])), errors: [] }) }, warnings) {
  return load('data', { 'expo-sqlite': harness.sqlite, 'expo-crypto': { randomUUID }, './notifications': notifications }, warnings);
}

test('data: migration, quoted input parameterization, CRUD and real database reopen preserve task', async () => {
  const harness = databaseHarness();
  try {
    let data = dataService(harness);
    await data.initDatabase();
    const text = "  O'Brien'); DROP TABLE tasks; --  ";
    const created = await data.createTask(input({ title: text, notes: "备注 ' ? ; 中文" }));
    assert.equal(created.title, text.trim());
    assert.equal(created.notes, "备注 ' ? ; 中文");
    assert.equal(created.completedAt, null);
    assert.ok(created.id);
    assert.ok(harness.state.bindings.find(call => call.sql.startsWith('INSERT') && call.params.includes(text.trim())));
    harness.close();
    data = dataService(harness); // New module state and fresh SQLite connection, same on-disk file.
    await data.initDatabase();
    let rows = await data.listTasks();
    assert.equal(rows.length, 1);
    assert.equal(rows[0].id, created.id);
    assert.equal(rows[0].title, text.trim());
    const updated = await data.updateTask(created.id, input({ title: '编辑', notes: '持久化', bucket: 'later', dueAt: NOW - 1000 }));
    assert.equal(updated.createdAt, created.createdAt);
    assert.equal(updated.bucket, 'later');
    assert.equal(updated.dueAt, NOW - 1000);
    assert.notEqual((await data.toggleTask(created.id)).completedAt, null);
    assert.equal((await data.toggleTask(created.id)).completedAt, null);
    await data.deleteTask(created.id);
    assert.equal((await data.listTasks()).length, 0);
    await assert.rejects(data.updateTask(created.id, input()), /任务不存在/);
  } finally { harness.cleanup(); }
});
test('data: concurrent writes serialize; failed validation and disk write do not poison queue; input snapshotted', async () => {
  const harness = databaseHarness();
  try {
    const data = dataService(harness);
    await data.initDatabase();
    harness.state.failNextInsert = true;
    const mutable = input({ title: 'snapshot' });
    const operations = [data.createTask(input({ title: '' })), data.createTask(input()), data.createTask(mutable), ...Array.from({ length: 10 }, (_, i) => data.createTask(input({ title: String(i) })))];
    mutable.title = '';
    const results = await Promise.allSettled(operations);
    assert.equal(results[0].status, 'rejected');
    assert.equal(results[1].status, 'rejected');
    assert.match(String(results[1].reason), /injected disk write failure/);
    assert.equal(results[2].status, 'fulfilled');
    assert.equal(results[2].value.title, 'snapshot');
    assert.equal((await data.listTasks()).length, 11);
    assert.equal(harness.state.maxActive, 1);
  } finally { harness.cleanup(); }
});
test('data + notifications: failed scheduling keeps saved task; later reconcile repairs ID; completion/delete cancel', async () => {
  const harness = databaseHarness();
  const native = nativeNotifications({ scheduleFails: true });
  const warnings = [];
  try {
    const data = dataService(harness, native.service, warnings);
    const created = await data.createTask(input({ reminderAt: Date.now() + 3600000 }));
    assert.equal(created.notificationId, null);
    assert.equal((await data.listTasks()).length, 1);
    assert.ok(warnings.length);
    assert.match(data.getReminderWarnings()[0], /未能安排/);
    // Swap the mutable stub implementation, not production source.
    native.api.scheduleNotificationAsync = async request => { native.state.requests.push(request); return request.identifier; };
    await data.reconcileReminders();
    assert.equal((await data.listTasks())[0].notificationId, 'launcher-task:' + created.id);
    assert.equal(data.getReminderWarnings().length, 0);
    await data.toggleTask(created.id);
    assert.equal(native.state.requests.length, 0);
    await data.toggleTask(created.id);
    assert.equal(native.state.requests.length, 1);
    await data.deleteTask(created.id);
    assert.equal(native.state.requests.length, 0);
  } finally { harness.cleanup(); }
});
test('data: notification API outage preserves persisted task and clears unverified scheduled state', async () => {
  const harness = databaseHarness();
  let outage = false;
  const warnings = [];
  try {
    const data = dataService(harness, { reconcile: async tasks => {
      if (outage) throw new Error('OS notification API unavailable');
      return { notificationIds: new Map(tasks.map(t => [t.id, 'notification:' + t.id])), errors: [] };
    } }, warnings);
    const created = await data.createTask(input({ reminderAt: Date.now() + 3600000 }));
    assert.equal(created.notificationId, 'notification:' + created.id);
    outage = true;
    const updated = await data.updateTask(created.id, input({ title: '仍能保存', reminderAt: created.reminderAt }));
    assert.equal(updated.title, '仍能保存');
    assert.equal(updated.notificationId, null);
    assert.equal((await data.listTasks()).length, 1);
    assert.ok(warnings.length);
  } finally { harness.cleanup(); }
});
test('data: failed cancellation remains visible after delete; next successful reconcile clears warning', async () => {
  const harness = databaseHarness();
  const options = {};
  const native = nativeNotifications(options);
  try {
    const data = dataService(harness, native.service);
    const created = await data.createTask(input({ reminderAt: Date.now() + 3600000 }));
    assert.equal(data.getReminderWarnings().length, 0);
    options.cancelFails = true;
    await data.deleteTask(created.id);
    assert.equal((await data.listTasks()).length, 0);
    assert.equal(native.state.requests.length, 1); // OS cancellation truly failed.
    assert.match(data.getReminderWarnings()[0], /旧提醒未能取消/);
    const snapshot = data.getReminderWarnings();
    snapshot.length = 0;
    assert.equal(data.getReminderWarnings().length, 1); // External callers cannot clear it.
    options.cancelFails = false;
    await data.reconcileReminders();
    assert.equal(native.state.requests.length, 0);
    assert.equal(data.getReminderWarnings().length, 0);
  } finally { harness.cleanup(); }
});

test('data: newer schema refuses migration without clearing preexisting data', async () => {
  const harness = databaseHarness();
  try {
    const connection = new DatabaseSync(harness.filename);
    connection.exec('CREATE TABLE sentinel(value TEXT); INSERT INTO sentinel VALUES (\'keep\'); PRAGMA user_version=99');
    connection.close();
    await assert.rejects(dataService(harness).initDatabase(), /数据库版本较新/);
    const reopened = new DatabaseSync(harness.filename);
    try { assert.equal(reopened.prepare('SELECT value FROM sentinel').get().value, 'keep'); }
    finally { reopened.close(); }
  } finally { harness.cleanup(); }
});

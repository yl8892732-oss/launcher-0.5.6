import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { calendarFile, canShareCalendar, downloadCalendar, shareCalendar } from '../pwa/src/calendar-transfer.ts';
const now=Date.UTC(2026,11,11,15);
const task={id:'export-test',title:'私人标题不进文件名',notes:'敏感备注',bucket:'today',dueAt:now+3600000,reminderAt:null,notificationId:null,completedAt:null,createdAt:now,updatedAt:now};
async function globals(values, run) {
  const previous=Object.fromEntries(Object.keys(values).map(k=>[k,Object.getOwnPropertyDescriptor(globalThis,k)]));
  for(const [key,value] of Object.entries(values))Object.defineProperty(globalThis,key,{configurable:true,value});
  try { return await run(); } finally { for(const [key,descriptor] of Object.entries(previous)) { if(descriptor)Object.defineProperty(globalThis,key,descriptor);else delete globalThis[key]; } }
}
test('calendar handoff: generic filename and calendar MIME, private notes excluded',async()=>{
  const file=calendarFile(task,{now});
  assert.equal(file.name,'launcher-deadline.ics'); assert.equal(file.type,'text/calendar;charset=utf-8');
  assert.ok(!(await file.text()).includes('敏感备注'));
});
test('calendar handoff: actual file capability detection missing/false/throw safely degrades',async()=>{
  const file=calendarFile(task,{now});
  for(const navigator of [{},{share(){},canShare(){return false;}},{share(){},canShare(){throw Error('unsupported');}}]) {
    await globals({navigator},()=>assert.equal(canShareCalendar(file),false));
  }
});
test('calendar handoff: successful share only means handed off; uses exact File',async()=>{
  const file=calendarFile(task,{now}); let sent;
  await globals({navigator:{canShare:({files})=>files[0]===file,share:(data)=>{sent=data;return Promise.resolve();}}},async()=>{
    assert.equal(await shareCalendar(file),'handed-off');assert.deepEqual(sent,{files:[file]});
  });
});
test('calendar handoff: cancellation is not success and other failure is recoverable',async()=>{
  const file=calendarFile(task,{now});
  await globals({navigator:{canShare:()=>true,share:()=>Promise.reject(Object.assign(Error('cancel'),{name:'AbortError'}))}},async()=>assert.equal(await shareCalendar(file),'cancelled'));
  await globals({navigator:{canShare:()=>true,share:()=>Promise.reject(Error('transport'))}},async()=>assert.rejects(shareCalendar(file),/分享未完成/));
  await globals({navigator:{}},async()=>assert.rejects(shareCalendar(file),/暂不支持/));
});
test('calendar handoff: downloader cleans anchor and delays URL revocation even on error',async()=>{
  const file=calendarFile(task,{now});
  const originalCreate=URL.createObjectURL, originalRevoke=URL.revokeObjectURL;
  let click=0,remove=0,callback,delay,revoked;
  URL.createObjectURL=()=> 'blob:local-test';URL.revokeObjectURL=url=>{revoked=url;};
  const anchor={click(){click++;},remove(){remove++;}};
  try {
    await globals({document:{createElement:()=>anchor,body:{appendChild(){}}},window:{setTimeout(fn,ms){callback=fn;delay=ms;}}},()=>{
      downloadCalendar(file); assert.equal(anchor.download,'launcher-deadline.ics');assert.equal(click,1);assert.equal(remove,1);
      assert.equal(revoked,undefined);assert.equal(delay,60000);callback();assert.equal(revoked,'blob:local-test');
      anchor.click=()=>{throw Error('download denied');};assert.throws(()=>downloadCalendar(file),/denied/);assert.equal(remove,2);
    });
  } finally { URL.createObjectURL=originalCreate;URL.revokeObjectURL=originalRevoke; }
});
test('任务详情移除日历导出和逐项推送',()=>{
  const app=readFileSync(new URL('../pwa/src/App.tsx',import.meta.url),'utf8');
  assert.doesNotMatch(app,/CalendarTransfer|PushReminder|交给系统日历/);
  assert.match(app,/全部通知/);
});

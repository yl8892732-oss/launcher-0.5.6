import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCalendarEvent } from '../pwa/src/calendar.ts';
const now = Date.UTC(2026, 11, 11, 15, 0);
const task = { id:'calendar-task', title:'测试截止', notes:'私密备注', bucket:'later', dueAt:now+3600000, reminderAt:null, notificationId:null, createdAt:now, updatedAt:now, completedAt:null };
const unfold = text => text.replace(/\r\n /g, '');
test('calendar: UTC deadline point event, stable UID, CRLF and no alarm by default', () => {
  const result=unfold(buildCalendarEvent(task,{now}));
  assert.ok(result.startsWith('BEGIN:VCALENDAR\r\nVERSION:2.0\r\n'));
  assert.ok(result.endsWith('END:VCALENDAR\r\n'));
  assert.ok(result.includes('DTSTART:20261211T160000Z\r\n'));
  assert.ok(result.includes('DTSTAMP:20261211T150000Z\r\n'));
  assert.ok(result.includes('UID:calendar-task@launcher.local\r\n'));
  assert.ok(!result.includes('VALARM')); assert.ok(!result.includes('DTEND')); assert.ok(!result.includes('DURATION'));
  assert.ok(!result.includes('私密备注'));
});
test('calendar: notes only included by explicit option; reserved text and newlines escaped', () => {
  const result=unfold(buildCalendarEvent({...task,title:'一,二;三\\四\nBEGIN:VALARM',notes:'甲\r\n乙\u0000'}, {now,includeNotes:true}));
  assert.ok(result.includes('SUMMARY:截止 · 一\\,二\\;三\\\\四\\nBEGIN:VALARM\r\n'));
  assert.ok(result.includes('甲\\n乙')); assert.ok(!result.includes('\u0000'));
  assert.equal(result.split('\r\nBEGIN:VALARM\r\n').length,1);
});
test('calendar: every physical line <=75 UTF-8 octets, Chinese/emoji never corrupted', () => {
  const title='中文🌱'.repeat(40);
  const result=buildCalendarEvent({...task,title},{now});
  for(const line of result.split('\r\n')) assert.ok(Buffer.byteLength(line,'utf8')<=75,line);
  assert.ok(unfold(result).includes(`SUMMARY:截止 · ${title}`));
  assert.equal(Buffer.from(result,'utf8').toString('utf8'),result);
});
test('calendar: opted-in future VALARM uses relative minutes and is not proof of delivery', () => {
  const result=unfold(buildCalendarEvent(task,{now,alarmMinutesBefore:10}));
  assert.ok(result.includes('BEGIN:VALARM\r\n'));
  assert.ok(result.includes('TRIGGER:-PT10M\r\n'));
  assert.ok(result.includes('导出不代表已加入日历'));
});
test('calendar: rejects elapsed/invalid requested alarms but allows unalarmed past point', () => {
  assert.throws(()=>buildCalendarEvent({...task,dueAt:now-1},{now,alarmMinutesBefore:0}),/未来/);
  assert.throws(()=>buildCalendarEvent(task,{now,alarmMinutesBefore:11}),/提前量/);
  assert.ok(buildCalendarEvent({...task,dueAt:now-60000},{now}).includes('BEGIN:VEVENT'));
});
test('calendar: refuses missing deadline, completed task, and unsupported calendar years', () => {
  assert.throws(()=>buildCalendarEvent({...task,dueAt:null},{now}),/截止时间/);
  assert.throws(()=>buildCalendarEvent({...task,completedAt:now},{now}),/已完成/);
  assert.throws(()=>buildCalendarEvent({...task,dueAt:253402300800000},{now}),/范围/);
});
test('calendar: task ID cannot inject a second content line and remains stable across title edit', () => {
  const id='x\r\nATTENDEE:someone@example.test';
  const a=unfold(buildCalendarEvent({...task,id},{now}));
  const b=unfold(buildCalendarEvent({...task,id,title:'改标题'},{now}));
  assert.equal(a.match(/^UID:.*$/m)[0],b.match(/^UID:.*$/m)[0]);
  assert.ok(!a.includes('\r\nATTENDEE:'));
  assert.throws(()=>buildCalendarEvent({...task,id:''},{now}),/标识/);
});

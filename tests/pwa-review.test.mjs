import test from 'node:test';
import assert from 'node:assert/strict';
import { monthStart, reviewMonth } from '../pwa/src/review.ts';
const at = (m,d,h=0,min=0) => new Date(2024,m-1,d,h,min).getTime();
const task = (id,completedAt) => ({id,completedAt,createdAt:at(1,1),dueAt:at(2,15)});
test('review: local midnight, leap day, empty days and chronological order',()=>{
  const data=reviewMonth([task('later',at(2,29,23,59)),task('early',at(2,29)),
    task('other',at(2,1)),task('pending',null),task('next',at(3,1)),task('prior',at(1,31,23,59))],at(2,3));
  assert.equal(data.leading,3);
  assert.equal(data.byDay.length,29);
  assert.equal(data.total,3);
  assert.equal(data.activeDays,2);
  assert.equal(data.latest,29);
  assert.deepEqual(data.byDay[28].map(t=>t.id),['early','later']);
  assert.equal(data.byDay[14].length,0);
});
test('review: December crossing and a six-row Sunday start',()=>{
  const prev=monthStart(at(1,31),-1);
  const data=reviewMonth([],prev);
  assert.equal(data.year,2023);
  assert.equal(data.month,12);
  assert.equal(monthStart(prev,1),monthStart(at(1,1)));
  assert.equal(reviewMonth([],at(12,1)).leading,6);
  assert.equal(reviewMonth([],at(12,1)).byDay.length,31);
});
test('review: undo, re-completion, deletion and local DST boundaries',()=>{
  const record=task('a',at(3,10,23,59));
  assert.equal(reviewMonth([record],at(3,1)).byDay[9].length,1);
  record.completedAt=null;
  assert.equal(reviewMonth([record],at(3,1)).total,0);
  record.completedAt=at(11,3,23,59);
  assert.equal(reviewMonth([record],at(3,1)).total,0);
  assert.equal(reviewMonth([record],at(11,1)).byDay[2].length,1);
  assert.equal(reviewMonth([],at(11,1)).total,0);
});

test('review: action history spans dates, counts returns separately from completions and never fabricates plans',()=>{
  const record={...task('a',null),progress:{events:[
    {at:at(2,29,23,58),kind:'start'},{at:at(2,29,23,59),kind:'pause'},
    {at:at(3,1),kind:'resume'},{at:at(3,1,1),kind:'restart'},{at:at(3,1,2),kind:'step'}
  ]}};
  const feb=reviewMonth([record],at(2,1));
  const mar=reviewMonth([record],at(3,1));
  assert.equal(feb.activity[28].length,1);
  assert.equal(feb.activity[28][0].events.length,2);
  assert.equal(mar.total,0);
  assert.equal(mar.activeDays,1);
  assert.equal(mar.resumed,2);
  assert.equal(mar.steps,1);
  assert.equal(reviewMonth([],at(3,1)).activeDays,0);
});

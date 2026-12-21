import test from 'node:test';
import assert from 'node:assert/strict';
import {letters,letterAt,dayNumber} from '../pwa/src/letters.mjs';
import {adjustDraft,reviewHints,sortThoughts} from '../pwa/src/sortThoughts.ts';
test('offline commands are atomic and preserve skipped rows',()=>{
  const rows=sortThoughts('回信；寄件；拿快递');
  rows[0].choice='first';
  for(const s of ['先做第二件。','第２项先做','第二条先做']){
    assert.deepEqual(adjustDraft(rows,s).rows.map(x=>x.choice),['later','first','skip']);
  }
  for(const s of ['先做第4件','第一件先做，第二件不用了','先做第三件不记','取消','第一件','第0件先做']){
    assert.equal(adjustDraft(rows,s),null);
  }
  assert.equal(adjustDraft(rows,'第一件不用了').rows[0].choice,'skip');
  assert.equal(rows[0].choice,'first');
});
test('review hints do not silently remove uncertain quotes',()=>{
  for(const text of ['小陈负责做图','牛奶已经买了','散步取消了','周五交报告，不对，改成周四交']){
    assert.ok(reviewHints([{text,source:text,choice:'skip'}],[])[0]);
  }
  assert.deepEqual(reviewHints([{text:'我负责发邀请',source:'我负责发邀请',choice:'skip'}],[]),['']);
  assert.ok(reviewHints([{text:'买菜。',choice:'skip'}],['买菜'])[0]);
  assert.deepEqual(reviewHints(sortThoughts('买菜；买菜'),[]),['','已有同名任务']);
});
test('short quotes retain ownership hints without crossing clauses or guessing repeated matches',()=>{
  const raw='小周负责订车，我来负责发邀请，拿快递。';
  const rows=['订车','发邀请','拿快递'].map(text=>({text,source:text,choice:'skip'}));
  assert.deepEqual(reviewHints(rows,[],raw),['可能由别人负责','','']);
  assert.deepEqual(reviewHints(rows,[],raw+'我也要订车。'),['','','']);
  rows[0].text='确认订车结果';
  assert.deepEqual(reviewHints(rows,[],raw),['','','']);
});
test('daily letters rotate at Beijing midnight with no repeats in 31 days',()=>{
  const t=Date.parse('2026-12-12T16:00:00Z');
  assert.equal(dayNumber(t),dayNumber(t-1)+1);
  assert.equal(new Set(letters.map((_,i)=>letterAt(dayNumber(t)+i))).size,31);
});
import {proposal} from '../reminder-worker/src/organize.mjs';
test('manual sorting preserves unstructured speech and makes no decisions',()=>{
  assert.deepEqual(sortThoughts('先休息，再说吧。再也不想加班；先吃饭').map(x=>x.choice),['skip','skip']);
  assert.equal(sortThoughts('核对1,500元，别弄错').length,1);
});
test('model proposal requires exact supporting text, deduplicates and keeps at most one first',()=>{
  const first={title:'回电话',source:'先回电话',choice:'first'};
  const second={title:'写信',source:'写信',choice:'first'};
  const res={choices:[{message:{content:JSON.stringify({items:[first,first,second]})}}]};
  assert.deepEqual(proposal(res,'先回电话，再写信').items.map(i=>i.choice),['first','skip']);
  assert.throws(()=>proposal(res,'写信'));
  assert.deepEqual(proposal({response:{items:[]}},'好累'),{items:[]});
  assert.throws(()=>proposal({response:'文字'},'草稿'));
  const title='今晚六点前订二楼会议室';
  const source='今晚六点前要订好会议室';
  assert.equal(proposal({response:{items:[{title,source}]}},source+'，改订二楼').items[0].text,title);
});

import {suggestions} from '../pwa/src/guidance.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import {taskContext,pace,observations,recall,defaults,month} from '../pwa/src/memory.ts';
const now=2*month;
function task(id,minutes,segments=6){
  const events=[{kind:'start',at:now-60000*minutes*segments}];
  for(let i=1;i<=segments;i++)events.push({kind:'step',at:events[0].at+i*minutes*60000});
  return {id,title:id,progress:{mode:'active',events,cue:id+' cue',next:''}};
}
test('short, long, cold, scattered and explicit overrides',()=>{
  const rows=observations(task('A',10),month);
  assert.equal(pace(rows,defaults,now).minutes,10);
  assert.equal(pace(rows.slice(0,4),defaults,now).minutes,0);
  assert.equal(recall([task('B',45)],defaults,now).pace.learned,45);
  assert.equal(recall([task('A',5),task('B',45)],defaults,now).pace.minutes,0);
  const manual={...defaults,minutes:40};
  assert.equal(pace(rows,manual,now).minutes,40);
  assert.equal(pace(rows,manual,now,8).minutes,8);
  assert.equal(pace(rows,defaults,now+month+1).count,0);
  const edited={...task('A',20),paceEdits:[{at:now,direction:1},{at:now,direction:1}]};
  assert.equal(recall([edited],defaults,now).pace.learned,15);
});
test('excluded intervals and clearing never erase the resume cue',()=>{
  const a=task('A',15);
  assert.equal(recall([{...a,temporary:true}],defaults,now).pace.count,0);
  for(const kind of ['interrupt','stuck','pause','disrupted']){
    const t=task('x',10,1);
    t.progress.events[1].kind=kind;
    assert.equal(observations(t,0).length,0);
  }
  assert.equal(observations(task('x',250,1),0).length,0);
  for(const prefs of [{...defaults,enabled:false},{...defaults,since:now}]){
    const state=recall([a],prefs,now+100,'A');
    assert.equal(state.pace.count,0);
    assert.equal(state.context.summary.cue,'A cue');
  }
  assert.equal(recall([],defaults,now,'A').context,undefined);
});
test('100 steps per task, bounded context is isolated and follows the current substep',()=>{
  for(const id of ['alpha','beta']){
    const a=task(id,5,99);
    a.plan=Array.from({length:100},(_,i)=>({id:id+i,title:id+i,done:i<99,parts:[]}));
    a.plan[99].parts=[{id:'part',title:'write',done:false}];
    const ctx=taskContext(a);
    assert.equal(ctx.recent.length,6);
    assert.equal(ctx.summary.covered,94);
    assert.equal(ctx.summary.lastDone,id+98);
    assert.equal(ctx.summary.next,'write');
    assert.equal(ctx.summary.current,'part');
    assert.ok(JSON.stringify(ctx).length<1000);
    assert.deepEqual(recall([a,task('unrelated',6)],defaults,now,id).context,ctx);
  }
});

test('writing guidance respects current time budget',()=>{
  const action=minutes=>suggestions('写论文','','',minutes).find(o=>o.reason==='事情太大').steps[0];
  assert.match(action(8),/一句/);
  assert.match(action(40),/一段/);
});

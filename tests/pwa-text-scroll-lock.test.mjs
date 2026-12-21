import { test } from 'node:test';
import assert from 'node:assert/strict';
import { textScrollDecision, installTextScrollLock } from '../pwa/src/text-scroll-lock.ts';
const area = (scrollHeight=1000,clientHeight=200,scrollTop=100)=>({scrollHeight,clientHeight,scrollTop});
function fixture(metrics=area()) {
  const root=new EventTarget();const textarea={...metrics};const dialog={open:true,isConnected:true};
  const cleanup=installTextScrollLock(dialog,textarea,root);
  const fire=(type,target,props={})=>{const event=new Event(type,{cancelable:true});Object.defineProperties(event,{target:{value:target},composedPath:{value:()=>[target,dialog]},...Object.fromEntries(Object.entries(props).map(([k,v])=>[k,{value:v}]))});root.dispatchEvent(event);return event;};
  const point=(x,y)=>[{identifier:1,clientX:x,clientY:y}];
  return {root,textarea,dialog,cleanup,fire,point};
}
test('text scroll: short content consumes no vertical scroll, even away from boundaries',()=>{
  assert.deepEqual(textScrollDecision(area(200,200,0),30),{native:false});
  assert.deepEqual(textScrollDecision(area(201,200,0),-30),{native:false});
});
test('text scroll: only overflowing text with room in that direction can scroll natively',()=>{
  assert.deepEqual(textScrollDecision(area(),30),{native:true});
  assert.deepEqual(textScrollDecision(area(1000,200,0),-30),{native:false,clampTo:0});
  assert.deepEqual(textScrollDecision(area(1000,200,800),30),{native:false,clampTo:800});
});
test('text scroll: crossing edge clamps inside textarea, never chains remainder to outer frame',()=>{
  assert.deepEqual(textScrollDecision(area(1000,200,790),40),{native:false,clampTo:800});
  assert.deepEqual(textScrollDecision(area(1000,200,5),-40),{native:false,clampTo:0});
});
test('text scroll: header/backdrop one-finger moves are cancelled, cleanup removes handlers',()=>{
  const f=fixture();const start=f.fire('touchstart',f.dialog,{touches:f.point(50,200)});
  assert.equal(start.defaultPrevented,false,'Passive touchstart must not pretend to cancel');
  assert.equal(f.fire('touchmove',f.dialog,{touches:f.point(50,100)}).defaultPrevented,true);
  assert.equal(f.fire('wheel',f.dialog,{deltaY:50}).defaultPrevented,true);
  f.cleanup();assert.equal(f.fire('wheel',f.dialog,{deltaY:50}).defaultPrevented,false);
});
test('text scroll: no overflow blocks textarea drag, long content permits only its internal scroll',()=>{
  const f=fixture(area(200,200,0));f.fire('touchstart',f.textarea,{touches:f.point(50,200)});
  assert.equal(f.fire('touchmove',f.textarea,{touches:f.point(50,100)}).defaultPrevented,true);
  f.textarea.scrollHeight=1000;f.textarea.scrollTop=100;
  f.fire('touchstart',f.textarea,{touches:f.point(50,200)});
  assert.equal(f.fire('touchmove',f.textarea,{touches:f.point(50,180)}).defaultPrevented,false);
  f.textarea.scrollTop=790;
  assert.equal(f.fire('touchmove',f.textarea,{touches:f.point(50,100)}).defaultPrevented,true);
  assert.equal(f.textarea.scrollTop,800);f.cleanup();
});
test('text scroll: pinch/browser zoom and horizontal caret movement are not hijacked',()=>{
  const f=fixture(area(200,200,0));f.fire('touchstart',f.textarea,{touches:f.point(50,200)});
  assert.equal(f.fire('touchmove',f.textarea,{touches:f.point(90,201)}).defaultPrevented,false);
  assert.equal(f.fire('wheel',f.dialog,{deltaY:50,ctrlKey:true}).defaultPrevented,false);
  const touches=[...f.point(50,200),{identifier:2,clientX:90,clientY:200}];
  f.fire('touchstart',f.textarea,{touches});assert.equal(f.fire('touchmove',f.textarea,{touches}).defaultPrevented,false);f.cleanup();
});
test('text scroll: hidden/disconnected editor never blocks the rest of the app',()=>{
  const f=fixture();f.dialog.open=false;assert.equal(f.fire('wheel',f.dialog,{deltaY:50}).defaultPrevented,false);
  f.dialog.open=true;f.dialog.isConnected=false;assert.equal(f.fire('wheel',f.dialog,{deltaY:50}).defaultPrevented,false);f.cleanup();
});

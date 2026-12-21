import test from 'node:test';
import assert from 'node:assert/strict';
import {readSpeech,voiceProblem} from '../pwa/src/speech.ts';

test('speech reads indexed and item-only native results without requiring iterators',()=>{
  assert.equal(readSpeech({results:{0:{0:{transcript:' 打电话 '}}}}).text,'打电话');
  const results={length:2,item:i=>({isFinal:i===0,item:()=>({transcript:['开会，','买菜'][i]})})};
  assert.deepEqual(readSpeech({results}),{text:'开会，买菜',final:false});
  assert.equal(readSpeech({results:[]}).text,'');
});
test('recognition uses one best alternative and replaces provisional wording',()=>{
  const input=(value,final)=>({results:[Object.assign([{transcript:value},{transcript:'其他候选'}],{isFinal:final})]});
  assert.deepEqual(readSpeech(input('下无',false)),{text:'下无',final:false});
  assert.deepEqual(readSpeech(input('下午',true)),{text:'下午',final:true});
});
test('common speech interruptions have different remedies',()=>{
  const cases=['not-allowed','service-not-allowed','network','no-speech','aborted','audio-capture','timeout','empty'];
  assert.equal(new Set(cases.map(voiceProblem)).size,cases.length);
});

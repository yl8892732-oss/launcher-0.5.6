// Local-only integration probe. No API keys in this process.
import assert from 'node:assert/strict';
import {randomBytes,randomUUID} from 'node:crypto';
import {pathToFileURL} from 'node:url';

export async function probe(origin,send=fetch,paid=false){
  const url=new URL(origin);
  assert.equal(url.protocol,'http:');
  assert.ok(['127.0.0.1','localhost'].includes(url.hostname));
  assert.equal(url.origin,origin);
  const config=await send(origin+'/api/agent/config',{redirect:'error'});
  assert.equal(config.status,200);
  const {provider}=await config.json();
  assert.equal(provider,paid?'deepseek':'mock','模式与测试参数不符，未提交任务');
  const headers={Origin:origin,'Content-Type':'application/json',Authorization:'Bearer '+randomBytes(32).toString('base64url')};
  const input={provider,runId:randomUUID(),taskRef:randomUUID(),revision:0,intent:'plan',
    goal:'写论文',current:{id:'task',done:0},availableMinutes:30,paceHintMinutes:10};
  const post=(body,h=headers)=>send(origin+'/api/agent/plan',{method:'POST',headers:h,
    body:JSON.stringify(body),redirect:'error',signal:AbortSignal.timeout(35000)});
  if(!paid){
    for(const [body,h,code] of [
      [input,{...headers,Origin:'https://example.invalid'},403],
      [input,{...headers,Authorization:''},401],
      [input,{...headers,'Content-Type':'text/plain'},415],
      [{...input,notes:'不要上传'},headers,400],
      [{...input,goal:'字'.repeat(3000)},headers,413],
      [{...input,provider:'off'},headers,409],
    ])assert.equal((await post(body,h)).status,code);
  }
  const response=await post(input);
  const result=await response.json();
  assert.equal(response.status,200,'HTTP '+response.status+' '+result.error);
  for(const k of ['revision','taskRef','runId'])assert.equal(result[k],input[k]);
  assert.equal(result.operation,input.intent);
  assert.equal(result.scope,input.current.id);
  assert.ok(result.trace.includes('get_progress'));
  assert.equal(result.trace.at(-1),'propose_steps');
  assert.equal(result.status,'draft');
  assert.ok(result.steps.length>=1 && result.steps.length<=8);
  assert.ok(result.steps.every(s=>s.title.trim()&&Number.isInteger(s.minutes)&&s.minutes>0));
  assert.ok(result.steps.reduce((n,s)=>n+s.minutes,0)<=input.availableMinutes);
  if(!paid)assert.equal((await post(input)).status,429);
  console.log('PASS',provider,result.trace,result.steps);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)
  await probe('http://127.0.0.1:8787',fetch,process.argv.length===3&&process.argv[2]==='--allow-paid');

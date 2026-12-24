import test from 'node:test';
import assert from 'node:assert/strict';
import fixtures from './fixtures/local-agent-zh.json' with {type:'json'};
import {proposal} from '../reminder-worker/src/organize.mjs';
import {plan} from '../reminder-worker/src/agent.mjs';
import {recall,defaults,outcomes} from '../pwa/src/memory.ts';
import {advance,markCompletion,revisePlan} from '../pwa/src/work.ts';
import {taskContext,planningProgress} from '../pwa/src/memory.ts';
import {suggestions} from '../pwa/src/guidance.ts';

const item=title=>({title,source:title});
const sort=(text,titles)=>proposal({response:{items:titles.map(item)}},text);
test('口述校验 · 十组预期主题与刻意误收、漏项',()=>{
  for(const {input,expectedTopics} of fixtures){
    const result=sort(input,expectedTopics);
    const expected=expectedTopics.map(topic=>({
      买鸡蛋:'今天买鸡蛋',拿快递:input.startsWith('我今天')?'今天拿快递':'拿快递',买面包:'明天买面包'
    })[topic]??topic);
    assert.deepEqual(result.items.map(r=>r.text),expected,input);
    assert.deepEqual(result.review??[],[],input);
  }
  const corrected=proposal({response:{items:[{title:'周四交报告',source:'改成周四交'}]}},fixtures[5].input);
  assert.equal(corrected.items[0].text,'周四交报告');
  assert.deepEqual(sort('明天买菜，明天取钱',['明天买菜']).review,['明天取钱']);
  const separate=sort('周五交报告，不对，改成周四交。周五买菜。',['周四交','周五买菜']);
  assert.deepEqual(separate.items.map(i=>i.text),['周四交','周五买菜']);
  assert.equal(sort(fixtures[7].input,['买面包']).items[0].text,'明天买面包');
  assert.equal(sort('周五买菜',['周五买菜']).items[0].text,'周五买菜');
  const raw='小周订车，我发邀请，散步取消了';
  const invitation=source=>proposal({response:{items:[{title:'给小周发邀请',source}]}},raw);
  assert.equal(invitation('我发邀请').items[0].text,'发邀请');
  assert.equal(invitation('小周订车，我发邀请').items[0].text,'发邀请');
  assert.equal(sort('小周订车，我给小周发邀请',['给小周发邀请']).items[0].text,'给小周发邀请');
  assert.deepEqual(sort(raw,['订车','发邀请','散步']).items.map(i=>i.text),['发邀请']);
  assert.deepEqual(sort(raw,['订车','散步']).review,['我发邀请']);
  assert.equal(sort(fixtures[5].input,['周五交报告','做图']).items.length,0);
});
test('快捷动作优先当前小步，整理代码可澄清，断点可见',()=>{
  assert.match(suggestions('写代码','','')[0].steps[0],/项目/);
  assert.match(suggestions('整理代码','','')[0].guide,/模块/);
  assert.match(suggestions('复现论文','验证 GPU','已装好')[5].guide,/已装好/);
  assert.match(suggestions('复现论文','验证 GPU','')[1].steps[0],/cuda/);
});
const deep={AGENT_PROVIDER:'deepseek',DEEPSEEK_API_KEY:'fixture'};
const signal=new AbortController().signal;
const req={intent:'suggest_next',goal:'复现论文',runId:'test_run_00000001',taskRef:'test_ref_00000001',revision:1,availableMinutes:10,context:'事情太大'};
function transport(log){
  return async (_,options)=>{
    const body=JSON.parse(options.body);
    log.push(body);
    const name=body.tools[0].function.name;
    const args=name==='propose_steps'?{status:'draft',reason:'验证',steps:[{title:'查看 GPU 状态',minutes:5}]}:{};
    return Response.json({choices:[{message:{tool_calls:[{id:name,type:'function',function:{name,arguments:JSON.stringify(args)}}]}}]});
  };
}
test('复现论文 · 插入返回，比较两次发往模拟传输层的进度',async()=>{
  const row=(id,title)=>({id,title,done:false});
  let task=advance({id:'paper',title:req.goal,completedAt:null,plan:[{...row('env','配置环境'),parts:[row('a','安装 PyTorch'),row('b','验证 GPU')]}]},{kind:'start'},1);
  task=advance(task,{kind:'interrupt',title:'取件'},2);
  const temp=advance({id:'temp',title:'取件',completedAt:null},{kind:'start'},3,task.id);
  assert.equal(markCompletion(temp,4).progress.mode,'done');
  task=advance(task,{kind:'start'},5);
  for(const part of ['安装 PyTorch','验证 GPU']){
    const summary=taskContext(task).summary;
    const current=JSON.parse(JSON.stringify(planningProgress(summary,false)));
    const log=[];
    await plan({...req,current},deep,signal,transport(log));
    const sent=JSON.parse(log[1].messages.at(-1).content);
    assert.equal(sent.part,part);
    assert.equal(sent.done,0);
    assert.equal(sent.lastDone,part==='验证 GPU'?'安装 PyTorch':undefined);
    assert.equal(JSON.parse(log[0].messages[1].content).context,'事情太大');
    assert.equal(suggestions(task.title,summary.next,'')[0].steps[0],part);
    if(part==='安装 PyTorch')task=advance(task,{kind:'step',stepId:'a',revision:task.revision},6);
  }
});
test('同类学习 · 背单词六次不会影响复现论文',()=>{
  const events=Array.from({length:7},(_,i)=>({kind:i?'step':'start',at:1+i*300000}));
  const tasks=[{id:'a',title:'背单词',progress:{events}},{id:'b',title:'复现论文'}];
  assert.equal(recall(tasks,defaults,2000000,'b').pace.minutes,0);
  assert.equal(recall(tasks,defaults,2000000,'a').pace.minutes,5);
  tasks[0].title='写代码';
  assert.equal(recall(tasks,defaults,2000000,'b').pace.minutes,5);
  assert.equal(recall(tasks,{...defaults,minutes:10},2000000,'b').pace.minutes,10);
});
test('采纳、继续与首步完成分开记录，撤回和清空失效',()=>{
  const now=Date.now();
  const base=advance(advance({completedAt:null},{kind:'start'},now-3000),{kind:'stuck'},now-2000);
  const accepted=revisePlan(base,base.revision,[{id:'x',title:'查看 GPU',done:false,parts:[]}],now-1000);
  assert.equal(outcomes(accepted,0)[0].startDelay,undefined);
  assert.equal(outcomes(revisePlan(accepted,accepted.revision,[]),0).length,0);
  const running=advance(accepted,{kind:'continue'},now+2000);
  assert.equal(outcomes(running,0)[0].startDelay,3000);
  assert.equal(outcomes(running,0)[0].completed,undefined);
  const done=advance(running,{kind:'step',stepId:'x',revision:running.revision},now+3000);
  assert.equal(outcomes(done,0)[0].completed,now+3000);
  assert.deepEqual(outcomes(done,now),[]);
});
test('单次调用只开放草稿工具，传递相同进度，仍校验时间',async()=>{
  const current={id:'step',title:'配置环境',part:'验证 GPU',lastDone:'安装 PyTorch',done:0};
  const log=[];
  const env={...deep,AGENT_DIRECT:'1'};
  await plan({...req,current,paceHintMinutes:5},env,signal,transport(log));
  assert.equal(log.length,1);
  assert.deepEqual(log[0].tools.map(t=>t.function.name),['propose_steps']);
  const sent=JSON.parse(log[0].messages[1].content);
  assert.deepEqual(sent.current,current);
  assert.equal(sent.paceHintMinutes,5);
  await assert.rejects(plan({...req,current,availableMinutes:1},env,signal,transport([])));
});

test('相同任务三档上下文，两种调用路径只使用获准字段',async()=>{
  const full={id:'step',title:'配置环境',part:'验证 GPU',lastDone:'安装 PyTorch',done:0};
  for(const direct of [false,true]){
    for(const level of [0,1,2]){
      const log=[];
      const current=level?full:{id:'task',done:0};
      const input={...req,current,context:undefined,paceHintMinutes:level===2?5:undefined};
      const result=await plan(input,{...deep,AGENT_DIRECT:direct?'1':'0'},signal,async(url,options)=>{
        const response=await transport(log)(url,options);
        if(!direct&&level===2&&log.length===1){
          const body=await response.json();
          body.choices[0].message.tool_calls.push({id:'pace',type:'function',function:{name:'get_pace_hint',arguments:'{}'}});
          return Response.json(body);
        }
        return response;
      });
      assert.equal(log.length,direct?1:2);
      const messages=log.at(-1).messages;
      const user=JSON.parse(messages[1].content);
      const progress=direct?user.current:JSON.parse(messages.find(m=>m.role==='tool').content);
      assert.deepEqual(progress,current);
      assert.equal(direct?user.paceHintMinutes:JSON.parse(messages.find(m=>m.tool_call_id==='pace')?.content??'{}').minutes,input.paceHintMinutes);
      assert.equal(result.status,'draft');
    }
  }
});

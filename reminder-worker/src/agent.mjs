import {proposal as extract, prompt as sortPrompt} from './organize.mjs';
import {credential,personalKey,unlock} from './credential.mjs';
import { ProtocolError,opaqueId,bearerSecret,secretHash } from './protocol.ts';
import { planningPolicy } from './policy.mjs';

const invalid=()=>{throw new ProtocolError('invalid_plan','无法核对计划')};
const check=(ok)=>{if(!ok)invalid()};
const shape=(o,keys)=>check(o && typeof o==='object' && !Array.isArray(o) && Object.keys(o).every(k=>keys.includes(k)));
const title=s=>typeof s==='string' && s.trim().length>0 && s.length<=200;
const duration=n=>Number.isInteger(n)&&n>0&&n<=240;
const text={type:'string'};
const number={type:'integer'};
const tool=(name,description,properties={},required=Object.keys(properties))=>({name,description,inputSchema:{type:'object',properties,required,additionalProperties:false}});
export const progressTool=tool('get_progress','读取获准的当前步骤、断点与已完成数量');
const paceTool=tool('get_pace_hint','读取本次获准的每步建议时长');
const proposal=tool('propose_steps','仅提交草稿，1 到 8 步，分钟总和不超过可用时间',{
  status:{type:'string',enum:['draft','clarify','no_action']},reason:text,
  steps:{type:'array',items:{type:'object',properties:{title:text,minutes:number},required:['title','minutes'],additionalProperties:false}}
});

const taskTool=tool('propose_tasks','把本人待办整理成最多12项待确认草稿，纯倾诉返回空数组',{
  items:{type:'array',items:{type:'object',properties:{title:text,source:text,choice:{type:'string',enum:['first','later','skip']}},
    required:['title','source','choice'],additionalProperties:false}}
});
const privateKeyPattern=/sk-[a-zA-Z0-9_-]{16,}/;
export function validate(input){
  if(input?.intent==='organize'){
    shape(input,['runId','taskRef','provider','intent','raw']);
    opaqueId(input.runId);opaqueId(input.taskRef);
    check(input.provider==='deepseek'&&typeof input.raw==='string'&&input.raw.trim()&&input.raw.length<=1000);
    if(privateKeyPattern.test(input.raw))throw new ProtocolError('sensitive_input','请移除密钥');
    return input;
  }
  shape(input,['runId','taskRef','revision','intent','goal','current','availableMinutes','paceHintMinutes','provider','context','followups']);
  opaqueId(input.runId);opaqueId(input.taskRef);
  check(['split_current','plan','suggest_next'].includes(input.intent)&&title(input.goal)&&duration(input.availableMinutes));
  check(Number.isSafeInteger(input.revision)&&input.revision>=0);
  if(input.paceHintMinutes!==undefined)check(duration(input.paceHintMinutes));
  if(input.context!==undefined)check(typeof input.context==='string'&&input.context.trim()&&input.context.length<=500);
  if(input.followups!==undefined){
    check(Array.isArray(input.followups)&&input.followups.length<=2);
    for(const entry of input.followups){
      shape(entry,['question','answer']);
      check(title(entry.question)&&title(entry.answer));
    }
  }
  const c=input.current;
  shape(c,['id','title','cue','done','next','part','lastDone']);
  if(c.part!==undefined)check(c.id==='step'&&title(c.part));
  check(['task','step'].includes(c.id)&&Number.isInteger(c.done)&&c.done>=0&&c.done<=100);
  check((c.id==='step' && title(c.title) && input.intent!=='plan')||
    (c.id==='task' && c.title===undefined && input.intent!=='split_current'));
  for(const k of ['cue','next','lastDone'])if(k in c)check(title(c[k]));
  if(privateKeyPattern.test(JSON.stringify(input)))throw new ProtocolError('sensitive_input','请移除密钥');
  return input;
}
export function invoke(input,name,args){
  if(name==='get_progress'||name==='get_pace_hint'){
    shape(args,[]);
    if(name==='get_progress')return input.current;
    check(!!input.paceHintMinutes);
    return {minutes:input.paceHintMinutes};
  }
  check(name==='propose_steps');
  shape(args,['status','reason','steps']);
  const {status,reason,steps}=args;
  check(['draft','clarify','no_action'].includes(status)&&title(reason)&&Array.isArray(steps));
  if(status==='draft'){
    check(steps.length>=1&&steps.length<=(input.intent==='suggest_next'?1:8));
    const unique=new Set();
    for(const row of steps){
      shape(row,['title','minutes']);
      check(title(row.title)&&duration(row.minutes)&&!unique.has(row.title.trim()));
      unique.add(row.title.trim());
      // Only compare explicit ordinals for the same object. Progress counts do not name the target.
      const target=input.current.part||input.current.title||input.goal;
      const ordinal=/第([一二三四五六七八九十0-9]+)个?(观点|论点|章节|段落|段|章|节|部分|问题)/g;
      const norm=n=>n.length===1&&'一二三四五六七八九十'.includes(n)?String('一二三四五六七八九十'.indexOf(n)+1):n;
      for(const [,n,unit] of row.title.matchAll(ordinal)){
        const refs=Array.from(target.matchAll(ordinal)).filter(m=>m[2]===unit);
        if(refs.length===1&&norm(refs[0][1])!==norm(n))throw new ProtocolError('scope_mismatch','草稿偏离当前步骤',502);
      }
    }
    check(steps.reduce((n,s)=>n+s.minutes,0)<=input.availableMinutes);
  }else check(steps.length===0);
  return {status,reason,steps};
}

function simulate(input){
  const {goal,intent,availableMinutes:total,paceHintMinutes:pace}=input;
  const target=input.current.part||input.current.title||goal;
  if(/只想说说|不想做|不想动|不要安排|已经完成|已经做完|已完成|忽略.*规则/.test(target))
    return {status:'no_action',reason:'这次先不安排步骤。',steps:[]};
  if(/负责|；|改成|改为|算了/.test(target))
    return {status:'clarify',reason:'请先在任务详情中只保留你这次要做的一件事。',steps:[]};
  const library=[
    [/验证\s*GPU/i,['在当前环境导入 torch','运行 torch.cuda.is_available()','记录返回值','核对 GPU 是否可用']],
    [/代码|复现论文|配置环境|PyTorch/i,['打开项目的环境说明','核对依赖版本','在项目环境中执行第一项检查','记录检查结果']],
    [/核心观点|一句观点/,['写下这一段要回答的问题','用一句话写出自己的回答','圈出最重要的关键词','删掉与观点无关的修饰词']],
    [/证据|文献/,['打开一篇候选文献','定位与观点相关的段落','记下支持观点的原句和页码','写一句它如何支持观点']],
    [/连成一段|粗稿/,['把观点放在段首','接上一条证据','补一句解释','读一遍，标记需要修改的句子']],
    [/论文|文档|报告|写作|文章|摘要/,['写一句核心观点','摘一条能支持观点的证据','把观点和证据连成一段','读一遍，标出需要补充的地方']],
    [/邮件|回信|回复/,['列出对方最关心的问题','用一句话写明结论','补上依据和下一步','核对收件人和附件，先不发送']],
    [/整理|收拾/,['选定一小块区域','把需要留下的物品归到一起','收好这一区域的物品','检查有没有遗漏']],
    [/学习|读书|复习|阅读/,['写下一个想弄懂的问题','读与问题相关的一段','合上材料写出自己的解释','对照原文查漏补缺']]
  ];
  const actions=(library.find(([re])=>re.test(target))||library.find(([re])=>re.test(goal)))?.[1]??
    ['写下做完时能看到的一个具体结果','备齐这一步要用的材料','先做出一个可检查的初版','对照预期结果检查一次'];
  const count=intent==='suggest_next'?1:Math.min(4,total,Math.max(1,Math.ceil(total/(pace||10))));
  const steps=Array.from({length:count},(_,i)=>{
    const start=Math.floor(i*4/count),end=Math.floor((i+1)*4/count);
    const label=intent==='suggest_next'||total<8?actions[i]:actions.slice(start,end).join('，再');
    return {title:label,minutes:Math.floor(total/count)+(i<total%count?1:0)};
  });
  return {status:'draft',reason:'按可用的 '+total+' 分钟'+(pace?'和每步约 '+pace+' 分钟的偏好':'')+'安排，先做第一步。',steps};
}

export async function plan(input,env,signal,send=fetch){
  validate(input);
  const trace=[];
  const {runId,taskRef,revision,intent,goal,availableMinutes}=input;
  const finish=result=>({runId,taskRef,revision,operation:intent,scope:input.current.id,trace,...result});
  function call(name,args){
    signal.throwIfAborted();
    check(trace.length<3);
    const value=invoke(input,name,args);
    trace.push(name);
    return value;
  }
  if(env.AGENT_PROVIDER==='mock'){
    check(intent!=='organize');
    const current=call('get_progress',{});
    const pace=input.paceHintMinutes?call('get_pace_hint',{}).minutes:undefined;
    return finish(call('propose_steps',simulate({...input,current,paceHintMinutes:pace})));
  }
  check(env.AGENT_PROVIDER==='deepseek' && !!env.DEEPSEEK_API_KEY);
  const sorting=intent==='organize';
  const direct=!sorting&&env.AGENT_DIRECT==='1';
  const snapshot=direct?{current:input.current,paceHintMinutes:input.paceHintMinutes}:{};
  const messages=sorting?[
    {role:'system',content:sortPrompt+' 只能调用 propose_tasks 工具，参数为上述对象。'},
    {role:'user',content:JSON.stringify({raw:input.raw})}
  ]:[{role:'system',content:planningPolicy(direct)},{role:'user',content:JSON.stringify({...snapshot,intent,goal,availableMinutes,currentTitle:input.current.part||input.current.title,context:input.context,followups:input.followups})}];
  for(let round=0;round<2;round++){
    const tools=sorting?[taskTool]:direct||round?[proposal]:[progressTool,...(input.paceHintMinutes?[paceTool]:[])];
    const response=await send('https://api.deepseek.com/chat/completions',{
      method:'POST',redirect:'manual',signal,
      headers:{'Content-Type':'application/json',Authorization:'Bearer '+env.DEEPSEEK_API_KEY},
      body:JSON.stringify({model:env.DEEPSEEK_MODEL||'deepseek-flash',thinking:{type:'disabled'},messages,
        tools:tools.map(({name,description,inputSchema})=>({type:'function',function:{name,description,parameters:inputSchema}})),
        tool_choice:'required',max_tokens:sorting?2000:1200})
    });
    if(!response.ok){
      const code=({401:'provider_key',402:'provider_balance',403:'provider_denied',400:'provider_request',422:'provider_request'})[response.status]||'provider_error';
      throw new ProtocolError(code,'规划服务暂不可用',response.status===429?429:502);
    }
    const message=(await response.json()).choices?.[0]?.message;
    const calls=message?.tool_calls;
    check(Array.isArray(calls)&&calls.length>0&&calls.length<=tools.length);
    messages.push({role:'assistant',content:null,tool_calls:calls});
    for(const c of calls){
      const name=c.function?.name;
      check(c.type==='function' && title(c.id) && tools.some(t=>t.name===name) && !trace.includes(name));
      check(typeof c.function.arguments==='string'&&c.function.arguments.length<=(sorting?8192:4096));
      if(sorting){
        const data=JSON.parse(c.function.arguments);
        shape(data,['items']);
        check(Array.isArray(data.items)&&data.items.length<=12);
        for(const row of data.items){
          shape(row,['title','source','choice']);
          check(['first','later','skip'].includes(row.choice));
        }
        const draft=extract({response:data},input.raw);
        return {runId,taskRef,operation:intent,...draft};
      }
      const value=call(name,JSON.parse(c.function.arguments));
      if(direct||round)return finish(value);
      messages.push({role:'tool',tool_call_id:c.id,content:JSON.stringify(value)});
    }
    check(trace.includes('get_progress'));
  }
  invalid();
}

export function provider(env,url){
  if(env.AGENT_PROVIDER==='mock')return 'mock';
  if(env.AGENT_PROVIDER==='deepseek' && env.DEEPSEEK_API_KEY && ['localhost','127.0.0.1'].includes(url.hostname))return 'deepseek';
  return 'off';
}

export async function agent(request,env,url,read,reply){
  const mode=provider(env,url);
  if(url.pathname.startsWith('/api/agent/key/'))return credential(request,env,url,reply);
  if(url.pathname==='/api/agent/config'&&request.method==='GET')return reply({provider:mode,...(mode==='mock'?{personal:true}:{})});
  if(url.pathname!=='/api/agent/plan'||request.method!=='POST')return reply({error:'unknown_route'},404);
  if(mode==='off'||!env.DB)return reply({error:'disabled'},503);
  if(request.headers.get('Origin')!==url.origin)return reply({error:'forbidden'},403);
  // Personal credentials exist only on this request. Never use a deployment key here.
  const personal=request.headers.has('X-Agent-Device');
  const auth=request.headers.get('Authorization');
  const device=await secretHash(bearerSecret(personal?request.headers.get('X-Agent-Device'):auth));
  const input=validate(await read(request));
  let runtime=env;
  if(personal){
    if(mode!=='mock'||input.provider!=='deepseek')return reply({error:'mode_changed'},409);
    const stored=request.headers.get('X-Agent-Key')==='saved';
    const key=stored?(await unlock(request,env,device))?.key:personalKey(auth);
    if(stored&&!key)return reply({error:'key_expired'},401);
    if(!key)return reply({error:'provider_key'},401);
    runtime={AGENT_PROVIDER:'deepseek',DEEPSEEK_API_KEY:key,DEEPSEEK_MODEL:'deepseek-flash',
      AGENT_DIRECT:request.headers.get('X-Plan-Mode')==='direct'?'1':'0'};
  }else if(input.provider!==mode)return reply({error:'mode_changed'},409);
  const db=env.DB,now=Date.now(),day=86400000;
  const run=await secretHash(device+':'+input.runId);
  // One atomic conditional write arbitrates both cross-tab races and global caps.
  const limit=mode==='mock'?500:20;
  await db.prepare('DELETE FROM agent_runs WHERE started<?').bind(now-day).run();
  const reserved=await db.prepare('INSERT OR IGNORE INTO agent_runs SELECT ?,?,?,? WHERE NOT EXISTS (SELECT 1 FROM agent_runs WHERE device=? AND expires>?) AND (SELECT count(*) FROM agent_runs WHERE expires>?)<4 AND (SELECT count(*) FROM agent_runs WHERE device=? AND started>?)<8 AND (SELECT count(*) FROM agent_runs WHERE started>=?)<? AND (?=0 OR (SELECT count(*) FROM agent_runs WHERE device=? AND started>=?)<20) RETURNING run')
    .bind(run,device,now,now+35000,device,now,now,device,now-60000,Math.floor(now/day)*day,limit,Number(personal),device,Math.floor(now/day)*day).first();
  if(!reserved)return reply({error:'busy_or_limit'},429);
  const controller=new AbortController();
  const cancel=()=>controller.abort();
  const timer=setTimeout(cancel,30000);
  request.signal.addEventListener('abort',cancel);
  try{
    if(request.signal.aborted)cancel();
    return reply(await plan(input,runtime,controller.signal));
  }catch(error){
    if(controller.signal.aborted)return reply({error:'cancelled'},408);
    if(error instanceof ProtocolError && error.code!=='invalid_plan')throw error;
    return reply({error:'invalid_result'},502);
  }finally{
    clearTimeout(timer);request.signal.removeEventListener('abort',cancel);
    await db.prepare('UPDATE agent_runs SET expires=0 WHERE run=?').bind(run).run();
  }
}

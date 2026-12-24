import {Entry} from './Entry';
import {currentMode,submit,type Mode} from './personal';
import {useEffect,useRef,useState} from 'react';
import {planningProgress,type Context} from './memory';
import type {SavePlan} from './Plan';
import type {WorkTask,Step} from './work';
import {newId,pushDevice} from './storage';
import './agent.css';

type Draft={title:string;minutes:number};
type Provider='mock'|'deepseek';
type Intent='plan'|'split_current'|'suggest_next';
const names={plan:'安排步骤',split_current:'只拆当前步',suggest_next:'只给下一步'};
const labels:Record<string,string>={get_progress:'已读取进度',get_pace_hint:'已参考节奏',propose_steps:'草稿已核对'};
const minutes=(n:number)=>Number.isInteger(n)&&n>0&&n<=240;
const valid=(s:Draft)=>typeof s?.title==='string'&&!!s.title.trim()&&s.title.length<=200&&minutes(s.minutes);
const sum=(steps:Draft[])=>steps.reduce((n,s)=>n+s.minutes,0);

export function AgentPlan({initialContext,task,context,pace,budget,save,close}:{
  initialContext:string;
  task:WorkTask;context:Context;pace:number;budget:number;save:SavePlan;close:()=>void;
}){
  const [mode,setMode]=useState<Mode>('mock');
  const [contextText,setContextText]=useState(initialContext);
  const [answer,setAnswer]=useState('');
  const [history,setHistory]=useState<{question:string;answer:string}[]>([]);
  const [rounds,setRounds]=useState(0);
  const [kind,setKind]=useState('');
  const [snapshot]=useState(task);
  const [summary]=useState(context.summary);
  const rows=snapshot.plan??[];
  const main=rows.find(r=>!r.done);
  const [intent,choose]=useState<Intent>(initialContext?'suggest_next':main?'split_current':'plan');
  const [time,setTime]=useState(budget||30);
  const note=snapshot.progress?.next;
  const details=<>{summary.part&&<p>当前小步 · {summary.part}</p>}{summary.lastDone&&<p>刚完成 · {summary.lastDone}</p>}</>;
  const [includeCue,setIncludeCue]=useState(!!(summary.cue||note));
  const [includePace,setIncludePace]=useState(!!pace);
  const [provider,setProvider]=useState<Provider>();
  const [error,setError]=useState('');
  const [status,setStatus]=useState('');
  const [trace,setTrace]=useState<string[]>([]);
  const [reason,setReason]=useState('');
  const [steps,setSteps]=useState<Draft[]>([]);
  const shown=useRef(0);
  const pending=useRef<AbortController|null>(null);
  const root=useRef<HTMLElement>(null);
  useEffect(()=>{
    const controller=new AbortController();
    const timer=setTimeout(()=>{controller.abort();setError('连接超时，可返回自己分步。');},6000);
    void fetch('/api/agent/config',{signal:controller.signal,cache:'no-store'}).then(r=>r.json()).then(async data=>{
      if(!['mock','deepseek'].includes(data.provider))throw Error();
      const choice=await currentMode();
      if(choice!=='mock'&&!data.personal)throw Error();
      if(controller.signal.aborted)return;
      setMode(choice);
      setProvider(choice!=='mock'?'deepseek':data.provider);
    }).catch(()=>{if(!controller.signal.aborted||controller.signal.reason?.name==='TimeoutError')setError('规划服务未开启或离线，可返回自己分步。');}).finally(()=>clearTimeout(timer));
    return ()=>{clearTimeout(timer);controller.abort();pending.current?.abort();pending.current=null;};
  },[]);
  function reset(){
    setSteps([]);setTrace([]);setReason('');setError('');setStatus('');
    root.current?.closest('.focus-scroll')?.scrollTo(0,0);
  }
  async function request(reply=false){
    if(!provider||pending.current||!minutes(time)||rounds>=3||(reply&&!answer.trim()))return;
    const nextHistory=reply?[...history,{question:(steps.length?steps[0].title:reason).slice(0,200),answer:answer.trim()}]:history;
    setError('');
    const controller=new AbortController();
    pending.current=controller;
    const timer=setTimeout(()=>controller.abort(),30000);
    const runId=newId(),taskRef=newId(),revision=snapshot.revision??0;
    const current=planningProgress(summary,includeCue);
    const payload={followups:nextHistory.length?nextHistory:undefined,context:provider==='deepseek'&&contextText.trim()?contextText.trim():undefined,runId,taskRef,revision,provider,intent,goal:snapshot.title,current,
      availableMinutes:time,paceHintMinutes:includePace&&pace?Math.min(time,pace):undefined};
    const active=()=>pending.current===controller;
    try{
      setStatus('正在准备本次规划…');
      const execute=async()=>{
        if(/sk-[a-zA-Z0-9_-]{16,}/.test(JSON.stringify(payload)))throw Error('请先移除任务内容中的密钥。');
        const device=await pushDevice(true,'agent');
        if(!device||!active())return;
        if(controller.signal.aborted)throw Error();
        setStatus('正在'+names[intent]+'，可以随时停止…');
        const data=await submit(payload,device.secret,controller.signal,mode);
        if(!active())return;
        if(controller.signal.aborted)throw Error();
        if(data.runId!==runId||data.taskRef!==taskRef||data.revision!==revision||data.scope!==current.id||
          data.operation!==intent||!Array.isArray(data.steps)||data.steps.length>8||
          !data.steps.every(valid)||sum(data.steps)>time||!Array.isArray(data.trace)||data.trace.length>3||
          !data.trace.every((k:string)=>Object.hasOwn(labels,k))||typeof data.reason!=='string'||data.reason.length>200||
          (data.status==='draft'?(!data.steps.length||intent==='suggest_next'&&data.steps.length!==1):
            (!['clarify','no_action'].includes(data.status)||data.steps.length)))throw Error('草稿未通过核对，原计划不变。');
        if(data.status==='clarify'&&rounds>=2)setError('已到补充次数上限，可以先手动写一个动作。');
        setHistory(nextHistory);setAnswer('');setRounds(n=>n+1);setKind(data.status);
        shown.current=Date.now();setReason(data.reason);setTrace(data.trace);setSteps(data.steps);
      };
      if(navigator.locks)await navigator.locks.request('launcher-plan',{ifAvailable:true},async lock=>{
        if(!lock)throw Error('另一个窗口正在规划。');await execute();
      });else await execute();
    }catch(e){
      if(active())setError(controller.signal.aborted?'等待超时，原计划不变。':e instanceof TypeError?'连接失败，可返回自己分步。':(e as Error).message);
    }finally{
      clearTimeout(timer);
      if(active()){pending.current=null;setStatus('');root.current?.closest('.focus-scroll')?.scrollTo(0,0);}
    }
  }
  async function apply(){
    const additions:Step[]=steps.map(s=>({id:newId(),title:s.title.trim(),minutes:s.minutes,done:false,parts:[]}));
    const prepend=intent==='suggest_next';
    const plan=main?rows.map(row=>row!==main?row:{...row,parts:[
      ...row.parts.filter(s=>s.done),...additions,...row.parts.filter(s=>!s.done).slice(prepend?0:1)
    ]}):[...rows,...additions];
    if(await save(snapshot,plan,shown.current))close();
  }
  const invalid=!steps.every(valid)||sum(steps)>time||new Set(steps.map(s=>s.title.trim())).size!==steps.length;
  return <section className="agent-plan" ref={root}>
    <h2>{provider==='mock'?'模拟规划 · 本次不调用模型':provider==='deepseek'?'DeepSeek 测试':'帮我分步'}</h2>
    {status?<><p role="status">{status}</p><button className="secondary-button" onClick={()=>{
      pending.current?.abort();pending.current=null;setStatus('');setError('已停止，原计划不变。');
    }}>停止规划</button></>:reason?<><p className="agent-trace">{trace.map(k=>labels[k]).join(' · ')}</p>
      <p className="support-note">{rounds===3&&kind==='clarify'?'先把还缺的条件记下来，等有了答案再继续。':reason}</p>
      {history.length>0&&<details><summary>这次补充了什么</summary>{history.map((item,i)=><p key={i}>{item.answer}</p>)}</details>}
      {!!steps.length && <>
        <strong>待确认 · {sum(steps)} / {time} 分钟</strong>
        {main && intent==='split_current' && main.parts.some(s=>!s.done) && <details open><summary>仅替换当前小步</summary>
          {main.parts.filter(s=>!s.done).slice(0,1).map(s=><p key={s.id}>{s.title}</p>)}</details>}
        {steps.map((s,i)=><div className="agent-row" key={i}>
          <Entry rows={Math.max(2,Math.min(6,Math.ceil(s.title.length/11)))} aria-label={'草稿步骤 '+(i+1)} maxLength={200} value={s.title} onChange={e=>setSteps(steps.map((r,j)=>j===i?{...r,title:e.target.value}:r))}/>
          <Entry type="number" min={1} max={time} aria-label={'预计分钟 '+(i+1)} value={s.minutes||''} onChange={e=>setSteps(steps.map((r,j)=>j===i?{...r,minutes:Number(e.target.value)}:r))}/>
          <span>分</span></div>)}
        {invalid&&<p>请检查空白、重复步骤和总时长。</p>}
        <button className="primary-button" disabled={invalid} onClick={()=>void apply()}>确认采用</button>
      </>}
      {rounds<3?<>{provider==='deepseek'&&kind!=='no_action'&&<section className="agent-follow">
        <strong>{kind==='clarify'?'补充一点，我再接着想':'这一步不合适？'}</strong>
        <Entry rows={2} maxLength={200} aria-label="补充回答" value={answer} placeholder="比如：我还没找文献，只有 10 分钟" onChange={e=>setAnswer(e.target.value)}/>
        <p>仅限当前任务，还可补充 {3-rounds} 次。将重发本次任务、补充记录和上一条问题或建议。</p>
        <details><summary>查看本次发送内容</summary>
          <p>{snapshot.title} · {main?.title} · 已完成 {summary.done} 步 · {time} 分钟</p>
          {details}<p>{contextText} {includeCue?[summary.cue,note].filter(Boolean).join(' · '):''} {includePace&&pace?'每步约 '+Math.min(time,pace)+' 分钟':''}</p>
          {history.map((turn,i)=><p key={i}>{turn.question} / {turn.answer}</p>)}
          <p>{steps.length?steps[0].title:reason} / {answer}</p>
        </details>
        <button className="secondary-button full-width" disabled={!answer.trim()} onClick={()=>void request(true)}>同意计费并继续</button>
      </section>}
      <button className="text-button" onClick={()=>{reset();setHistory([]);setAnswer('');}}>重新安排</button></>:
        <p>这轮先到这里。可以直接修改草稿，或回到任务自己安排。</p>}
    </>:provider?<><div className="action-pair">
      {([main?'split_current':'plan','suggest_next'] as Intent[]).map(k=><button className="secondary-button" key={k}
        aria-pressed={intent===k} onClick={()=>choose(k)}>{names[k]}</button>)}</div>
      <label>可用时间（1–240 分钟）<Entry aria-label="可用时间（分钟）" type="number" min={1} max={240} value={time||''} onChange={e=>setTime(Number(e.target.value))}/></label>
      {!minutes(time)&&<p role="alert">请输入 1 到 240 之间的整数分钟。</p>}
      <div className="agent-times">{[5,15,30,60,90].map(n=><button type="button" key={n} aria-pressed={time===n} onClick={()=>setTime(n)}>{n} 分钟</button>)}</div>
      {provider==='mock'&&initialContext&&<p>模拟模式只按任务模板生成示例，无法针对你的原因追问。可在设置中启用 DeepSeek。</p>}
      {provider==='deepseek'&&<label>这次想怎么做？（选填，随任务发送）
        <Entry aria-label="这次想怎么做？" value={contextText} onChange={e=>setContextText(e.target.value)} rows={3} maxLength={500} placeholder="比如：我已经读完两篇文献了，今天只想把第一段写出来。"/>
        <small>{contextText.length} / 500 · 不会自动发送备注</small></label>}
      <div className="agent-scope"><strong>本次发送给 {provider==='mock'?'启动器 Worker':'启动器 Worker 和 DeepSeek'}</strong>
        <p>{snapshot.title} · 已完成 {summary.done} 步{main?' · 当前「'+main.title+'」':''}</p>
        {details}{(summary.cue||note)&&<label><input type="checkbox" checked={includeCue} onChange={e=>setIncludeCue(e.target.checked)}/>断点与下一步 · {[summary.cue,note].filter(Boolean).join(' · ')}</label>}
        {!!pace&&<label><input type="checkbox" checked={includePace} onChange={e=>setIncludePace(e.target.checked)}/>建议每步 {Math.min(time,pace)} 分钟</label>}
      </div>
      <p>{provider==='mock'?'按预设规则生成示例。':'真实调用可能计费，每次发起一次模型请求。'}只生成草稿，保留已完成步骤和手写断点。</p>
      {main && <p>{intent==='suggest_next'?'在当前动作前添加一步。':'只拆「'+(summary.part||main.title)+'」。'}其他步骤保持原样。</p>}
      <button className="primary-button" disabled={!minutes(time)} onClick={()=>void request()}>{provider==='mock'?'同意发送并生成草稿':'同意计费并生成草稿'}</button>
    </>:!error&&<p>正在检查服务…</p>}
    {error&&<p role="alert">{error}</p>}
    {!status&&<button className="text-button" onClick={close}>返回，不修改</button>}
  </section>;
}

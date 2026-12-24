import {Entry} from './Entry';
import {lazy,Suspense} from 'react';
const AgentPlan=lazy(()=>import('./AgentPlan').then(m=>({default:m.AgentPlan})).catch(()=>({default:({close}:{close:()=>void})=><button onClick={close}>规划暂不可用，返回任务</button>})));
import type {Context} from './memory';
import { useState,useLayoutEffect,useRef } from 'react';
import {blocked,currentStep,type WorkTask,type WorkAction} from './work';
import {ProgressInfo,PlanEditor,type SavePlan} from './Plan';
import { suggestions,reassurance } from './guidance';
import './action.css';

type Mode='doing'|'pause'|'stuck'|'insert'|'plan'|'split'|'agent';
export function ActionView({ task, parent, busy, back, commit, capture, finish,savePlan,pace,context }: {
  pace:number; context:Context;
  savePlan:SavePlan;
  task:WorkTask; parent?:WorkTask; busy:boolean; back:()=>void;
  commit:(action:WorkAction)=>Promise<boolean>; capture:(title:string)=>Promise<boolean>; finish:()=>void;
}) {
  const progress=task.progress!;
  const root=useRef<HTMLElement>(null);
  const [today,setToday]=useState(0);
  const duration=today||pace;
  const [mode,setMode]=useState<Mode>('doing');
  const [cue,setCue]=useState(progress.cue);
  const [next,setNext]=useState(progress.next);
  const [title,setTitle]=useState('');
  const [why,setWhy]=useState('');
  const [reason,setReason]=useState('');
  const [choice,setChoice]=useState(-1);
  const [index,setIndex]=useState(0);
  const [edited,setEdited]=useState<string>();
  const main=task.plan?.find(row=>!row.done);
  const step=currentStep(task.plan);
  const returning=progress.events.at(-1)?.kind==='resume';
  const complete=!!task.plan?.length && !main;
  const waiting=blocked(progress);
  const options=suggestions(task.title,context.summary.next,context.summary.cue,duration);
  const action=edited??options[choice]?.steps[index]??'';
  const [undo,setUndo]=useState<WorkTask>();
  useLayoutEffect(()=>{
    const scroll=root.current?.closest('.focus-scroll');
    if(scroll)scroll.scrollTop=0;
    root.current?.querySelector<HTMLElement>('#focus-title')?.focus({preventScroll:true});
  },[mode,choice,task.id,complete]);
  function show(page:Mode) {
    if(page==='doing'&&mode==='agent')setWhy('');
    if(page==='agent')setReason(mode==='stuck'?[options[choice]?.reason,why.trim()].filter(Boolean).join('。'):'');
    setMode(page); setChoice(-1);
  }
  async function save(command:WorkAction) {
    if (await commit(command)) {
      show('doing');
      if ('next' in command) setNext(command.next.trim());
      if (command.kind==='step') setNext('');
    }
  }
  const done=mode==='doing';
  const plan=mode==='plan'||mode==='split';
  return <section ref={root} className="action-view" aria-label="当前任务">
    <button className="action-back" data-home={done} disabled={busy} onClick={()=>done ? back() : show('doing')}>‹ {done ? '任务列表' : '返回当前任务'}</button>
    <p className="action-kicker">{done ? complete?'待确认完成':waiting?'停在这里':'正在进行' : mode==='agent'?'帮我分步':plan?'安排步骤':mode==='insert' ? '临时插入' : mode==='pause' ? '暂时离开' : '我卡住了'}</p>
    <h1 id="focus-title" tabIndex={-1}>{task.title}</h1>
    {parent && <p className="action-muted">完成后可继续「{parent.title}」</p>}
    {done && <ProgressInfo task={task}/>}
    <fieldset key={mode+choice} disabled={busy}>
      {mode==='agent' && <Suspense fallback={<p>正在打开规划…</p>}><AgentPlan initialContext={reason} task={task} context={context} pace={pace} budget={today} close={()=>show('doing')}
        save={async(snapshot,rows,shown)=>{if(!await savePlan(snapshot,rows,shown))return false;setUndo(snapshot);return true;}}/></Suspense>}
      {plan && !!duration && <p className="action-muted">每步可以按 {duration} 分钟安排，写下到时能完成的动作。</p>}
      {plan && <PlanEditor task={task} split={mode==='split'} close={()=>show('doing')} save={async(snapshot,rows)=>{
        if(!await savePlan(snapshot,rows))return false;
        setUndo(snapshot);
        return true;
      }}/>}
      {done && complete && <button className="primary-button finish-task" onClick={finish}>完成任务</button>}
      {done && !complete && <>
        <div className="action-step" role="status">
          {returning && <strong className="return-guide">{progress.cue||progress.next||step?'先看一眼上次的进度，再接着做。':'打开上次用的材料，找到最后做完的地方。'}</strong>}
          {context.summary.cue && <p>上次停在 · {context.summary.cue}</p>}
          {returning && !progress.cue && context.summary.lastDone && <p>已完成 · {context.summary.lastDone}</p>}
          {main && main.parts.length>0 && <p>{main.title} · 小步 {main.parts.findIndex(p=>!p.done)+1}/{main.parts.length}</p>}
          <h2 key={context.summary.next}>{context.summary.next || (task.plan?.length?'每一步都做完了，检查一下成果吧。':'现在只做这一件')}</h2>
          {!progress.next && step?.minutes && <p>预计 {step.minutes} 分钟</p>}
          {progress.next && step && <p>做完这个动作后，接着做「{step.title}」</p>}
          {!returning && !progress.next && !step && !task.plan?.length && !parent && <p>卡住时，选一个小步骤。临时有事，插入后还能接着做。</p>}
          {!!duration && !!progress.next && <p>建议先做 {duration} 分钟，随时可以停。</p>}
          {waiting?<button className="primary-button" onClick={()=>void save({kind:'continue'})}>从这里继续</button>:
            (progress.next||step) && <button className="primary-button" onClick={()=>void save(progress.next?{kind:'step'}:
              {kind:'step',stepId:step!.id,revision:task.revision})}>这一步做完了 ✓</button>}
        </div>
        {!step && !waiting && <button className="primary-button" onClick={finish}>完成任务</button>}
        <div className="action-pair">
          <button className="secondary-button" onClick={()=>show('stuck')}>我卡住了</button>
          <button className="secondary-button" onClick={()=>show('pause')}>暂时离开</button>
        </div>
        <div className="action-pair"><button className="text-button" onClick={()=>show('agent')}>帮我分步</button>
        <button className="text-button" onClick={()=>show('plan')}>{task.plan?.length?'查看和调整计划':'＋ 自己分步'}</button></div>
        {undo && (undo.revision??0)+1===task.revision && <button className="text-button" onClick={async()=>{
          if(await savePlan(task,undo.plan??[]))setUndo(undefined);
        }}>撤回这次计划调整</button>}
        <button className="text-button" onClick={()=>show('insert')}>＋ 临时想到一件事{!parent && ' · 插入后可返回'}</button>
        {(step||waiting) && <button className="text-button" onClick={finish}>完成整件任务</button>}
      </>}
      {mode==='pause' && <>
        <p className="action-muted">{step?'已保留「'+step.title+'」。回来时会从这里继续。':'给下次的自己留句话。两项都可以不填。'}</p>
        <label>刚才做到哪里？<Entry value={cue} onChange={e=>setCue(e.target.value)} maxLength={200} placeholder="例如，写完了第二段"/></label>
        <label>回来先做什么？<Entry value={next} onChange={e=>setNext(e.target.value)} maxLength={200} placeholder="例如，找一篇参考资料"/></label>
        <button className="primary-button" onClick={()=>void save({kind:'pause',cue,next})}>保存并离开</button>
      </>}
      {mode==='insert' && <>
        <label>临时任务<Entry maxLength={200} value={title} onChange={e=>setTitle(e.target.value)} placeholder="例如，下楼取快递"/></label>
        <button className="primary-button" disabled={!title.trim()} onClick={async()=>{
          if (await capture(title)) { setTitle(''); show('doing'); }
        }}>先记下来，继续当前任务</button>
        {!parent ? <button className="secondary-button" disabled={!title.trim()} onClick={()=>void save({kind:'interrupt',title})}>现在去做，保留当前进度</button> :
          <p className="action-muted">正在处理临时任务，其他事情可以先记到今天。</p>}
      </>}
      {mode==='stuck' && (choice<0 ? <>
        <h2>哪里不太顺利？</h2>
        <Entry rows={2} aria-label="说说卡在哪里" maxLength={400} placeholder="也可以自己说，比如：怕写不好，一直在改开头" value={why} onChange={e=>setWhy(e.target.value)}/>
        {why.trim()&&<>
          {reassurance(why)&&<p className="support-note">{reassurance(why)}</p>}
          <button className="primary-button" onClick={async()=>{
            if(!waiting&&!await commit({kind:'stuck'}))return;
            show('agent');
          }}>带着原因找下一步</button>
        </>}
        {options.map((item,i)=><button key={item.reason} className="reason" onClick={async()=>{
          if(!waiting && !await commit({kind:item.interrupted?'disrupted':'stuck'}))return;
          setChoice(i); setIndex(0); setEdited(undefined);
        }}>{item.reason}<span aria-hidden="true">›</span></button>)}
      </> : <>
        <h2>{options[choice].reason}</h2>
        {reassurance(why||options[choice].reason)&&<p className="support-note">{reassurance(why||options[choice].reason)}</p>}
        <p className="action-muted">{options[choice].guide}</p>
        {step && <strong>眼前这步 · {step.title}</strong>}
        <label className="pace-pick">这次想做多久？<select value={today} onChange={e=>setToday(Number(e.target.value))}>
          <option value={0}>{pace?"建议 "+pace+" 分钟":"自己决定"}</option>
          {[5,10,15,25,40,60].map(m=><option key={m} value={m}>{m} 分钟</option>)}
        </select></label>
        <span>{duration?duration<=15?"先做一个 "+duration+" 分钟内能停下的动作。":"留出 "+duration+" 分钟，连着完成一段，到时再检查。":"先试试这个动作，也可以自己改"}</span>
        <Entry aria-label="下一小步" rows={3} maxLength={200} value={action} onChange={e=>setEdited(e.target.value)}/>
        <button className="primary-button" disabled={!action.trim()} onClick={()=>void save(step && !progress.next && action.trim()===step.title?{kind:'continue'}:{kind:'restart',next:action})}>就从这一步开始</button>
        <Entry rows={2} aria-label="补充卡住的原因" maxLength={400} placeholder="还有什么困难？（选填）" value={why} onChange={e=>setWhy(e.target.value)}/>
        <button className="secondary-button" onClick={()=>show('agent')}>帮我分步</button>
        <button className="secondary-button" onClick={()=>show(main?'split':'plan')}>{main?'只拆这一步':'自己分步'}</button>
        <div className="action-pair">
          <button className="secondary-button" onClick={()=>{
            const n=(index+1)%options[choice].steps.length;
            setIndex(n); setEdited(undefined);
          }}>换一个</button>
          <button className="text-button" onClick={()=>setChoice(-1)}>重新选择</button>
        </div>
      </>)}
    </fieldset>
  </section>;
}

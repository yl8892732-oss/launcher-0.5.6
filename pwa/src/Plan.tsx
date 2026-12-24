import {Entry} from './Entry';
import { useEffect, useState } from 'react';
import { newId } from './storage';
import { stats, type Step, type Part, type WorkTask } from './work';

export type SavePlan=(snapshot:WorkTask,steps:Step[],shown?:number)=>Promise<boolean>;
const expand=(p:Part):Step=>({...p,parts:[]});
const blank=():Step=>({id:newId(),title:'',done:false,parts:[]});

export function ProgressInfo({task}:{task:WorkTask}){
  const [now,setNow]=useState(Date.now);
  useEffect(()=>{
    if(task.progress?.mode!=='active')return;
    const timer=setInterval(()=>setNow(Date.now()),15000);
    return ()=>clearInterval(timer);
  },[task.progress?.mode]);
  const plan=task.plan??[], count=plan.filter(s=>s.done).length;
  const main=plan.find(s=>!s.done);
  const gaps:{start:number;end:number}[]=[];
  const data=task.progress && stats(task.progress,Math.max(task.updatedAt,now),gaps);
  return <div className="work-summary">
    {plan.length>0 && <>
      <div className="progress-caption"><strong>{main?'第 '+(plan.indexOf(main)+1)+' 步' :'计划进度'}</strong><span>已完成 {count} / {plan.length}</span><b>{Math.floor(count*100/plan.length)}%</b></div>
      <div className="step-track" role="progressbar" aria-label="已完成主步骤" aria-valuemax={plan.length} aria-valuenow={count}>
        <i style={{transform:'scaleX('+count/plan.length+')'}}/>
        {plan.length<=16 && plan.slice(1).map((s,i)=><em key={s.id} style={{left:((i+1)*100/plan.length)+'%'}}/>)}
      </div>
    </>}
    {data && <>
      <span>累计进行 {Math.floor(data.ms/60000)} 分钟 · <b className={data.interrupts?"interrupted":undefined}>打断 {data.interrupts} 次</b> · 卡住 {data.stuck} 次 · 暂停 {data.pauses} 次</span>
      {data.uncertain && <details><summary>有异常时段未计入，点此核对</summary>{gaps.map(({start,end},i)=><p key={i}>{new Date(start).toLocaleString()} 至 {new Date(end).toLocaleString()}</p>)}</details>}
      {task.progress?.events.some(e=>e.kind==='restart') && <small>卡住次数从本版选择原因时开始记录。</small>}
    </>}
  </div>;
}

function Rows({rows,change,nested=false}:{rows:Step[];change:(rows:Step[])=>void;nested?:boolean}){
  const limit=nested?30:100;
  function locked(row:Step){
    return row.done || (!nested && row.parts.length>0);
  }
  return <div className="plan-rows">
    {rows.map((row,i)=>{
      const prev=rows[i-1];
      const parts=nested?[]:row.parts;
      const label=(nested?'小步 ':'步骤 ')+(i+1);
      function update(patch:Partial<Step>){
        change(rows.map(r=>r===row?{...r,...patch}:r));
      }
      return <div key={row.id} className="plan-line" aria-current={row===rows.find(r=>!r.done)?"step":undefined}>
        {row.done?<p>✓ {row.title}</p>:<>
          <label>{label}{row.minutes?" · 约 "+row.minutes+" 分钟":""}<Entry aria-label={label} maxLength={200} value={row.title}
            disabled={parts.some(p=>p.done)} onChange={e=>update({title:e.target.value})}/></label>
          <div className="row-options">
            {!nested && !parts.length && <button onClick={()=>update({parts:[blank(),blank()]})}>拆小</button>}
            {prev && !prev.done && <button aria-label={label+'上移'} onClick={()=>{
              const next=rows.slice();next.splice(i-1,2,row,prev);change(next);
            }}>上移</button>}
            {prev && !locked(prev) && !locked(row) && prev.title.length+row.title.length<200 &&
              <button onClick={()=>change(rows.filter(r=>r!==row).map(r=>r===prev?{...prev,minutes:undefined,title:prev.title+'，'+row.title}:r))}>合并到上一步</button>}
            {!parts.some(p=>p.done) && <button onClick={()=>change(rows.filter(r=>r!==row))}>移除</button>}
          </div>
          {parts.length>0 && <Rows rows={parts.map(expand)} nested change={parts=>update({parts})}/>}
        </>}
      </div>;
    })}
    {rows.length<limit && <button className="text-button" onClick={()=>change([...rows,blank()])}>
      ＋ {nested?'添加小步':'添加步骤'}</button>}
  </div>;
}

export function PlanEditor({task,save,close,split=false}:{task:WorkTask;save:SavePlan;close:()=>void;split?:boolean}){
  const [snapshot]=useState(task);
  const [rows,setRows]=useState(()=>snapshot.plan?.length?snapshot.plan:[blank()]);
  const main=rows.find(r=>!r.done);
  const [parts,setParts]=useState<Part[]>(()=>main?.parts.length?main.parts:[blank(),blank()]);
  const draft=split && main?rows.map(r=>r===main?{...r,parts}:r):rows;
  const empty=draft.some(s=>!s.title.trim()||s.parts.some(p=>!p.title.trim()));
  const missing=draft.some(s=>!s.done && s.parts.length && s.parts.every(p=>p.done));
  return <section className="plan-editor">
    <strong>{split?main?.title:'按顺序写下要做的事'}</strong>
    <p>{split?'只拆当前步骤，其他步骤保持不变。':'每步写一个能看出做完了的动作。'}</p>
    {split?<Rows rows={parts.map(expand)} change={setParts} nested/>:<Rows rows={rows} change={setRows}/>}
    {missing && <p>请保留至少一个未完成的小步。</p>}
    <div className="action-pair"><button className="text-button" onClick={close}>取消</button>
      <button className="secondary-button" disabled={!!missing||empty||(split&&!parts.length)}
        onClick={async()=>{if(await save(snapshot,draft))close();}}>保存计划</button></div>
  </section>;
}

export function DetailPlan({task,save,busy}:{task:WorkTask;save:SavePlan;busy:boolean}){
  const current=task.completedAt===null?task.plan?.find(s=>!s.done):undefined;
  const [edit,setEdit]=useState(false);
  const [undo,setUndo]=useState<WorkTask>();
  return <fieldset className="detail-plan" disabled={busy}>
    <ProgressInfo task={task}/>
    {edit?<PlanEditor task={task} save={async(snapshot,rows)=>{
      if(!await save(snapshot,rows))return false;
      setUndo(snapshot);return true;
    }} close={()=>setEdit(false)}/>:<>
      {task.plan?.map(s=><p key={s.id} aria-current={s===current?'step':undefined}>
        {s.done?'✓ ':s===current?'● ':'○ '}{s.title}
        {s===current && s.parts.some(p=>!p.done) && <small>当前小步 · {s.parts.find(p=>!p.done)?.title}</small>}
      </p>)}
      {undo && (undo.revision??0)+1===task.revision && <button className="text-button" onClick={async()=>{
        if(await save(task,undo.plan??[]))setUndo(undefined);
      }}>撤回这次计划调整</button>}
      {task.completedAt===null && <button className="text-button" onClick={()=>setEdit(true)}>
        {task.plan?.length?'调整计划':'＋ 自己分步'}</button>}
    </>}
  </fieldset>;
}

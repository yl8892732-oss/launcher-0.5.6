import { currentStep, blocked, type WorkTask } from './work.ts';

export const month=30*86400000;
export type Preferences={enabled:boolean;since:number;minutes:number};
export const defaults:Preferences={enabled:true,since:0,minutes:0};
export type Sample={at:number; minutes:number; adjustment:number};

// Only deliberate, completed stretches are evidence. A pause never ends a sample.
export function observations(task:WorkTask,cutoff:number){
  const result:Sample[]=[];
  if(task.temporary || task.progress?.returnTo)return result;
  let start:number|undefined;
  for(const {at,kind} of task.progress?.events??[]){
    if(kind==='start'||kind==='resume'||kind==='restart'||kind==='continue')start=at;
    else {
      if((kind==='step'||kind==='finish') && start!==undefined && start>=cutoff){
        const minutes=(at-start)/60000;
        if(minutes>=1 && minutes<=240)result.push({at,minutes:Math.round(minutes),adjustment:0});
      }
      start=kind==='step'?at:undefined;
    }
  }
  for(const edit of task.paceEdits??[]){
    if(edit.at>=cutoff)result.push({at:edit.at,minutes:0,adjustment:edit.direction});
  }
  return result;
}

export function pace(samples:Sample[],prefs:Preferences,now:number,available=0){
  const recent=prefs.enabled?samples.filter(s=>s.at>Math.max(prefs.since,now-month)&&s.at<=now):[];
  const times=recent.map(s=>s.minutes).filter(Boolean).sort((a,b)=>a-b);
  const n=times.length;
  const median=n?Math.round((times[Math.floor(n/2)]+times[Math.floor((n-1)/2)])/2):0;
  const stable=n>=5 && times[Math.floor(n*.75)]<=2*times[Math.floor(n*.25)];
  const bias=recent.reduce((sum,s)=>sum+s.adjustment,0);
  const learned=stable?Math.min(240,Math.max(1,Math.round(median*(bias>=2?0.75:bias<=-2?1.25:1)))):0;
  return {count:n,median,learned,minutes:available||prefs.minutes||learned};
}

// The prefix is folded into a summary. Only the tail crosses the context boundary.
export function taskContext(task:WorkTask){
  const p=task.progress,plan=task.plan??[],events=p?.events??[];
  const current=currentStep(plan);
  const main=plan.find(s=>!s.done);
  let lastId:string|undefined;
  for(let i=events.length-1;i>=0;i--){
    if(events[i].kind==='step'){lastId=events[i].stepId;break;}
  }
  const last=lastId && plan.flatMap(s=>[s,...s.parts]).find(s=>s.id===lastId&&s.done);
  const covered=Math.max(0,events.length-6);
  let milestones=0,stops=0;
  for(let i=0;i<covered;i++){
    const e=events[i];
    if(e.kind==='step')milestones++;
    if(['interrupt','disrupted','stuck'].includes(e.kind))stops++;
  }
  return {
    taskId:task.id,revision:task.revision??0,goal:task.title,
    summary:{covered,milestones,stops,done:plan.filter(s=>s.done).length,total:plan.length,
      lastDone:(last&&last.title)||main?.parts.filter(p=>p.done).at(-1)?.title||plan.filter(s=>s.done).at(-1)?.title,main:main?.title,
      part:current!==main?current?.title:undefined,current:current?.id,cue:p?.cue??'',next:p?.next||current?.title||'',
      blocker:blocked(p)?events.at(-1)?.kind:undefined},
    recent:events.slice(covered).map(({kind,at})=>({kind,at}))
  };
}
export type Context=ReturnType<typeof taskContext>;
export function planningProgress(s:Context['summary'],includeCue:boolean){
  return {id:s.main?'step':'task',title:s.main,done:s.done,part:s.part,lastDone:s.lastDone,
    next:includeCue&&s.next!==s.part&&s.next!==s.main?s.next||undefined:undefined,
    cue:includeCue?s.cue||undefined:undefined};
}
export type Recall={pace:ReturnType<typeof pace>;context?:Context};
export function category(title:string){
  if(/复现论文|编程|代码|环境配置|配置环境|调试|开发|GPU|PyTorch/i.test(title))return '编程';
  if(/背单词|背诵|记单词/.test(title))return '记忆';
  if(/阅读|读书|看书|读论文/.test(title))return '阅读';
  if(/写|论文|报告|文档|文章/.test(title))return '写作';
  return '其他';
}
export function peers(tasks:WorkTask[],id?:string){
  const active=tasks.find(t=>t.id===id);
  return active?tasks.filter(t=>category(t.title)===category(active.title)):tasks;
}

// Correlate only explicit events for the applied first step. No inferred failures.
export function outcomes(task:WorkTask,cutoff:number){
  const events=task.progress?.events??[];
  return (task.adoptions??[]).filter(a=>a.shown>cutoff).map(a=>{
    const later=events.slice(a.offset).filter(e=>e.at>=a.at);
    const done=later.findIndex(e=>e.kind==='step'&&e.stepId===a.id);
    const start=later.slice(0,done<0?undefined:done).find(e=>
      e.stepId===a.id&&['resume','continue','restart','start'].includes(e.kind));
    return {accepted:a.at,startDelay:start?start.at-a.shown:undefined,completed:done<0?undefined:later[done].at};
  });
}
export function recall(tasks:WorkTask[],prefs:Preferences,now:number,id?:string):Recall{
  const task=tasks.find(t=>t.id===id);
  const samples=prefs.enabled?peers(tasks,id).flatMap(t=>observations(t,Math.max(prefs.since,now-month))):[];
  return {pace:pace(samples,prefs,now),context:task && taskContext(task)};
}

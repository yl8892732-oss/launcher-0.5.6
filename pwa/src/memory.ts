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
      lastDone:plan.filter(s=>s.done).at(-1)?.title,main:main?.title,
      current:current?.id,cue:p?.cue??'',next:p?.next||current?.title||'',
      blocker:blocked(p)?events.at(-1)?.kind:undefined},
    recent:events.slice(covered).map(({kind,at})=>({kind,at}))
  };
}
export type Context=ReturnType<typeof taskContext>;
export type Recall={pace:ReturnType<typeof pace>;context?:Context};
export function recall(tasks:WorkTask[],prefs:Preferences,now:number,id?:string):Recall{
  const task=tasks.find(t=>t.id===id);
  const samples=prefs.enabled?tasks.flatMap(t=>observations(t,Math.max(prefs.since,now-month))):[];
  return {pace:pace(samples,prefs,now),context:task && taskContext(task)};
}

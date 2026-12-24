import type { Task } from '../../app/src/domain';

const kinds = ['start','pause','resume','interrupt','restart','step','finish','stuck','disrupted','continue'] as const;
type Kind = typeof kinds[number];
export type WorkEvent = { at:number; kind:Kind; stepId?:string };
export type Progress = {
  mode:'active'|'paused'|'done';
  cue:string;
  next:string;
  events:WorkEvent[];
  returnTo?:string;
};
export type Part = { id:string; title:string; done:boolean; minutes?:number };
export type Step = Part & { parts:Part[] };
export type WorkTask = Task & { pinned?:boolean; firstAt?:number; progress?:Progress; plan?:Step[]; revision?:number; temporary?:boolean;
  adoptions?:{shown:number;at:number;offset:number;id:string}[];
  paceEdits?:{at:number;direction:number}[] };

export function currentStep(plan?:Step[]) {
  const main=plan?.find(s=>!s.done);
  return main?.parts.find(p=>!p.done) ?? main;
}

const validId=(id:string)=>typeof id==='string' && /^[a-zA-Z0-9_-]{1,128}$/.test(id);
export function readPlan(plan:Step[]):Step[] {
  const ids=new Set<string>();
  const invalid=Error('请核对步骤，每步 1–200 字，最多 100 个主步骤，每步最多 30 个小步');
  function read(row:Part):Part {
    if(!row || !validId(row.id) || ids.has(row.id) || typeof row.done!=='boolean' ||
      typeof row.title!=='string' || !row.title.trim() || row.title.length>200) throw invalid;
    if(row.minutes!==undefined && (!Number.isInteger(row.minutes)||row.minutes<1||row.minutes>240))throw invalid;
    ids.add(row.id);
    return {id:row.id,title:row.title.trim(),done:row.done,...(row.minutes?{minutes:row.minutes}:{})};
  }
  if(!Array.isArray(plan)||plan.length>100)throw invalid;
  return plan.map(row=>{
    const main=read(row);
    if(!Array.isArray(row.parts)||row.parts.length>30)throw invalid;
    const parts=row.parts.map(read);
    if(parts.length && parts.every(p=>p.done)!==main.done)throw invalid;
    return {...main,parts};
  });
}

export function revisePlan(task:WorkTask,revision:number|undefined,rows:Step[],shown?:number):WorkTask {
  if(task.completedAt!==null || task.revision!==revision)throw Error('进度已变化，请重新打开');
  const plan=readPlan(rows);
  const fixed=(list:Step[])=>list.flatMap(s=>s.done?[s]:s.parts.some(p=>p.done)?
    [{...s,parts:s.parts.filter(p=>p.done)}]:[]);
  if(JSON.stringify(fixed(plan))!==JSON.stringify(fixed(task.plan??[])))throw Error('请保留已完成的步骤');
  const now=Date.now();
  // Adding a new milestone does not imply a preference for shorter sessions.
  const old=new Map(task.plan?.map(s=>[s.id,Math.max(1,s.parts.length)]));
  const change=plan.reduce((n,s)=>n+(old.has(s.id)?Math.max(1,s.parts.length)-old.get(s.id)!:0),0);
  const direction=Math.sign(change || (plan.length<old.size?-1:0));
  const paceEdits=(task.paceEdits??[]).filter(e=>e.at>now-30*86400000);
  if(direction && task.plan?.length && plan.length)paceEdits.push({at:now,direction});
  const adoptions=task.adoptions?.filter(a=>a.shown>now-30*86400000 &&
    plan.some(s=>s.id===a.id||s.parts.some(p=>p.id===a.id)))??[];
  const first=currentStep(plan);
  if(shown&&shown<=now&&first)adoptions.push({shown,at:now,offset:task.progress?.events.length??0,id:first.id});
  return {...task,adoptions,paceEdits,plan,revision:(revision??0)+1,updatedAt:Date.now()};
}

export function blocked(p?:Progress){
  const last=p?.events.at(-1)?.kind;
  return p?.mode==='active' && (last==='stuck'||last==='disrupted');
}

export function stats(p:Progress,now:number,gaps?:{start:number;end:number}[]){
  let start:number|undefined,ms=0,interrupts=0,stuck=0,pauses=0,uncertain=false;
  function close(end:number){
    if(start===undefined)return;
    const elapsed=end-start;
    if(elapsed<0 || elapsed>4*3600000){uncertain=true;gaps?.push({start,end});}
    else ms+=elapsed;
    start=undefined;
  }
  for(const {kind,at} of p.events){
    if(kind==='start'||kind==='resume')start=at;
    else if(kind==='step'){close(at);start=at;}
    else if(kind==='restart'||kind==='continue')start??=at;
    else {
      close(at);
      if(kind==='stuck')stuck++;
      if(kind==='pause')pauses++;
      if(kind==='disrupted'||kind==='interrupt')interrupts++;
    }
  }
  if(p.mode==='active')close(now);
  return {ms,interrupts,stuck,pauses,uncertain};
}

export function readProgress(p: Progress, completed: boolean): Progress {
  const invalid = new Error('备份中的任务进度不完整');
  if (typeof p.cue !== 'string' || typeof p.next !== 'string' || p.cue.length > 200 || p.next.length > 200 ||
      !Array.isArray(p.events) || !p.events.length || !['active','paused','done'].includes(p.mode)) throw invalid;
  const events = p.events.map(e => {
    if (!e || !kinds.includes(e.kind) || !Number.isSafeInteger(e.at) || e.at < 0 || e.at > 8640000000000000) throw invalid;
    if(e.stepId!==undefined&&!validId(e.stepId))throw invalid;
    return { at:e.at, kind:e.kind, ...(e.stepId?{stepId:e.stepId}:{}) };
  });
  // Restoring a backup must never replace another device's current activity.
  return { mode:completed ? 'done' : 'paused', cue:p.cue, next:p.next, events };
}

export function currentTask(tasks: WorkTask[]) {
  const available = tasks.filter(t => t.completedAt === null && t.progress && t.progress.mode !== 'done');
  return available.find(t => t.progress?.mode === 'active') ??
    available.sort((a,b) => b.progress!.events.at(-1)!.at - a.progress!.events.at(-1)!.at)[0];
}

export type WorkAction =
  | { kind:'start' }
  | { kind:'pause'; cue:string; next:string }
  | { kind:'restart'; next:string }
  | { kind:'stuck'|'disrupted'|'continue' }
  | { kind:'step'; stepId?:string; revision?:number }
  | { kind:'interrupt'; title:string };

export function advance(task:WorkTask, action:WorkAction, at:number, parent?:string):WorkTask {
  if (task.completedAt !== null) throw new Error('任务已完成');
  const old = task.progress;
  if (action.kind === 'start' ? old?.mode === 'active' : old?.mode !== 'active')
    throw new Error('任务状态已变，请重新打开');
  if (action.kind === 'interrupt' && old?.returnTo) throw new Error('先处理这件临时任务');
  if ((action.kind==='stuck'||action.kind==='disrupted') && blocked(old)) return task;
  let plan=task.plan;
  if(action.kind==='step' && !old?.next){
    const step=currentStep(plan);
    if(!step || step.id!==action.stepId || task.revision!==action.revision)
      throw Error('步骤已经变化，请重新打开');
    plan=plan!.map(row=>{
      const parts=row.parts.map(p=>p.id===step.id?{...p,done:true}:p);
      return {...row,parts,done:row.done || row.id===step.id || (parts.length>0 && parts.every(p=>p.done))};
    });
  } else if(action.kind==='step' && action.stepId) throw Error('步骤已经变化');
  const kind = action.kind === 'start' && old ? 'resume' : action.kind;
  const cue = action.kind === 'pause' ? action.cue.trim() : old?.cue ?? '';
  const next = 'next' in action ? action.next.trim() : action.kind === 'step' ? '' : old?.next ?? '';
  if (cue.length > 200 || next.length > 200 || (action.kind === 'restart' && !next))
    throw new Error('请把下一步写成 200 字以内的短句');
  const stepId=action.kind==='step'?action.stepId:
    !next&&['resume','continue','start'].includes(kind)?currentStep(plan)?.id:undefined;
  const progress:Progress = {
    mode: kind === 'pause' || kind === 'interrupt' ? 'paused' : 'active', cue, next,
    events: [...(old?.events ?? []), {kind,at,...(stepId?{stepId}:{})}],
  };
  const returnTo = parent ?? old?.returnTo;
  if (returnTo) progress.returnTo = returnTo;
  return { ...task, ...(parent?{temporary:true}:{}), plan, revision:(task.revision??0)+1, updatedAt:at, progress };
}

export function markCompletion(task:WorkTask, at:number): WorkTask {
  const done = task.completedAt === null;
  const updated:WorkTask = { ...task, revision:(task.revision??0)+1, completedAt:done ? at : null, updatedAt:at, reminderAt:null, notificationId:null };
  if (task.progress) {
    const { cue, next, events } = task.progress;
    updated.progress = { mode:done ? 'done' : 'paused', cue, next,
      events: done ? [...events,{kind:'finish',at}] : events };
  }
  return updated;
}

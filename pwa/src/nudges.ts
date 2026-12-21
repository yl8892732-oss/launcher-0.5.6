import type {WorkTask} from './work';
import type {PushPlan} from './storage';

export type Options={enabled:boolean; muted?:string; day?:string; count?:number; counted?:number};
export type Choice='on'|'off'|'later'|'mute'|'unmute';
const day=(at:number)=>new Date(at).toDateString();
const minute=60000;

export function decide(tasks:WorkTask[],plans:PushPlan[],settings:Options,now:number,choice?:Choice) {
  const old=plans.find(p=>p.taskId==='@resume');
  const today=day(now);
  const prefs={...settings};
  if(prefs.day!==today){prefs.day=today;prefs.count=0;prefs.muted=undefined;}
  if(old?.due && old.due<=now && day(old.due)===today && prefs.counted!==old.revision){
    // Count reserved slots conservatively even if the device missed the push.
    prefs.count=(prefs.count||0)+1;
    prefs.counted=old.revision;
  }
  if(choice==='off'||choice==='on')prefs.enabled=choice==='on';
  if(choice==='mute'||choice==='unmute')prefs.muted=choice==='mute'?today:undefined;
  const live=tasks.filter(t=>t.completedAt===null);
  const active=live.find(t=>t.progress?.mode==='active');
  const candidates=live.flatMap(t=>{
    if(t.bucket!=='today'||t.temporary||(active&&active!==t))return [];
    const event=t.progress?.events.at(-1);
    const delay=!event && t.firstAt?120:event?.kind==='stuck'||event?.kind==='disrupted'?15:
      event?.kind==='pause'||event?.kind==='interrupt'?30:0;
    const at=event?.at??t.firstAt;
    if(!delay||!at||at>now||day(at)!==today)return [];
    const episode=t.id+'_'+at;
    const same=old?.episode===episode && old?.target===t.id;
    const due=same && choice==='later'?now+30*minute:same && old?.due?old.due:at+delay*minute;
    const d=new Date(due);
    if(day(due)!==today||d.getHours()<8||d.getHours()*60+d.getMinutes()>=1315)return [];
    if(due<=now && (!same || choice==='later'))return [];
    if(due>now && ((prefs.count||0)>=2||plans.some(p=>p!==old&&p.due&&Math.abs(p.due-due)<=10*minute)))return [];
    return [{target:t.id,episode,due,at}];
  }).sort((a,b)=>b.at-a.at);
  const next=prefs.enabled&&!prefs.muted?candidates[0]:undefined;
  return {prefs,old,next};
}

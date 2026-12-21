import { useMemo, useState } from 'react';
import type { Task } from '../../app/src/domain';
import { monthStart, reviewMonth } from './review';
import './review.css';

const weekdays = ['一','二','三','四','五','六','日'];
const clock = new Intl.DateTimeFormat('zh-CN', { hour:'2-digit', minute:'2-digit', hourCycle:'h23' });

function Arrow({ forward = false }: { forward?: boolean }) {
  return <svg aria-hidden="true" width="20" height="20" viewBox="0 0 20 20" fill="none">
    <path d={forward ? 'M7 3l7 7-7 7' : 'M13 3l-7 7 7 7'} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"/>
  </svg>;
}

export function ReviewCalendar({ tasks, now, back, open }: {
  tasks: Task[]; now: number; back: () => void; open: (task: Task) => void;
}) {
  const current = monthStart(now);
  const today = new Date(now).getDate();
  const [month, setMonth] = useState(current);
  const [day, setDay] = useState(today);
  const data = useMemo(() => reviewMonth(tasks, month), [tasks, month]);
  const items = data.byDay[day - 1] ?? [];
  const activity = data.activity[day - 1] ?? [];
  const isCurrent = month === current;
  function move(offset: number) {
    const target = monthStart(month, offset);
    if (target > current || new Date(target).getFullYear() < 1) return;
    setMonth(target);
    setDay(target === current ? today : reviewMonth(tasks,target).latest);
  }

  return <section className="review" aria-label="完成回顾">
    <header className="review-bar">
      <button className="review-back" onClick={back}><Arrow/>任务</button>
      <h1>回顾</h1>
      <button className="review-today" onClick={() => { setMonth(current); setDay(today); }}>今天</button>
    </header>
    <div className="review-month">
      <div aria-live="polite">
        <h2>{data.year}年{data.month}月</h2>
        <p>{data.activeDays ? `完成 ${data.total} 件 · 有记录 ${data.activeDays} 天` : '这个月暂无记录'}</p>
        {(data.resumed>0 || data.steps>0) && <p>继续或重启 {data.resumed} 次 · 走完 {data.steps} 小步</p>}
      </div>
      <button aria-label="上个月" onClick={() => move(-1)}><Arrow/></button>
      <button aria-label="下个月" disabled={month >= current} onClick={() => move(1)}><Arrow forward/></button>
    </div>
    <div className="review-grid" aria-label="按日期查看完成任务" role="group">
      {weekdays.map(label => <span key={label} aria-hidden="true">{label}</span>)}
      {data.byDay.map((list,index) => {
        const n = index + 1;
        return <button key={n} className={index + data.leading >= 7 ? 'later-week' : undefined}
          style={index === 0 ? {gridColumnStart:data.leading + 1} : undefined}
          disabled={isCurrent && n > today} aria-pressed={n === day}
          aria-current={isCurrent && n === today ? 'date' : undefined}
          aria-label={`${data.month}月${n}日，完成 ${list.length} 件，有行动记录 ${data.activity[index].length} 件`}
          onClick={() => setDay(n)}>
          <span>{n}</span>{(list.length > 0 || data.activity[index].length > 0) && <i aria-hidden="true"/>}
        </button>;
      })}
    </div>
    <div className="review-day" aria-live="polite">
      <h2>{data.month}月{day}日 <span>周{weekdays[(data.leading + day - 1) % 7]}</span></h2>
      <span>完成 {items.length} 件</span>
    </div>
    {items.length ? <ul className="review-items" key={month + '-' + day}>
      {items.map(task => <li key={task.id}>
        <button onClick={e => { e.currentTarget.focus({preventScroll:true}); open(task); }}>
          <time dateTime={new Date(task.completedAt!).toISOString()}>{clock.format(task.completedAt!)}</time>
          <span>{task.title}</span><Arrow forward/>
        </button>
      </li>)}
    </ul> : !activity.length && <p className="review-empty">这一天暂无记录</p>}
    {activity.length>0 && <>
      <h2 className="activity-heading">当天的行动</h2>
      <ul className="review-items activity-list">{activity.map(({task,events})=>{
        const counts = events.reduce((map,e)=>map.set(e.kind,(map.get(e.kind)??0)+1),new Map<string,number>());
        const labels: Record<string,string>={start:'开始',resume:'继续',pause:'暂停',restart:'卡住后重启',interrupt:'临时离开',step:'完成小步',stuck:'卡住',disrupted:'被打断',continue:'接着做'};
        return <li key={task.id}><button onClick={e=>{e.currentTarget.focus({preventScroll:true});open(task);}}>
          <span>{task.title}<small>{Array.from(counts,([k,n])=>labels[k]+(n>1 ? ' × '+n : '')).join(' · ')}</small></span><Arrow forward/>
        </button></li>;
      })}</ul>
    </>}
    <p className="review-note">按本机时间展示。完成与行动分开统计，撤销完成仍保留行动，删除任务会一并移除记录。</p>
  </section>;
}

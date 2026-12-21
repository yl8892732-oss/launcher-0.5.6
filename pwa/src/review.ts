import type { Task } from '../../app/src/domain';
import type { WorkEvent, WorkTask } from './work';

export function monthStart(time: number, offset = 0) {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth() + offset, 1, 12).getTime();
}

export function reviewMonth(tasks: WorkTask[], month: number) {
  const first = new Date(monthStart(month));
  const days = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  const byDay = Array.from({ length: days }, () => [] as Task[]);
  const activity = Array.from({ length:days }, () => [] as { task:WorkTask; events:WorkEvent[] }[]);
  let resumed=0;
  let steps=0;
  // Group by local civil date. Elapsed days can be 23 or 25 hours long.
  for (const task of tasks) {
    const daily=new Map<number,WorkEvent[]>();
    for (const event of task.progress?.events ?? []) {
      const when=new Date(event.at);
      if (event.kind==='finish' || when.getFullYear()!==first.getFullYear() || when.getMonth()!==first.getMonth()) continue;
      if (event.kind==='resume' || event.kind==='restart') resumed++;
      if (event.kind==='step') steps++;
      const index=when.getDate()-1;
      if (!daily.has(index)) daily.set(index,[]);
      daily.get(index)!.push(event);
    }
    daily.forEach((events,index)=>activity[index].push({task,events}));
    if (task.completedAt === null) continue;
    const date = new Date(task.completedAt);
    if (date.getFullYear() === first.getFullYear() && date.getMonth() === first.getMonth())
      byDay[date.getDate() - 1].push(task);
  }
  let total = 0;
  let activeDays = 0;
  let latest = 1;
  byDay.forEach((items, index) => {
    if (!items.length && !activity[index].length) return;
    items.sort((a,b) => a.completedAt! - b.completedAt! || a.id.localeCompare(b.id));
    total += items.length;
    activeDays++;
    latest = index + 1;
  });
  return { year: first.getFullYear(), month: first.getMonth() + 1,
    leading: (first.getDay() + 6) % 7, byDay, total, activeDays, latest, activity, resumed, steps };
}

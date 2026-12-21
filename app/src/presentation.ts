export type TaskList = 'today' | 'later' | 'completed';

/** A new task must be actionable, even when entered from completed history. */
export function quickTaskBucket(list: TaskList): 'today' | 'later' {
  return list === 'later' ? 'later' : 'today';
}

// The current product UI is Chinese; device locale still controls its time zone,
// but must not create mixed English/Chinese chrome (observed on the first iPhone).
export function formatHeaderDate(time = Date.now()): string {
  return new Date(time).toLocaleDateString('zh-CN', {
    month: 'long', day: 'numeric', weekday: 'long',
  });
}

export function formatTaskDate(time: number | null): string {
  if (time === null) return '未设置';
  return new Date(time).toLocaleString('zh-CN', {
    year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hour12: false,
  });
}

import type { Task } from '../../app/src/domain.ts';
import { buildCalendarEvent, type CalendarOptions } from './calendar.ts';

export function calendarFile(task: Task, options: CalendarOptions = {}): File {
  return new File([buildCalendarEvent(task, options)], 'launcher-deadline.ics', { type: 'text/calendar;charset=utf-8' });
}
export function canShareCalendar(file: File): boolean {
  try { return typeof navigator.share === 'function' && typeof navigator.canShare === 'function' && navigator.canShare({ files: [file] }); }
  catch { return false; }
}
export function downloadCalendar(file: File): void {
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  try {
    a.href = url; a.download = file.name;
    document.body.appendChild(a); a.click();
  } finally {
    a.remove();
    // iOS may consume the URL after the click or after this panel is closed.
    window.setTimeout(() => URL.revokeObjectURL(url), 60000);
  }
}
export async function shareCalendar(file: File): Promise<'handed-off' | 'cancelled'> {
  if (!canShareCalendar(file)) throw new Error('此浏览器暂不支持分享日历文件，请使用导出。');
  try { await navigator.share({ files: [file] }); return 'handed-off'; }
  catch (e) {
    if (e && typeof e === 'object' && 'name' in e && e.name === 'AbortError') return 'cancelled';
    throw new Error('分享未完成，请重试或使用导出日历文件。');
  }
}

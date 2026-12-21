import { validateInput, type Task } from '../../app/src/domain.ts';

export interface CalendarOptions {
  /** null means no VALARM; a file alarm is not proof that iOS scheduled it. */
  alarmMinutesBefore?: number | null;
  includeNotes?: boolean;
  now?: number;
}
const encoder = new TextEncoder();
function stamp(value: number): string {
  if (!Number.isSafeInteger(value)) throw new Error('日历时间无效');
  const date = new Date(value);
  const year = date.getUTCFullYear();
  if (!Number.isFinite(date.getTime()) || year < 1 || year > 9999) throw new Error('日历时间超出支持范围');
  return date.toISOString().slice(0, 19).replace(/[-:]/g, '') + 'Z';
}
function text(value: string): string {
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '')
    .replace(/\\/g, '\\\\').replace(/\r\n|\r|\n/g, '\\n').replace(/;/g, '\\;').replace(/,/g, '\\,');
}
// RFC 5545: <=75 octets per content line, continuation starts with one space.
// Iterate code points so a multibyte Chinese character is never split in half.
function fold(line: string): string {
  const parts: string[] = [];
  let current = '', bytes = 0;
  for (const char of line) {
    const count = encoder.encode(char).length;
    if (bytes + count > 75) { parts.push(current); current = ' '; bytes = 1; }
    current += char; bytes += count;
  }
  parts.push(current);
  return parts.join('\r\n');
}
/** Creates a local calendar file only. It never writes to Calendar or requests permission. */
export function buildCalendarEvent(task: Task, options: CalendarOptions = {}): string {
  const error = validateInput({ ...task, reminderAt: null });
  if (error) throw new Error(error);
  if (typeof task.id !== 'string' || !task.id || task.id.length > 200) throw new Error('任务标识无效');
  if (task.completedAt !== null) throw new Error('已完成任务无需新建提醒日程');
  if (task.dueAt === null) throw new Error('请先设置截止时间');
  const now = options.now ?? Date.now();
  const alarm = options.alarmMinutesBefore ?? null;
  if (alarm !== null && ![0, 5, 10, 15, 30, 60].includes(alarm)) throw new Error('日历提醒提前量无效');
  if (alarm !== null && task.dueAt - alarm * 60000 <= now) throw new Error('请选择仍在未来的提醒时间');
  const lines = [
    'BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Launcher//Deadline Export//ZH',
    'CALSCALE:GREGORIAN', 'BEGIN:VEVENT',
    `UID:${encodeURIComponent(task.id)}@launcher.local`, `DTSTAMP:${stamp(now)}`,
    `DTSTART:${stamp(task.dueAt)}`, `SUMMARY:${text(`截止 · ${task.title.trim()}`)}`,
    `DESCRIPTION:${text('来自启动器的截止时间。导出不代表已加入日历；后续改期或完成不会自动同步。' + (options.includeNotes === true && task.notes ? '\n\n' + task.notes : ''))}`,
    'STATUS:CONFIRMED', 'TRANSP:TRANSPARENT',
  ];
  // A DATE-TIME VEVENT without DTEND/DURATION is a zero-duration point event,
  // not a claim about how long doing the task will take (RFC 5545 section 3.6.1).
  if (alarm !== null) lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:任务截止提醒', `TRIGGER:-PT${alarm}M`, 'END:VALARM');
  lines.push('END:VEVENT', 'END:VCALENDAR');
  return lines.map(fold).join('\r\n') + '\r\n';
}

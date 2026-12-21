export interface TaskInput {
  title: string;
  notes: string;
  bucket: 'today' | 'later';
  dueAt: number | null;
  reminderAt: number | null;
}

export interface Task extends TaskInput {
  id: string;
  completedAt: number | null;
  notificationId: string | null;
  createdAt: number;
  updatedAt: number;
}

export const MAX_TITLE_LENGTH = 200;
export const MAX_NOTES_LENGTH = 10000;

export function validateInput(input: TaskInput, now = Date.now()): string | null {
  if (!input || typeof input.title !== 'string' || !input.title.trim()) return '请输入任务标题';
  if (input.title.trim().length > MAX_TITLE_LENGTH) return '标题不能超过200个字符';
  if (typeof input.notes !== 'string' || input.notes.length > MAX_NOTES_LENGTH) return '备注不能超过10000个字符';
  if (input.bucket !== 'today' && input.bucket !== 'later') return '任务分组无效';
  for (const value of [input.dueAt, input.reminderAt]) {
    if (value !== null && (typeof value !== 'number' || !Number.isSafeInteger(value) || Math.abs(value) > 8640000000000000)) return '日期时间无效';
  }
  if (input.reminderAt !== null && input.reminderAt <= now) return '提醒时间必须在未来';
  return null;
}

/** Local calendar boundary, not a fixed 24h interval (DST safe). */
export function classifyTask(task: Task, now = Date.now()): 'today' | 'later' | 'completed' {
  if (task.completedAt !== null) return 'completed';
  const tomorrow = new Date(now);
  tomorrow.setHours(24, 0, 0, 0);
  return task.bucket === 'today' || (task.dueAt !== null && task.dueAt < tomorrow.getTime()) ? 'today' : 'later';
}

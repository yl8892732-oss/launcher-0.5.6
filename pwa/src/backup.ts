import type { Task } from '../../app/src/domain';
import { readPlan, readProgress, type WorkTask } from './work.ts';

const timestamp = (value: unknown): value is number =>
  typeof value === 'number' && Number.isSafeInteger(value) && value >= 0 && value <= 8640000000000000;

export function parseBackup(text: string, validate: (task: Task) => string | null): WorkTask[] {
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('无法读取 JSON，请选择启动器的备份文件'); }
  if (![1,2,3].includes(data?.schemaVersion) || !Array.isArray(data.tasks) || typeof data.exportedAt !== 'string' ||
      !Number.isFinite(Date.parse(data.exportedAt))) throw new Error('备份格式或版本不支持');
  const ids = new Set<string>();
  return data.tasks.map((row: WorkTask, i: number) => {
    const invalid = new Error(`第 ${i+1} 条任务无效或重复，本次没有导入`);
    if (!row || typeof row.id !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(row.id) || ids.has(row.id) ||
        !timestamp(row.createdAt) || !timestamp(row.updatedAt) ||
        (row.completedAt !== null && !timestamp(row.completedAt)) || row.reminderAt != null ||
        validate(row) || row.title !== row.title.trim()) throw invalid;
    ids.add(row.id);
    const { id,title,notes,bucket,dueAt,createdAt,updatedAt,completedAt } = row;
    const task: WorkTask = { id,title,notes,bucket,dueAt,createdAt,updatedAt,completedAt,notificationId:null,reminderAt:null };
    if (data.schemaVersion >= 2 && row.progress) task.progress = readProgress(row.progress, completedAt !== null);
    if(data.schemaVersion===3 && row.plan!==undefined) task.plan=readPlan(row.plan);
    if(data.schemaVersion===3 && row.temporary===true)task.temporary=true;
    if(row.pinned===true){
      if(task.plan || task.progress || task.dueAt!==null || task.temporary)throw invalid;
      task.pinned=true;
    }
    return task;
  });
}

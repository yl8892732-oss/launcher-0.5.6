import * as SQLite from 'expo-sqlite';
import { randomUUID } from 'expo-crypto';
import { validateInput, type Task, type TaskInput } from './domain';
import { reconcile } from './notifications';

// SDK58 SQLiteDatabase.ts: openDatabaseAsync, parameterized run/get*, transactions.
let database: Promise<SQLite.SQLiteDatabase> | undefined;
let queue: Promise<unknown> = Promise.resolve();
let reminderWarnings: string[] = [];
/** Snapshot only; callers read it after a queued refresh/write has finished. */
export function getReminderWarnings(): string[] { return [...reminderWarnings]; }
function serial<T>(operation: () => Promise<T>): Promise<T> {
  const next = queue.then(operation);
  queue = next.catch(() => undefined); // One failed write must not poison the queue.
  return next;
}

async function db(): Promise<SQLite.SQLiteDatabase> {
  if (!database) {
    database = (async () => {
      const connection = await SQLite.openDatabaseAsync('launcher.db');
      try {
        await connection.execAsync('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;');
        const version = await connection.getFirstAsync<{ user_version: number }>('PRAGMA user_version');
        if ((version?.user_version ?? 0) > 1) throw new Error('数据库版本较新，请升级应用，现有数据未修改');
        if ((version?.user_version ?? 0) < 1) {
          await connection.withTransactionAsync(async () => {
            await connection.execAsync(`
              CREATE TABLE tasks (
                id TEXT PRIMARY KEY NOT NULL,
                title TEXT NOT NULL CHECK(length(trim(title)) > 0),
                notes TEXT NOT NULL DEFAULT '',
                bucket TEXT NOT NULL CHECK(bucket IN ('today','later')),
                completed_at INTEGER, due_at INTEGER, reminder_at INTEGER,
                notification_id TEXT, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL
              );
              CREATE INDEX tasks_completion_due ON tasks(completed_at, due_at);
              PRAGMA user_version = 1;
            `);
          });
        }
        return connection;
      } catch (error) {
        await connection.closeAsync().catch(() => undefined);
        throw error;
      }
    })();
    database.catch(() => { database = undefined; });
  }
  return database;
}

const SELECT = `SELECT id,title,notes,bucket,completed_at AS completedAt,due_at AS dueAt,
  reminder_at AS reminderAt,notification_id AS notificationId,created_at AS createdAt,updated_at AS updatedAt FROM tasks`;
async function all(): Promise<Task[]> {
  return (await db()).getAllAsync<Task>(SELECT + ' ORDER BY created_at DESC, id ASC');
}
async function get(id: string): Promise<Task> {
  const task = await (await db()).getFirstAsync<Task>(SELECT + ' WHERE id = ?', id);
  if (!task) throw new Error('任务不存在，可能已被删除');
  return task;
}

/** Notification errors are recoverable; SQLite errors remain explicit. */
async function sync(): Promise<void> {
  const tasks = await all();
  let result;
  try {
    result = await reconcile(tasks);
    reminderWarnings = [...new Set(result.errors.map(message => message.startsWith('取消')
      ? '部分旧提醒未能取消，系统仍可能显示；请稍后重新校对。'
      : '部分提醒未能安排，请检查权限并稍后重新校对。'))];
  } catch (error) {
    reminderWarnings = ['系统提醒状态暂时无法确认，旧提醒可能仍保留；请稍后重新校对。'];
    // Cannot verify OS state: do not claim existing reminders are scheduled.
    await (await db()).runAsync('UPDATE tasks SET notification_id = NULL WHERE notification_id IS NOT NULL');
    console.warn('提醒校对失败；任务已保留，将在下次前台重试', error);
    return;
  }
  const connection = await db();
  for (const task of tasks) {
    const identifier = result.notificationIds.get(task.id) ?? null;
    if (identifier !== task.notificationId) {
      await connection.runAsync('UPDATE tasks SET notification_id = ? WHERE id = ?', identifier, task.id);
    }
  }
  if (result.errors.length) console.warn(result.errors.join('\n'));
}

/** Post-commit bookkeeping must never turn a saved task into an apparent failed save. */
async function afterSave(): Promise<void> {
  try { await sync(); } catch (error) {
    reminderWarnings = ['提醒状态未能确认，旧提醒可能仍保留；请稍后重新校对。'];
    console.warn('任务已保存，提醒状态更新失败；稍后重试', error);
  }
}

export function initDatabase(): Promise<void> {
  return serial(async () => { await db(); });
}
// Reads use the same queue to avoid entering a migration transaction or returning half-reconciled writes.
export function listTasks(): Promise<Task[]> { return serial(all); }

export function createTask(input: TaskInput): Promise<Task> {
  const snapshot = { ...input };
  return serial(async () => {
    const error = validateInput(snapshot);
    if (error) throw new Error(error);
    const now = Date.now();
    const id = randomUUID();
    await (await db()).runAsync(
      'INSERT INTO tasks (id,title,notes,bucket,due_at,reminder_at,created_at,updated_at) VALUES (?,?,?,?,?,?,?,?)',
      id, snapshot.title.trim(), snapshot.notes, snapshot.bucket, snapshot.dueAt, snapshot.reminderAt, now, now,
    );
    await afterSave();
    return get(id);
  });
}

export function updateTask(id: string, input: TaskInput): Promise<Task> {
  const snapshot = { ...input };
  return serial(async () => {
    const current = await get(id);
    // Keeping an already elapsed reminder while editing notes is legal; never replay it.
    const validation = snapshot.reminderAt === current.reminderAt ? { ...snapshot, reminderAt: null } : snapshot;
    const error = validateInput(validation);
    if (error) throw new Error(error);
    await (await db()).runAsync(
      'UPDATE tasks SET title=?,notes=?,bucket=?,due_at=?,reminder_at=?,notification_id=NULL,updated_at=? WHERE id=?',
      snapshot.title.trim(), snapshot.notes, snapshot.bucket, snapshot.dueAt, snapshot.reminderAt, Date.now(), id,
    );
    await afterSave();
    return get(id);
  });
}

export function toggleTask(id: string): Promise<Task> {
  return serial(async () => {
    const current = await get(id);
    const now = Date.now();
    await (await db()).runAsync('UPDATE tasks SET completed_at=?,notification_id=NULL,updated_at=? WHERE id=?', current.completedAt === null ? now : null, now, id);
    await afterSave();
    return get(id);
  });
}

export function deleteTask(id: string): Promise<void> {
  return serial(async () => {
    await (await db()).runAsync('DELETE FROM tasks WHERE id=?', id);
    await afterSave();
  });
}

export function reconcileReminders(): Promise<void> { return serial(sync); }

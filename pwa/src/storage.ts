import {decide,type Choice,type Options} from './nudges.ts';
import { validateInput, type Task, type TaskInput } from '../../app/src/domain';
import type { Preferences } from './memory';
import { parseBackup } from './backup.ts';
import { revisePlan, type Step, advance, markCompletion, type WorkAction, type WorkTask } from './work.ts';

const DB_NAME = 'launcher-pwa';
const DB_VERSION = 2;
const PLANS = 'push-plans';
const DEVICE = 'push-device';
const STORE = 'tasks';
let connection: Promise<IDBDatabase> | undefined;
let queue: Promise<unknown> = Promise.resolve();

// A rejected operation must not poison subsequent reads or writes.
function serial<T>(operation: () => Promise<T>): Promise<T> {
  const result = queue.then(operation);
  queue = result.catch(() => undefined);
  return result;
}

function openDatabase(): Promise<IDBDatabase> {
  if (connection) return connection;
  const pending = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB 不可用，无法保存本机数据'));
      return;
    }
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    let rejected = false;
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE, { keyPath: 'id' });
      if (!db.objectStoreNames.contains(PLANS)) db.createObjectStore(PLANS, { keyPath: 'taskId' });
      if (!db.objectStoreNames.contains(DEVICE)) db.createObjectStore(DEVICE);
    };
    request.onblocked = () => {
      rejected = true;
      reject(new Error('数据库打开被其他页面阻止，请关闭其他页面后重试'));
    };
    request.onerror = () => reject(request.error ?? new Error('数据库打开失败'));
    request.onsuccess = () => {
      const db = request.result;
      // A blocked request may succeed later; never leak that connection.
      if (rejected) { db.close(); return; }
      db.onversionchange = () => { db.close(); connection = undefined; };
      db.onclose = () => { connection = undefined; };
      resolve(db);
    };
  });
  connection = pending;
  void pending.catch(() => { if (connection === pending) connection = undefined; });
  return pending;
}

// Request success is not a commit. Resolve only when the complete event fires.
async function transaction<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore, setResult: (value: T) => void, fail: (error: unknown) => void) => void): Promise<T> {
  const db = await openDatabase();
  return new Promise<T>((resolve, reject) => {
    const tx = db.transaction([STORE, PLANS, DEVICE], mode);
    let result: T;
    let failure: unknown;
    tx.oncomplete = () => resolve(result);
    tx.onerror = event => {
      failure ??= (event.target as IDBRequest).error ?? tx.error ?? new Error('数据库事务失败');
    };
    tx.onabort = () => reject(failure ?? tx.error ?? new Error('数据库事务已中止'));
    try { run(tx.objectStore(STORE), value => { result = value; }, error => { failure = error; tx.abort(); }); }
    catch (error) { failure = error; tx.abort(); }
  });
}

function normalizedInput(input: TaskInput): TaskInput {
  if (input?.reminderAt != null) throw new Error('后台提醒未启用，不能设置提醒时间');
  const value = { ...input, reminderAt: null };
  const error = validateInput(value);
  if (error) throw new Error(error);
  return { title: value.title.trim(), notes: value.notes, bucket: value.bucket, dueAt: value.dueAt, reminderAt: null };
}

export function newId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return crypto.randomUUID();
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    bytes[6] = (bytes[6]! & 0x0f) | 0x40;
    bytes[8] = (bytes[8]! & 0x3f) | 0x80;
    const hex = Array.from(bytes, value => value.toString(16).padStart(2, '0')).join('');
    return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
  }
  throw new Error('安全随机数不可用，无法创建任务');
}

export async function listTasks(): Promise<WorkTask[]> {
  return serial(() => transaction<Task[]>('readonly', (store, done) => {
    const request = store.getAll();
    request.onsuccess = () => done((request.result as Task[]).sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id)));
  }));
}

export function createThoughts(items: {title:string; bucket:'today'|'later'}[], startFirst=false) {
  const now=Date.now();
  const tasks:WorkTask[]=items.map(({title,bucket},i)=>({
    ...normalizedInput({title,bucket,notes:'',dueAt:null,reminderAt:null}),
    ...(!startFirst && !i && bucket==='today'?{firstAt:now}:{}), id:newId(), createdAt:now-i, updatedAt:now-i, completedAt:null, notificationId:null
  }));
  return serial(()=>transaction<WorkTask[]>('readwrite',(store,done,fail)=>{
    const write=()=>{
      for(const task of tasks) store.add(task);
      queueReminder(store);
      done(tasks);
    };
    if(!startFirst){write();return;}
    if(tasks[0]?.bucket!=='today')throw Error('请先选一件今天要做的事');
    // Check other tabs and commit the new batch and its start event together.
    const read=store.getAll();
    read.onsuccess=()=>{
      try {
        if((read.result as WorkTask[]).some(t=>t.progress?.mode==='active'))
          throw Error('已有进行中的任务，可以先只保存。');
        tasks[0]=advance(tasks[0],{kind:'start'},Date.now());
        write();
      } catch(error){fail(error);}
    };
  }));
}

function checkPins(store:IDBObjectStore,write:()=>void,fail:(err:unknown)=>void){
  const all=store.getAll();
  all.onsuccess=()=>{
    if((all.result as WorkTask[]).filter(t=>t.pinned && t.completedAt===null).length>=3)
      fail(Error('最多保留 3 个长期提醒，请先完成或删除一个。'));
    else write();
  };
}

export async function createTask(input: TaskInput,pinned=false): Promise<WorkTask> {
  const snapshot = { ...input };
  return serial(() => {
    const value = normalizedInput(snapshot);
    const now = Date.now();
    const task: Task = { ...value, id: newId(), createdAt: now, updatedAt: now, completedAt: null, notificationId: null };
    return transaction<WorkTask>('readwrite', (store, done,fail) => {
      if(pinned)checkPins(store,()=>{
        const pin:WorkTask={...task,bucket:'today',dueAt:null,pinned:true};
        store.add(pin);done(pin);
      },fail);
      else {store.add(task);queueReminder(store);done(task);}
    });
  });
}

function changeTask(id: string, change: (task: Task) => Task): Promise<Task> {
  return transaction<Task>('readwrite', (store, done, fail) => {
    const request = store.get(id);
    request.onsuccess = () => {
      try {
        if (!request.result) { fail(new Error('任务不存在')); return; }
        const task = change(request.result as Task);
        if (task.dueAt !== request.result.dueAt || task.completedAt !== null)
          revise(store, id, task.completedAt === null ? task.dueAt : null);
        const save=()=>{store.put(task);queueReminder(store);done(task);};
        if((task as WorkTask).pinned && request.result.completedAt!==null && task.completedAt===null)
          checkPins(store,save,fail);
        else save();
      } catch (error) { fail(error); }
    };
  });
}

export async function updateTask(id: string, input: TaskInput): Promise<Task> {
  const snapshot = { ...input };
  return serial(() => {
    const value = normalizedInput(snapshot);
    return changeTask(id, task => ({ ...task, ...value, ...(value.bucket==="later"?{firstAt:undefined}:{}), notificationId: null, updatedAt: Date.now() }));
  });
}

export async function toggleTask(id: string): Promise<Task> {
  return serial(() => changeTask(id, task => markCompletion(task, Date.now())));
}

export function savePlan(snapshot:WorkTask, steps:Step[],shown?:number) {
  return serial(()=>transaction<WorkTask>('readwrite',(store,done,fail)=>{
    const prefs=store.transaction.objectStore(DEVICE).get('memory');
    const request=store.get(snapshot.id);
    request.onsuccess=()=>{
      try{
        if(!request.result)throw Error('任务不存在');
        if(request.result.updatedAt!==snapshot.updatedAt || request.result.title!==snapshot.title)throw Error('任务内容或进度已变化，请重新打开');
        const task=revisePlan(request.result,snapshot.revision,steps,shown && shown>(prefs.result?.since??0)?shown:undefined);
        if(prefs.result?.enabled===false){delete task.paceEdits;delete task.adoptions;}
        store.put(task);
        done(task);
      }catch(error){fail(error);}
    };
  }));
}

export function work(id:string, action:WorkAction, pauseId?:string) {
  const command = { ...action };
  return serial(() => transaction<WorkTask[]>('readwrite', (store, done, fail) => {
    const request = store.getAll();
    request.onsuccess = () => {
      try {
        const rows = request.result as WorkTask[];
        const target = rows.find(t => t.id === id);
        if (!target) throw new Error('任务不存在');
        const current=rows.find(t=>t.id!==id&&t.progress?.mode==='active');
        if(current&&(command.kind!=='start'||current.id!==pauseId))throw new Error('请先暂停正在做的任务');
        const at=Date.now();
        const paused=current?advance(current,{kind:'pause',cue:current.progress!.cue,next:current.progress!.next},at):undefined;
        // A child can outlive its parent after deletion or completion in the list.
        const parentId = target.progress?.returnTo;
        if (parentId && !rows.some(row => row.id === parentId && row.progress?.mode === 'paused')) {
          delete target.progress!.returnTo;
        }
        const updated = advance(target, command, at);
        store.put(updated);
        const changes = [updated];
        if(paused){store.put(paused);changes.push(paused);}
        if (command.kind === 'interrupt') {
          const input = normalizedInput({ title:command.title, notes:'', bucket:'today', dueAt:null, reminderAt:null });
          const child = advance({ ...input, id:newId(), createdAt:at, updatedAt:at,
            completedAt:null, notificationId:null }, { kind:'start' }, at, id);
          store.add(child);
          changes.push(child);
        }
        queueReminder(store);
        done(changes);
      } catch (e) { fail(e); }
    };
  }));
}

export async function deleteTask(id: string): Promise<void> {
  return serial(() => transaction<void>('readwrite', (store, done) => {
    revise(store, id, null);
    store.delete(id);
    queueReminder(store);
    done(undefined);
  }));
}

export async function exportTasks(): Promise<string> {
  const tasks: WorkTask[] = (await listTasks()).map(({paceEdits,adoptions,firstAt,...task})=>task);
  return JSON.stringify({ schemaVersion: tasks.some(t => t.revision || t.plan || t.pinned) ? 3 : tasks.some(t=>t.progress) ? 2 : 1, exportedAt: new Date().toISOString(), tasks }, null, 2);
}

export async function previewBackup(text: string) {
  const rows = parseBackup(text, validateInput);
  const ids = new Set((await listTasks()).map(t => t.id));
  return { total: rows.length, fresh: rows.filter(t => !ids.has(t.id)).length };
}

export function restoreBackup(text: string) {
  return serial(() => {
    const rows = parseBackup(text, validateInput);
    return transaction<number>('readwrite', (store, done,fail) => {
      const request = store.getAll();
      request.onsuccess = () => {
        const existing = new Set(request.result.map((t:WorkTask)=>t.id));
        const missing = rows.filter(t => !existing.has(t.id));
        if([...request.result,...missing].filter(t=>t.pinned&&t.completedAt===null).length>3){
          fail(Error('合并后长期提醒超过 3 个，请先腾出位置。'));return;
        }
        for (const row of missing) store.add(row);
        done(missing.length);
      };
    });
  });
}

export interface PushPlan {
  target?:string; episode?:string;
  taskId: string;
  id: string;
  revision: number;
  due: number | null;
  pending: boolean;
  state: string;
}
export interface Device { id: string; secret: string }

// Task mutation and the corresponding outbox entry commit together. Keep the
// revision after cancellation so a delayed response cannot restore an old plan.
function revise(tasks: IDBObjectStore, taskId: string, due: number | null, enable = false) {
  const store = tasks.transaction.objectStore(PLANS);
  const read = store.get(taskId);
  read.onsuccess = () => {
    const old = read.result as PushPlan | undefined;
    if (!enable && old?.due == null) return;
    const valid = due !== null && due > Date.now() && due <= Date.now() + 90 * 86400000;
    store.put({ taskId, id: old?.id ?? newId(), revision: (old?.revision ?? 0) + 1,
      due: valid ? due : null, pending: true, state: 'pending' });
  };
}

export function setPush(taskId: string, due: number | null) {
  return serial(() => transaction<void>('readwrite', (tasks, done, fail) => {
    const read = tasks.get(taskId);
    read.onsuccess = () => {
      if (due !== null && (read.result?.dueAt !== due || read.result.completedAt !== null ||
          due <= Date.now() || due > Date.now() + 90 * 86400000)) {
        fail(new Error('请确认任务未完成，并设置未来 90 天内的截止时间'));
        return;
      }
      revise(tasks, taskId, due, due !== null);
      queueReminder(tasks);
      done(undefined);
    };
  }));
}

export function pushPlans() {
  return serial(() => transaction<PushPlan[]>('readonly', (tasks, done) => {
    const read = tasks.transaction.objectStore(PLANS).getAll();
    read.onsuccess = () => done(read.result);
  }));
}

export function recordPush(plan: PushPlan, state: string, pending: boolean) {
  return serial(() => transaction<void>('readwrite', (tasks, done) => {
    const store = tasks.transaction.objectStore(PLANS);
    const read = store.get(plan.taskId);
    read.onsuccess = () => {
      if (read.result?.revision === plan.revision && read.result.id === plan.id)
        store.put({ ...plan, state, pending });
      done(undefined);
    };
  }));
}

export function pushDevice(create: boolean, key:'local'|'agent'='local') {
  return serial(() => transaction<Device | undefined>('readwrite', (tasks, done) => {
    const store = tasks.transaction.objectStore(DEVICE);
    const read = store.get(key);
    read.onsuccess = () => {
      if (read.result || !create) { done(read.result); return; }
      const secret = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
        .replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
      const device = { id: newId(), secret };
      store.add(device,key);
      done(device);
    };
  }));
}

export function cancelIfCurrent(plan: PushPlan) {
  return serial(() => transaction<void>('readwrite', (tasks, done) => {
    const store = tasks.transaction.objectStore(PLANS);
    const read = store.get(plan.taskId);
    read.onsuccess = () => {
      if (read.result?.revision === plan.revision && read.result.id === plan.id)
        revise(tasks, plan.taskId, null);
      done(undefined);
    };
  }));
}

// Independent key, never part of task exports or notification credentials.
export function memoryPreferences(value?:Preferences){
  return serial(()=>transaction<Preferences|undefined>(value?"readwrite":"readonly",(tasks,done)=>{
    const store=tasks.transaction.objectStore(DEVICE);
    if(value){
      const previous=store.get('memory');
      previous.onsuccess=()=>{
        if(value.since!==(previous.result?.since??0)){
          const cursor=tasks.openCursor();
          cursor.onsuccess=()=>{
            const row=cursor.result;
            if(!row)return;
            const task:WorkTask=row.value;
            if(task.paceEdits||task.adoptions){delete task.paceEdits;delete task.adoptions;row.update(task);}
            row.continue();
          };
        }
        store.put(value,'memory');
        done(value);
      };
      return;
    }
    const request=store.get("memory");
    request.onsuccess=()=>done(request.result);
  }));
}

export function reconcile(choice?:Choice){
  return serial(()=>transaction<Options>('readwrite',(tasks,done)=>queueReminder(tasks,done,choice)));
}

// Queue revocations in the same transaction as the task, including offline edits.
function queueReminder(tasks:IDBObjectStore,done:(value:Options)=>void=()=>{},choice?:Choice){
    const devices=tasks.transaction.objectStore(DEVICE);
    const store=tasks.transaction.objectStore(PLANS);
    const deadlines=devices.get('deadlines');
    deadlines.onsuccess=()=>{if(deadlines.result===true) scheduleDeadlines(tasks);};
    const read=devices.get('nudges');
    read.onsuccess=()=>{
      if(!read.result&&!choice){done({enabled:false});return;}
      const all=tasks.getAll(),plans=store.getAll();
      plans.onsuccess=()=>{
        const {prefs,old,next}=decide(all.result,plans.result,read.result||{enabled:false},Date.now(),choice);
        if(JSON.stringify(prefs)!==JSON.stringify(read.result))devices.put(prefs,'nudges');
        if((old?.due??null)!==(next?.due??null)||old?.episode!==next?.episode)
          store.put({taskId:'@resume',id:old?.id??'resume_'+newId(),revision:(old?.revision??0)+1,
            target:next?.target,episode:next?.episode,due:next?.due??null,pending:true,state:'pending'});
        done(prefs);
      };
    };
}

// Only an explicit device-wide opt-in expands legacy per-task consent.
function scheduleDeadlines(tasks:IDBObjectStore){
  const all=tasks.getAll(), plans=tasks.transaction.objectStore(PLANS).getAll();
  plans.onsuccess=()=>{
    const known=new Map((plans.result as PushPlan[]).map(p=>[p.taskId,p.due]));
    const now=Date.now();
    for(const {id,dueAt,completedAt} of all.result as Task[]){
      if(completedAt===null && dueAt!==null && dueAt>now && dueAt<=now+90*86400000 && known.get(id)!==dueAt)
        revise(tasks,id,dueAt,true);
    }
  };
}

export interface LetterState {minute:number;enabled:boolean;pending:boolean;id:string}
export function letterState(ack?:string){
  return serial(()=>transaction<LetterState|undefined>(ack?'readwrite':'readonly',(tasks,done)=>{
    const prefs=tasks.transaction.objectStore(DEVICE);
    const read=prefs.get('letter');
    read.onsuccess=()=>{
      const row=read.result as LetterState|undefined;
      if(ack&&row?.id===ack){row.pending=false;prefs.put(row,'letter');}
      done(row);
    };
  }));
}

// The three local choices and the durable letter request commit together.
export function deadlineSetting(enabled?:boolean,minute=510){
  return serial(()=>transaction<boolean>('readwrite',(tasks,done)=>{
    const prefs=tasks.transaction.objectStore(DEVICE);
    if(enabled===undefined){
      const read=prefs.get('deadlines');
      read.onsuccess=()=>done(read.result===true);
      return;
    }
    prefs.put(enabled,'deadlines');
    prefs.put({minute,enabled,pending:true,id:newId()},'letter');
    queueReminder(tasks,()=>{},enabled?'on':'off');
    if(!enabled){
      const plans=tasks.transaction.objectStore(PLANS).getAll();
      plans.onsuccess=()=>{
        for(const p of plans.result as PushPlan[])
          if(p.taskId!=='@resume' && p.due!==null) revise(tasks,p.taskId,null);
      };
    }
    done(enabled);
  }));
}

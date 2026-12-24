import {usePageSwipe} from './usePageSwipe';
import {Entry} from './Entry';
import { lazy,Suspense,useEffect, useRef, useState } from 'react';
import type { CSSProperties, FormEvent } from 'react';
import { viewportFrame } from './viewport';
import { APP_VERSION } from './version';
import { FirstUse, Feedback, InstallSteps, launchedFromHome } from './FirstUse';
import { ReviewCalendar } from './ReviewCalendar';
import { MemorySettings,useMemory } from './MemorySettings';
import {FocusDialog} from './FocusDialog';
import { ActionView } from './ActionView';
import {DetailPlan, type SavePlan} from './Plan';
import { blocked, currentStep, currentTask, type WorkTask, type WorkAction } from './work';
import { VoiceCapture } from './VoiceCapture';
import { RestoreTasks } from './RestoreTasks';
import { TextEditorDialog } from './TextEditorDialog';
import { DRAFT_LIMIT } from './sortThoughts';
import { Thoughts } from './Companion';
import { classifyTask, MAX_TITLE_LENGTH, validateInput } from '../../app/src/domain';
import type { Task, TaskInput } from '../../app/src/domain';
import { formatHeaderDate, formatTaskDate, quickTaskBucket } from '../../app/src/presentation';
import type { TaskList } from '../../app/src/presentation';
import * as storage from './storage';
import type {Options,Choice} from './nudges';
import { getConfig,letterSchedule,registerDevice,syncPush } from './push';
import './styles.css';
const apiLink=new URLSearchParams(location.search).get('api')==='1';
const ApiSettings=lazy(()=>import('./ApiSettings').catch(()=>({default:()=> <p>请联网刷新后再打开 API 设置。</p>})));

const labels: Record<TaskList, string> = { today: '今天', later: '稍后', completed: '已完成' };
function message(error: unknown) {
  if (error instanceof DOMException && error.name === 'QuotaExceededError')
    return '本机空间不足，操作未完成。请释放空间后重试，保留本站数据。';
  return error instanceof Error ? error.message : '操作未完成，请重试。';
}
function localDateValue(value: number | null): string {
  if (value === null) return '';
  const date = new Date(value);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}T${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export default function App() {
  const [tasks, setTasks] = useState<WorkTask[]>([]);
  const [switchId,setSwitchId]=useState<string>();
  const [doing,setDoing] = useState(false);
  const [returnId,setReturnId] = useState<string>();
  const current = currentTask(tasks);
  const active = current?.progress?.mode === 'active' ? current : undefined;
  const memory=useMemory(tasks,active);
  const featured = active ?? tasks.find(t=>t.id===returnId && t.progress?.mode==='paused') ?? current;
  const parent = tasks.find(t=>t.id===active?.progress?.returnTo && t.progress?.mode==='paused');
  const [sorting,setSorting]=useState(false);
  const [review, setReview] = useState(false);
  const listScroll = useRef(0);
  function showReview(show: boolean) {
    if (show) listScroll.current = window.scrollY;
    setReview(show);
    setNow(Date.now());
    requestAnimationFrame(() => {
      window.scrollTo(0, show ? 0 : listScroll.current);
      document.querySelector<HTMLElement>(show ? '.review-back' : '.review-link')?.focus({ preventScroll:true });
    });
  }
  const [list, setList] = useState<TaskList>('today');
  const [recording,setRecording]=useState(false);
  const [pin,setPin]=useState(false);
  const [title, setTitle] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [online, setOnline] = useState(navigator.onLine);
  const [offlineReady, setOfflineReady] = useState(false);
  const [now, setNow] = useState(Date.now());
  const [panel, setPanel] = useState<'task' | 'settings' | null>(null);
  const [selected, setSelected] = useState<WorkTask | null>(null);
  const [editing, setEditing] = useState(false);
  const [textField, setTextField] = useState<'title' | 'notes' | null>(null);
  const [closing, setClosing] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [draft, setDraft] = useState<TaskInput>({ title: '', notes: '', bucket: 'today', dueAt: null, reminderAt: null });
  const [due, setDue] = useState('');
  const [panelError, setPanelError] = useState('');
  const dialog = useRef<HTMLDialogElement>(null);
  const returnFocus = useRef<HTMLElement | null>(null);
  const quickInput = useRef<HTMLInputElement>(null);
  const operation = useRef(false);
  const [plans, setPlans] = useState<storage.PushPlan[]>([]);
  const [prefs,setPrefs]=useState<Options>({enabled:false});
  const [key,setKey]=useState('');
  const [deadlines,setDeadlines]=useState(false);
  const [letter,setLetter]=useState<storage.LetterState>();
  const [legacy,setLegacy]=useState<number|null>();
  const minute=letter?.minute??legacy??510;
  const time=[Math.floor(minute/60),minute%60].map(n=>String(n).padStart(2,'0')).join(':');
  const daily=letter?.enabled??(legacy!=null);
  const allOn=deadlines&&prefs.enabled&&daily;
  const anyOn=deadlines||prefs.enabled||daily||plans.some(p=>p.due!==null && p.due>now);
  const resume=plans.find(p=>p.taskId==='@resume');
  useEffect(()=>{
    if(panel!=='settings')return;
    let live=true;
    setKey('');
    if(online)void getConfig().then(k=>{if(live)setKey(k);}).catch(()=>{});
    void storage.letterState().then(async saved=>{
      if(!live)return;
      if(saved)setLetter(saved);
      else if(online){
        const old=await letterSchedule();
        if(live)setLegacy(old);
      }
    }).catch(()=>{if(live)setPanelError('无法核对原有来信，请联网重试。');});
    return ()=>{live=false;};
  },[panel,online]);
  function toggleNotifications(){
    void run(async()=>{
      if(!anyOn)await registerDevice(key);
      await storage.deadlineSetting(!anyOn,minute);
      await refreshPlans();
    },true);
  }
  function change(choice:Choice){
    void run(async()=>{
      setPrefs(await storage.reconcile(choice));
      await refreshPlans();
      if(choice==='later'){
        const plan=(await storage.pushPlans()).find(p=>p.taskId==='@resume');
        setNotice(plan?.due && plan.due>Date.now()?'已调整至 '+formatTaskDate(plan.due):'当前时段或次数限制下无法安排，今天不再催这一步。');
      }
    },true);
  }
  const [ref,setRef]=useState(()=>location.hash.startsWith('#resume=')?location.hash.slice(8):'');
  useEffect(()=>{
    if(location.hash.startsWith('#resume='))history.replaceState(null,'',location.pathname+location.search);
    const receive=(e:MessageEvent)=>{if(typeof e.data?.resume==='string')setRef(e.data.resume);};
    navigator.serviceWorker?.addEventListener('message',receive);
    return ()=>navigator.serviceWorker?.removeEventListener('message',receive);
  },[]);
  useEffect(()=>{
    if(!ref||loading||busy||panel||doing||sorting||recording)return;
    let ignore=false;
    void (async()=>{
      await storage.reconcile();
      const plan=(await storage.pushPlans()).find(p=>p.taskId==='@resume'&&p.id+'.'+p.revision===ref);
      const latest:WorkTask[]=await storage.listTasks();
      if(ignore)return;
      setRef('');setTasks(latest);setReview(false);
      const task=latest.find(t=>t.id===plan?.target&&t.completedAt===null);
      if(task)openPanel('task',task);
      else {setList('today');setNotice('进度已变化，请查看最新清单');}
    })().catch(()=>{if(!ignore){setRef('');setError('无法读取断点');}});
    return ()=>{ignore=true;};
  },[ref,loading,busy,panel,doing,sorting,recording]);
  const pending = plans.filter(plan => plan.pending).length+Number(!!letter?.pending);
  async function refreshPlans() {
    setPrefs(await storage.reconcile());
    setDeadlines(await storage.deadlineSetting());
    setPlans(await storage.pushPlans());
    setLetter(await storage.letterState());
    void syncPush().then(async()=>{setPlans(await storage.pushPlans());setLetter(await storage.letterState());}).catch(() => setError('提醒同步失败，请稍后重试'));
  }
  useEffect(() => {
    if (!loading) void refreshPlans().catch(() => setError('无法读取本机提醒'));
  }, [tasks, online, now, loading]);

  async function load() {
    setLoading(true); setError('');
    try { setTasks(await storage.listTasks()); } catch (e) { setError(message(e)); }
    finally { setLoading(false); }
  }
  useEffect(() => { void load(); if(apiLink)openPanel('settings'); }, []);
  useEffect(() => {
    const sync = () => { setOnline(navigator.onLine); setNow(Date.now()); };
    let disposed = false;
    const ready = () => setOfflineReady(true);
    const controller = () => {
      setOfflineReady(false);
      // The app worker completes its precache during install, before activation.
      void navigator.serviceWorker.ready.then(registration => {
        if (!disposed && registration.active && navigator.serviceWorker.controller) setOfflineReady(true);
      }).catch(() => { /* Keep the conservative unconfirmed state. */ });
    };
    if (document.documentElement.dataset.offlineReady === 'true') setOfflineReady(true);
    window.addEventListener('online', sync); window.addEventListener('offline', sync);
    window.addEventListener('focus', sync);
    window.addEventListener('launcher-offline-ready', ready);
    navigator.serviceWorker?.addEventListener('controllerchange', controller);
    const clock = window.setInterval(() => setNow(Date.now()), 60000);
    let frame = 0;
    const viewport = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        const visual = viewportFrame(window.innerHeight, window.visualViewport);
        const root = document.documentElement;
        root.style.setProperty('--viewport-height', `${visual.height}px`);
        root.style.setProperty('--viewport-top', `${visual.offsetTop}px`);
        const field = document.activeElement?.matches('input,textarea,select,[contenteditable="true"]');
        root.dataset.keyboard = field && window.innerHeight - visual.height > 120 ? 'true' : 'false';
      });
    };
    viewport(); window.visualViewport?.addEventListener('resize', viewport);
    window.visualViewport?.addEventListener('scroll', viewport);
    window.addEventListener('resize', viewport);
    document.addEventListener('focusin', viewport); document.addEventListener('focusout', viewport);
    return () => {
      disposed = true;
      window.removeEventListener('online', sync); window.removeEventListener('offline', sync);
      window.removeEventListener('focus', sync); window.removeEventListener('launcher-offline-ready', ready);
      navigator.serviceWorker?.removeEventListener('controllerchange', controller);
      window.clearInterval(clock); cancelAnimationFrame(frame);
      window.visualViewport?.removeEventListener('resize', viewport);
      window.visualViewport?.removeEventListener('scroll', viewport);
      window.removeEventListener('resize', viewport);
      document.removeEventListener('focusin', viewport); document.removeEventListener('focusout', viewport);
      document.documentElement.style.removeProperty('--viewport-height');
      document.documentElement.style.removeProperty('--viewport-top');
      delete document.documentElement.dataset.keyboard;
    };
  }, []);
  useEffect(() => {
    const node = dialog.current;
    if (panel && node && !node.open) node.showModal();
    if (!panel && node?.open) node.close();
  }, [panel]);
  useEffect(() => {
    if (!panel) return;
    // Keep the title/close control visible; entering edit must not summon the keyboard.
    dialog.current?.querySelector<HTMLElement>('#sheet-title')?.focus({ preventScroll: true });
  }, [editing, confirmDelete, panel]);
  useEffect(() => {
    if (!panel) return;
    const y = window.scrollY;
    const body = document.body;
    const previous = { position: body.style.position, top: body.style.top, width: body.style.width, overflow: body.style.overflow };
    Object.assign(body.style, { position: 'fixed', top: `${-y}px`, width: '100%', overflow: 'hidden' });
    return () => { Object.assign(body.style, previous); window.scrollTo(0, y); };
  }, [panel]);
  useEffect(() => {
    if (!closing) return;
    const timer = window.setTimeout(() => setPanel(null), window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 160);
    return () => clearTimeout(timer);
  }, [closing]);

  const replace = (task: Task) => setTasks(items => items.some(item => item.id === task.id) ? items.map(item => item.id === task.id ? task : item) : [task, ...items]);
  function openPanel(kind: 'task' | 'settings', task?: Task) {
    returnFocus.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    setPanelError(''); setConfirmDelete(false); setEditing(false); setTextField(null); setClosing(false); setNotice('');
    if (task) { setSelected(task); setDraft({ title: task.title, notes: task.notes, bucket: task.bucket, dueAt: task.dueAt, reminderAt: null }); setDue(localDateValue(task.dueAt)); }
    setPanel(kind);
  }
  function closePanel() {
    if (operation.current || closing || textField) return;
    setClosing(true);
  }
  async function run(action: () => Promise<void>, inPanel = false) {
    if (operation.current) return;
    operation.current = true; setBusy(true); setError(''); setPanelError(''); setNotice('');
    try { await action(); } catch (e) { (inPanel ? setPanelError : setError)(message(e)); }
    finally { operation.current = false; setBusy(false); }
  }
  const savePlan:SavePlan=async(snapshot,rows,shown)=>{
    let saved=false;
    await run(async()=>{
      const updated=await storage.savePlan(snapshot,rows,shown);
      replace(updated);
      if(panel)setSelected(updated);
      saved=true;
    },!!panel);
    return saved;
  };
  async function applyWork(id:string, action:WorkAction,pauseId?:string) {
    let success=false;
    await run(async()=>{
      const changes=await storage.work(id,action,pauseId);
      for (const task of changes) replace(task);
      setDoing(action.kind!=='pause');
      setReturnId(undefined);
      if (action.kind==='pause') setNotice('已保存进度，随时可以继续');
      success=true;
    });
    return success;
  }
  function begin(task:WorkTask) {
    if (active?.id===task.id) { setDoing(true); setError(''); setNotice(''); }
    else if(active)setSwitchId(task.id);
    else void applyWork(task.id,{kind:'start'});
  }
  const [success,setSuccess]=useState<{id:string;origin:boolean}>();
  useEffect(()=>{
    if(!success)return;
    const timer=setTimeout(()=>setSuccess(undefined),1900);
    return ()=>clearTimeout(timer);
  },[success]);
  function toggle(task:WorkTask) {
    void run(async()=>{
      const updated=await storage.toggleTask(task.id);
      replace(updated);
      const origin=tasks.find(t=>t.id===task.progress?.returnTo && t.progress?.mode==='paused');
      setReturnId(origin?.id);
      setDoing(false);

      if(updated.completedAt===null){
        setSuccess(undefined);
        setNotice('已撤销完成');
      }else{
        setPanel(null);
        setSuccess({id:task.id,origin:!!origin});
        try{navigator.vibrate?.(24);}catch{/* Optional device feedback. */}
      }
    });
  }
  function add(event: FormEvent) {
    event.preventDefault();
    if(recording)return;
    if(title.trim().length>MAX_TITLE_LENGTH){setPin(false);setSorting(true);return;}
    const input: TaskInput = { title: title.trim(), notes: '', bucket: quickTaskBucket(list), dueAt: null, reminderAt: null };
    const invalid = validateInput(input);
    if (invalid) { setError(invalid); return; }
    void run(async () => { const task = await storage.createTask(input,pin); replace(task); setList(classifyTask(task)); setTitle('');setPin(false); setNotice(pin?'已加入长期提醒':'已添加任务'); });
  }
  function save(event: FormEvent) {
    event.preventDefault(); if (!selected) return;
    const input: TaskInput = { ...draft, title: draft.title.trim(), dueAt: due ? new Date(due).getTime() : null, reminderAt: null };
    const invalid = validateInput(input);
    if (invalid) { setPanelError(invalid); return; }
    void run(async () => { const task = await storage.updateTask(selected.id, input); replace(task); setList(classifyTask(task)); setSelected(task); setEditing(false); setNotice('更改已保存'); }, true);
  }
  async function saveTextField(value: string) {
    if (!selected || !textField || operation.current) throw new Error('当前无法保存，请稍后重试。');
    const field = textField;
    const input: TaskInput = { title: selected.title, notes: selected.notes, bucket: selected.bucket, dueAt: selected.dueAt, reminderAt: null, [field]: value };
    const invalid = validateInput(input);
    if (invalid) throw new Error(invalid);
    operation.current = true; setBusy(true);
    try {
      const task = await storage.updateTask(selected.id, input);
      replace(task); setSelected(task); setDraft({ ...task, reminderAt: null }); setDue(localDateValue(task.dueAt));
      setNotice(field === 'title' ? '标题已保存' : '备注已保存');
    } finally { operation.current = false; setBusy(false); }
  }
  const pins=tasks.filter(t=>t.pinned&&t.completedAt===null);
  const cutoff=new Date(now);
  cutoff.setHours(0,0,0,0);
  cutoff.setDate(cutoff.getDate()-2);
  const groups = {
    today:tasks.filter(t=>!t.pinned && classifyTask(t,now)==='today'),
    later:tasks.filter(t=>!t.pinned && classifyTask(t,now)==='later'),
    completed:tasks.filter(t=>t.completedAt!==null&&t.completedAt>=cutoff.getTime()).sort((a,b)=>b.completedAt!-a.completedAt!)
  };
  const firstUse = !loading && !tasks.length && !error && !sorting && list === 'today';
  const returning = featured && (returnId === featured.id ||
    (featured.progress?.events.at(-1)?.kind === 'interrupt' &&
      !tasks.some(task => task.progress?.returnTo === featured.id)));
  const secure = window.isSecureContext;
  const swSupported = 'serviceWorker' in navigator;
  const cacheStatus = !secure ? '需要 HTTPS 才能启用离线能力' : !swSupported ? '此浏览器不支持离线安装' : offlineReady ? '离线资源已确认就绪' : '离线资源尚未确认就绪';

  const swipe=usePageSwipe(review,!!(loading||busy||sorting||recording||doing||panel||switchId),showReview);
  const readyToFinish=selected?.completedAt===null && !!selected.plan?.length && selected.plan.every(s=>s.done);
  return <main className="app-shell" {...swipe}>
    {success && <div key={success.id} className="completion-note" role="status"><span aria-hidden="true">✓</span>{success.origin?'已完成，可以回到原任务了':'任务已完成'}</div>}
    {switchId&&active&&<SwitchTask active={active.title} target={tasks.find(t=>t.id===switchId)?.title||''} cancel={()=>setSwitchId(undefined)}
      start={()=>{setSwitchId(undefined);void applyWork(switchId,{kind:'start'},active.id);}}/>}
    <FocusDialog>{doing && active && <>
      {error && <p className="error-box" role="alert">{error}</p>}
      {notice && <p role="status" className="panel-notice">{notice}</p>}
      <ActionView pace={memory.context===memory.state.context?memory.state.pace.minutes:memory.state.prefs.minutes} context={memory.context!} savePlan={savePlan} key={active.id} task={active} parent={parent} busy={busy} back={()=>setDoing(false)}
        commit={action=>applyWork(active.id,action)} finish={()=>toggle(active)}
        capture={async title=>{
          let saved=false;
          await run(async()=>{
            replace(await storage.createTask({ title, notes:'', bucket:'today', dueAt:null, reminderAt:null }));
            setNotice('已记到今天，继续眼前这件事'); saved=true;
          });
          return saved;
        }}/>
    </>}</FocusDialog>
    {review ? <ReviewCalendar tasks={tasks} now={now} back={() => showReview(false)} open={task => openPanel('task',task)} /> : <>
    <header className="page-header">
      <div className="greeting"><p className="eyebrow">{formatHeaderDate(now)}</p><h1>今天想从哪里开始？</h1></div>
      <button className="icon-button settings-button" aria-label="打开设置" onClick={() => openPanel('settings')}><span aria-hidden="true">☷</span></button>
    </header>
    {(!online || !offlineReady) && <p className="connection">{online ? cacheStatus : '当前离线 · ' + cacheStatus}</p>}
    {firstUse && <FirstUse focus={() => quickInput.current?.focus()} />}
    {featured && !sorting && <button className="resume-card" disabled={busy} onClick={()=>begin(featured)}>
      <span>{active ? blocked(active.progress)?'停在这里':'正在进行' : returning ? '回到原任务' : '上次暂停'}</span>
      <strong>{featured.title}</strong>
      {featured.progress?.cue && <small>上次停在 · {featured.progress.cue}</small>}
      {(featured.progress?.next||currentStep(featured.plan)) && <small>下一步 · {featured.progress?.next||currentStep(featured.plan)?.title}</small>}
      <b>{active ? '回到当前任务' : '继续'} →</b>
    </button>}
    {sorting ? <Thoughts existing={tasks.filter(task=>task.completedAt===null).map(task=>task.title)} canStart={!active} raw={title} update={setTitle} busy={busy} close={clear=>{if(clear)setTitle('');setSorting(false);}}
      save={(items,start)=>void run(async()=>{
        const added=await storage.createThoughts(items,start);
        setTasks(old=>[...added,...old]); setList(added[0].bucket);
        setTitle('');setPin(false); setSorting(false);
        if(start){setDoing(true);setReturnId(undefined);}
        else setNotice('已收好 '+added.length+' 件事');
      })}/> : <form className="quick-add" onSubmit={add} aria-label="快速添加任务">
      <Entry multiline ref={quickInput} aria-label="新任务标题" value={title} onChange={e=>{setTitle(e.target.value);if(!e.target.value.trim()||e.target.value.includes('\n'))setPin(false);if(e.target.value.includes('\n'))setSorting(true);}} maxLength={DRAFT_LIMIT} placeholder="写下或说说你的想法" enterKeyHint="done" disabled={loading || busy} />
      <VoiceCapture recording={setRecording} keyboard={()=>{quickInput.current?.click();setNotice('点系统键盘上的麦克风即可听写');}} disabled={loading || busy || !!panel} append={text=>{
        const value=title ? title+' '+text : text;
        setTitle(value); setError(''); setNotice('听写已填入，请核对');
        if(value.length>MAX_TITLE_LENGTH){setPin(false);setSorting(true);}
      }}/>
      <button className="add-button" type="submit" disabled={loading || busy || recording || !title.trim()} aria-label="添加任务">＋</button>
      {!!title.trim() && <div className="add-options">
        <label><input type="checkbox" disabled={busy||recording||pins.length>=3&&!pin} checked={pin} onChange={e=>setPin(e.target.checked)}/>长期提醒 {pins.length}/3</label>
        {pin?<small>手动勾选后结束</small>:<button type="button" className="sort-link" disabled={busy||loading||recording} onClick={()=>{setNotice('');setSorting(true);}}>想法有点多？理一理 ›</button>}</div>}
    </form>}
    {!sorting && pins.length>0 && <section className="pins" aria-label="长期提醒">
      <h2>长期提醒 <small>{pins.length} / 3</small></h2>
      {pins.map(t=><div key={t.id}>
        <button className="check-button" disabled={busy} aria-label={'完成：'+t.title} onClick={()=>toggle(t)}><span/></button>
        <button className="pin-title" onClick={()=>openPanel('task',t)}>{t.title}</button>
      </div>)}
    </section>}
    {!firstUse && !sorting && <nav className="segments" style={{ '--segment-index': ['today', 'later', 'completed'].indexOf(list) } as CSSProperties} aria-label="任务分组">{(Object.keys(labels) as TaskList[]).map(key => <button key={key} aria-current={list === key ? 'page' : undefined} className={list === key ? 'active' : ''} onClick={() => setList(key)}>{labels[key]}<span>{groups[key].length}</span></button>)}</nav>}
    <div className="announcements" aria-live="polite" role="status">{notice}</div>
    {pending > 0 && <p className="panel-notice" role="status">{pending} 条推送更改待同步，原提醒可能仍会触发。
      {online && <button className="text-button" disabled={busy} onClick={() => void run(refreshPlans)}>重试</button>}</p>}
    {error && <div className="error-box" role="alert">{error}{loading ? null : <button onClick={() => void load()} disabled={busy}>重新加载</button>}</div>}
    {!firstUse && !sorting && <section aria-label={`${labels[list]}任务`} aria-busy={loading}>
      <div className="list-heading"><h2>{labels[list]}{list==='completed'&&<small> · 近三天</small>}</h2>
        <button className="review-link" onClick={() => showReview(true)} disabled={loading || busy}>
          <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" aria-hidden="true">
            <rect x="3" y="5" width="18" height="16" rx="4"/><path d="M8 3v4m8-4v4M3 10h18m-13 5 3 3 5-5"/>
          </svg>回顾
        </button>
      </div>
      {loading ? <div className="empty-state" role="status"><span className="empty-mark">◌</span><h3>正在读取任务</h3><p>给今天一点准备时间。</p></div> : !groups[list].length ? <div className="empty-state"><span className="empty-mark" aria-hidden="true">{list === 'completed' ? '✓' : '↗'}</span><h3>{list === 'completed' ? '近三天没有完成记录' : list === 'later' ? '把未来的事，先放在这里' : '今天，轻一点开始'}</h3><p>{list === 'completed' ? '更早的记录可以在回顾中查看。' : '在上方记下一件想做的事。'}</p></div> : <ul className="task-list">{groups[list].map(task => <li className={`task-card ${task.completedAt !== null ? 'is-complete' : ''}`} key={task.id}>
        <button className="check-button" aria-label={`${task.completedAt === null ? '完成' : '撤销完成'}：${task.title}`} disabled={busy} onClick={() => toggle(task)}><span aria-hidden="true">{task.completedAt !== null ? '✓' : ''}</span></button>
        <button className="task-main" onClick={() => openPanel('task', task)} aria-label={`查看任务：${task.title}`}><span className="task-title">{task.title}</span>{task.pinned&&<span className="task-date">长期提醒</span>}{!!task.plan?.length && <span className="task-date">已完成 {task.plan.filter(s=>s.done).length} / {task.plan.length} 步</span>}{task.dueAt !== null && <span className={`task-date ${task.completedAt === null && task.dueAt < now ? 'overdue' : ''}`}>{task.dueAt < now && task.completedAt === null ? '已到期 · ' : '截止 · '}{formatTaskDate(task.dueAt)}</span>}{task.notes && <span className="notes-hint">有备注</span>}</button>
        {task.completedAt===null ?
          <button className="task-start" disabled={busy} onClick={()=>begin(task)}>
            {active?.id===task.id?'进行中':task.progress?'继续':'开始'}
          </button> : <span className="task-arrow" aria-hidden="true">›</span>}
      </li>)}</ul>}
    </section>}
    {!firstUse && !sorting && <footer className="page-footer">任务保存在本机 · 可在设置中备份</footer>}
    </>}

    <dialog ref={dialog} className="sheet" data-closing={closing} aria-labelledby="sheet-title" onCancel={e => { e.preventDefault(); closePanel(); }} onClose={e => { if(e.target!==e.currentTarget||e.currentTarget.open||panel)return; setTextField(null); setClosing(false); const target = returnFocus.current?.isConnected ? returnFocus.current : document.querySelector<HTMLElement>('.settings-button'); target?.focus({ preventScroll: true }); }} onClick={e => { if (e.target === e.currentTarget && !editing && !e.currentTarget.querySelector('.plan-editor')) { const r = e.currentTarget.getBoundingClientRect(); if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) closePanel(); } }}>
      <div className="sheet-handle" aria-hidden="true" />
      <div className="sheet-header"><h2 id="sheet-title" tabIndex={-1}>{panel === 'settings' ? '让空间更顺手' : confirmDelete ? '删除这件任务？' : editing ? '分组与截止时间' : '任务详情'}</h2><button className="icon-button" autoFocus aria-label="关闭面板" disabled={busy} onClick={closePanel}>×</button></div>
      <div className="sheet-body" key={`${panel}-${editing}-${confirmDelete}`}>
      {panelError && <p className="error-box" role="alert">{panelError}</p>}
      {notice && <p className="panel-notice" role="status">{notice}</p>}
      {panel === 'settings' ? <div className="settings-content">
        <details className="api-settings" open={apiLink}><summary>DeepSeek API · 配置与测试</summary>
          <Suspense fallback={<p>正在打开 API 设置…</p>}><ApiSettings/></Suspense>
        </details>
        <section className="push-reminder">
          <button type="button" role="switch" aria-checked={anyOn} aria-label="全部通知"
            disabled={busy||(!anyOn&&(!online||!key||(!letter&&legacy===undefined)))} onClick={toggleNotifications}>
            全部通知<span aria-hidden="true"/>
          </button>
          <p>今日来信（北京时间 {time}） · 截止提醒（未来 90 天） · 继续提醒（卡住 15 分钟或暂停 30 分钟后）</p>
          <p role="status">{allOn?'已开启':anyOn?'部分开启 · 关闭后再开启可统一启用':'已关闭'}
            {pending?' · 待同步，旧通知仍可能送达':allOn?' · 已安排':''}
            {!anyOn&&(!key||!online)?' · 请联网并从主屏幕打开':''}
            {anyOn && (typeof Notification==='undefined'||Notification.permission!=='granted') && ' · 系统未授权'}
            {prefs.enabled&&prefs.muted&&' · 今天已暂停继续提醒'}
          </p>
        </section>
        <MemorySettings memory={memory}/>
        <Feedback version={APP_VERSION} status={(online ? '在线' : '离线') + ' · ' + cacheStatus}/>
        {!launchedFromHome() && <details><summary>添加到主屏幕</summary><InstallSteps /></details>}
        <section><h3>连接与更新</h3><p>{online ? '当前在线' : '当前离线'} · {cacheStatus}。保存后关闭所有旧窗口，联网重开即可更新。</p></section>
        <section><h3>本机备份与恢复</h3><p>清除网站数据或换机前，请先取消推送并导出任务。</p>
        <details><summary>数据与隐私</summary><p>任务与手动草稿保存在本机。选择「帮我分步」并同意发送后，才将预览中的内容交给规划服务。系统听写可能联网。开启通知会提交订阅、随机标识和时间。清除网站数据会丢失本机任务，已提交的推送仍可能送达。</p></details>
        <button className="secondary-button full-width" disabled={busy || loading} onClick={() => void run(async () => {
          const json = await storage.exportTasks();
          const url = URL.createObjectURL(new Blob([json], { type: 'application/json;charset=utf-8' }));
          const a = document.createElement('a'); a.href = url; a.download = `launcher-tasks-${new Date().getFullYear()}-${String(new Date().getMonth() + 1).padStart(2, '0')}-${String(new Date().getDate()).padStart(2, '0')}.json`;
          document.body.appendChild(a); a.click(); a.remove(); window.setTimeout(() => URL.revokeObjectURL(url), 60000); setNotice('已发起 JSON 导出，请检查浏览器下载');
        }, true)}>导出任务 JSON</button>
        <RestoreTasks disabled={busy || loading} run={run} refresh={load}/></section>
        <LegacyCache/>
      </div> : selected && (confirmDelete ? <div className="delete-confirm"><p>“{selected.title}”将从此浏览器中永久删除，无法撤销。</p><div className="sheet-actions"><button className="secondary-button" disabled={busy} onClick={() => setConfirmDelete(false)}>保留任务</button><button className="danger-button" disabled={busy} onClick={() => void run(async () => { await storage.deleteTask(selected.id); setTasks(items => items.filter(t => t.id !== selected.id)); setPanel(null); setNotice('任务已删除'); }, true)}>{busy ? '正在删除…' : '确认删除'}</button></div></div> : editing ? <form id="task-edit-form" onSubmit={save} className="edit-form">
        <fieldset disabled={busy}><legend>计划分组</legend><div className="bucket-options">{(['today', 'later'] as const).map(bucket => <label key={bucket}><input type="radio" name="bucket" checked={draft.bucket === bucket} onChange={() => setDraft({ ...draft, bucket })} />{labels[bucket]}</label>)}</div></fieldset>
        <label>截止时间（本地时区）<input aria-label="截止时间" type="datetime-local" onClick={e=>{try{if(e.currentTarget.showPicker && !matchMedia('(pointer: coarse)').matches){e.currentTarget.showPicker();e.preventDefault();}}catch{/* Native tap fallback */}}} value={due} onChange={e => setDue(e.target.value)} disabled={busy} /></label><button type="button" className="text-button" disabled={busy || !due} onClick={() => setDue('')}>清除截止时间</button>
        <p className="field-help">稍后任务到期当日归入今天。截止提醒在设置中统一管理。</p>
      </form> : <div className="task-detail"><button type="button" className="detail-text-trigger detail-title-trigger" aria-label={`编辑任务标题：${selected.title}`} disabled={busy || closing} onClick={event => { event.currentTarget.focus({ preventScroll: true }); setTextField('title'); }}><span className="detail-field-label">任务标题 · 点按编辑</span><span className="detail-title-value">{selected.title}</span></button>{selected.pinned?<p className="pin-caption">长期提醒 · {selected.completedAt===null?'手动勾选后结束':'已完成'}</p>:<><button type="button" className="detail-text-trigger detail-notes-trigger" aria-label="编辑任务备注" disabled={busy || closing} onClick={event => { event.currentTarget.focus({ preventScroll: true }); setTextField('notes'); }}><span className="detail-field-label">备注 · 点按编辑</span><span className="detail-notes">{selected.notes || '补充一点细节（选填）'}</span></button><dl><div><dt>状态</dt><dd>{labels[classifyTask(selected, now)]}</dd></div><div><dt>截止时间</dt><dd>{formatTaskDate(selected.dueAt)}</dd></div></dl>
        {readyToFinish && <button className="primary-button full-width" disabled={busy||closing} onClick={()=>toggle(selected)}>完成任务</button>}
        {!readyToFinish && selected.id===resume?.target && <section className="nudge-detail">
          <span className="detail-field-label">{selected.progress?'上次停在这里':'今天先做'}</span>
          {selected.progress?.cue && <p>{selected.progress.cue}</p>}
          <strong>{selected.progress?.next||currentStep(selected.plan)?.title||'从这件事开始'}</strong>
          <button className="primary-button full-width" disabled={busy} onClick={()=>{setPanel(null);begin(selected);}}>{selected.progress?'回到这一步':'开始这件事'}</button>
          {(prefs.count||0)<2 && <button className="text-button" disabled={busy} onClick={()=>{change('later');}}>30 分钟后提醒</button>
          }<button className="text-button" disabled={busy} onClick={()=>change('mute')}>今天不再提醒</button></section>}
        {!readyToFinish&&selected.completedAt===null&&selected.id!==resume?.target&&<button className="secondary-button full-width" disabled={busy||closing} onClick={()=>{setPanel(null);begin(selected);}}>{selected.progress?'继续任务':'开始任务'}</button>}
        <DetailPlan key={selected.id} task={selected} save={savePlan} busy={busy||closing}/>
        <button className="primary-button full-width" disabled={busy} onClick={() => setEditing(true)}>调整分组与时间</button></>}<button className="text-button danger-text full-width" disabled={busy} onClick={() => setConfirmDelete(true)}>删除任务</button></div>)}
      </div>
      {panel === 'task' && selected && editing && !confirmDelete && <div className="sheet-actions sheet-footer"><button type="button" className="secondary-button" disabled={busy || closing} onClick={() => { setEditing(false); setPanelError(''); setDraft({ ...selected, reminderAt: null }); setDue(localDateValue(selected.dueAt)); }}>取消编辑</button><button form="task-edit-form" className="primary-button" disabled={busy || closing} type="submit">{busy ? '正在保存…' : '保存更改'}</button></div>}
    </dialog>
    {panel === 'task' && selected && textField && <TextEditorDialog key={`${selected.id}-${textField}`} field={textField} initialValue={selected[textField]} onCancel={() => setTextField(null)} onSave={saveTextField} onSaved={() => setTextField(null)} />}
  </main>;
}

function LegacyCache(){
  const name="launcher-local-qwen-06b-v1";
  const [available,setAvailable]=useState(false);
  const [failed,setFailed]=useState(false);
  useEffect(()=>{if("caches" in window) void caches.has(name).then(setAvailable).catch(()=>{});},[]);
  return available?<section><button className="text-button legacy-clean" onClick={()=>void caches.delete(name).then(()=>setAvailable(false)).catch(()=>setFailed(true))}>释放旧模型空间</button><p>{failed?"清理失败，请重试":"仅清理旧模型缓存，保留任务和备份。"}</p></section>:null;
}

function SwitchTask({active,target,start,cancel}:{active:string;target:string;start:()=>void;cancel:()=>void}){
  const dialog=useRef<HTMLDialogElement>(null);
  useEffect(()=>{const node=dialog.current!;node.showModal();return ()=>node.close();},[]);
  return <dialog ref={dialog} className="switch-task" onCancel={cancel} aria-label="切换任务">
    <h3>切换到「{target}」？</h3><p>会暂停「{active}」并保留进度。</p>
    <button className="primary-button full-width" onClick={start}>暂停并切换</button>
    <button className="text-button full-width" onClick={cancel}>先不切换</button>
  </dialog>;
}

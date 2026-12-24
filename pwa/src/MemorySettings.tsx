import {useEffect,useRef,useState} from 'react';
import {defaults,recall,taskContext,month,outcomes,category,type Preferences,type Recall} from './memory';
import {memoryPreferences} from './storage';
import type { WorkTask } from './work';

type State=Recall & {source:string; prefs:Preferences};
export function useMemory(tasks:WorkTask[],active?:WorkTask){
  const [state,setState]=useState<State>({prefs:defaults,source:'读取中',pace:{count:0,median:0,learned:0,minutes:0}});
  const [tick,refresh]=useState(0);
  const [error,setError]=useState(false);
  const [saving,setSaving]=useState(false);
  const worker=useRef<Worker|null>(null);
  const sequence=useRef(0);
  const channel=useRef<BroadcastChannel|null>(null);
  useEffect(()=>{
    const update=()=>refresh(n=>n+1);
    if(typeof BroadcastChannel!=='undefined'){
      channel.current=new BroadcastChannel('launcher-memory');
      channel.current.onmessage=update;
    }
    window.addEventListener('focus',update);
    const timer=setInterval(update,3600000);
    return ()=>{clearInterval(timer);window.removeEventListener('focus',update);channel.current?.close();worker.current?.terminate();worker.current=null;};
  },[]);
  useEffect(()=>{
    let live=true;
    let timeout:number|undefined;
    const key=++sequence.current;
    async function run(){
      const prefs=await memoryPreferences()??defaults;
      if(!live)return;
      const fallback=()=>{if(live)setState({...recall(tasks,prefs,Date.now(),active?.id),prefs,source:prefs.enabled?'本机计算':'已关闭'});};
      if(!prefs.enabled || (!worker.current && !tasks.some(t=>t.progress||t.plan?.length)) || !navigator.locks || !navigator.storage?.getDirectory){
        fallback();return;
      }
      try{
        const thread=worker.current??=new Worker(new URL('./memory-worker.ts',import.meta.url),{type:'module'});
        const fail=()=>{if(!live||key!==sequence.current)return;clearTimeout(timeout);thread.terminate();worker.current=null;fallback();};
        thread.onerror=fail;
        thread.onmessage=({data})=>{
          if(!live || key!==sequence.current || data.key!==key)return;
          clearTimeout(timeout);
          if(!data.result){fail();return;}
          setState({...data.result,prefs,source:'SQLite'});
        };
        timeout=window.setTimeout(fail,8000);
        thread.postMessage({key,id:active?.id});
      }catch{fallback();}
    }
    void run().catch(()=>{if(live)setError(true);});
    return ()=>{live=false;clearTimeout(timeout);};
  },[tasks,tick,active]);
  async function change(prefs:Preferences,clear=false){
    try{
      setSaving(true);
      ++sequence.current;
      await memoryPreferences(prefs);
      setError(false);
      setState({...recall(tasks,prefs,Date.now(),active?.id),source:prefs.enabled?'本机计算':'已关闭',prefs});

      if(clear && navigator.locks && navigator.storage?.getDirectory){
        await navigator.locks.request('launcher-memory',async()=>{
          const root=await navigator.storage.getDirectory();
          try{await root.removeEntry('.launcher-memory',{recursive:true});}
          catch(e){if(!(e instanceof DOMException && e.name==='NotFoundError'))throw e;}
        });
        worker.current?.terminate();worker.current=null;
      }
    } catch {setError(true);}
    finally {setSaving(false);channel.current?.postMessage('refresh');refresh(n=>n+1);}
  }
  const context=active && (state.context?.taskId===active.id && state.context.revision===(active.revision??0) &&
    state.context.goal===active.title ? state.context : taskContext(active));
  return {state,change,error,context,saving,tasks,group:active?category(active.title):''};
}

export function MemorySettings({memory}:{memory:ReturnType<typeof useMemory>}){
  const {state:{prefs,pace,source},change,error}=memory;
  const [confirm,setConfirm]=useState(false);
  const results=prefs.enabled?memory.tasks.flatMap(t=>outcomes(t,Math.max(prefs.since,Date.now()-month))):[];
  const starts=results.flatMap(r=>r.startDelay===undefined?[]:[r.startDelay]);
  return <section className="memory-settings">
    <h3>本机记忆</h3>
    <p>近 30 天{memory.group?'「'+memory.group+'」':''}有效完成 {pace.count} 段。{pace.learned?'通常约 '+pace.median+' 分钟，建议每步 '+pace.learned+' 分钟。':'记录较少或时长差异大，暂不推测节奏。'}</p>
    {!!results.length&&<p>近 30 天采纳规划 {results.length} 次。{starts.length?'明确开始 '+starts.length+' 次，展示到开始平均 '+Math.round(starts.reduce((a,b)=>a+b,0)/starts.length/1000)+' 秒。':''}
      {results.some(r=>r.completed)?'完成首步 '+results.filter(r=>r.completed).length+' 次。':''}未记录的行动不计。</p>}
    <label><input type="checkbox" disabled={memory.saving} checked={prefs.enabled} onChange={e=>void change({...prefs,enabled:e.target.checked,since:Date.now()},!e.target.checked)}/>学习我的节奏</label>
    <label>每步建议<select disabled={memory.saving} value={prefs.minutes} onChange={e=>void change({...prefs,minutes:Number(e.target.value)})}>
      <option value={0}>自动</option>{[5,10,15,25,40,60].map(m=><option key={m} value={m}>{m} 分钟</option>)}
    </select></label>
    <p>仅在这台设备上使用 · {source}。关闭学习会清除习惯记录，手动偏好和任务断点保留。</p>
    {error && <p role="alert">记忆设置或缓存清理未完成，请稍后重试。</p>}
    {confirm?<><p>清空习惯与手动偏好，从现在重新统计。任务和步骤不变。</p>
      <button className="text-button" onClick={()=>setConfirm(false)}>取消</button>
      <button className="text-button" onClick={()=>{setConfirm(false);void change({...prefs,minutes:0,since:Date.now()},true);}}>确认清空</button></>:
      <button className="text-button" disabled={memory.saving} onClick={()=>setConfirm(true)}>清空记忆</button>}
  </section>;
}

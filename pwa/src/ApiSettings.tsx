import {Entry} from './Entry';
import {useEffect,useRef,useState} from 'react';
import {newId,pushDevice} from './storage';
import {credential,mode,selectKey,submit,validateKey,type Mode} from './personal';

export default function ApiSettings(){
  const [choice,choose]=useState<Mode>(mode);
  const [expiry,setExpiry]=useState<number>();
  const [checking,check]=useState(true);
  const on=choice!=='mock';
  const [busy,setBusy]=useState(false);
  const [result,setResult]=useState('');
  const field=useRef<HTMLInputElement>(null);
  const running=useRef<AbortController|null>(null);
  useEffect(()=>{
    let live=true;
    void credential('status').then(state=>{
      if(live&&state.saved){choose('saved');setExpiry(state.expiry);}
    }).catch(()=>{if(live)setResult('暂时无法核对已保存的凭据，请联网重新打开设置。');}).finally(()=>{if(live)check(false);});
    function reset(){running.current?.abort();selectKey('');choose('mock');setResult('');if(field.current)field.current.value='';}
    window.addEventListener('pagehide',reset);
    return ()=>{live=false;running.current?.abort();window.removeEventListener('pagehide',reset);};
  },[]);
  async function toggle(save=false){
    if(checking||busy)return;
    setBusy(true);
    try{
      const key=field.current?.value.trim()||'';
      if(!on)validateKey(key);
      if(choice==='saved'){
        await credential('delete');
        if((await credential('status')).saved)throw Error('未能删除，请重试。');
      }
      if(save){
        await credential('save',key);
        const state=await credential('status');
        if(!state.saved)throw Error('保存未生效，请检查浏览器 Cookie 设置。');
        setExpiry(state.expiry);
      }
      selectKey(on||save?'':key);
      if(field.current)field.current.value='';
      choose(save?'saved':mode());setResult('');
    }catch(e){setResult(e instanceof TypeError?'连接失败，请联网后重新检查状态。':(e as Error).message);}
    finally{setBusy(false);}
  }
  async function test(){
    if(running.current||!on)return;
    const controller=new AbortController();
    running.current=controller;
    const timer=setTimeout(()=>controller.abort(),30000);
    setBusy(true);setResult('正在测试论文分步…');
    const start=performance.now();
    try{
      const device=await pushDevice(true,'agent');
      if(!device)throw Error('本机凭据不可用');
      const input={provider:'deepseek',intent:'suggest_next',goal:'写论文',revision:0,runId:newId(),taskRef:newId(),
        current:{id:'step',done:2,title:'论证第一个观点',cue:'已选好两篇文献'},availableMinutes:8};
      const data=await submit(input,device.secret,controller.signal,choice);
      if(data.runId!==input.runId||data.taskRef!==input.taskRef||data.revision!==0||data.scope!=='step'||
        data.operation!==input.intent||data.status!=='draft'||data.steps?.length!==1||
        !['propose_steps','get_progress,propose_steps'].includes(data.trace?.join(','))||!Number.isInteger(data.steps[0].minutes)||
        data.steps[0].minutes<1||data.steps[0].minutes>8)throw Error('未得到预期的 8 分钟内单步草稿。');
      setResult('测试通过 · '+((performance.now()-start)/1000).toFixed(1)+' 秒 · 已读取进度并生成草稿。建议用 '+data.steps[0].minutes+' 分钟，'+data.steps[0].title);
    }catch(e){setResult(controller.signal.aborted?'测试已停止，已发出的调用仍可能计费。':e instanceof TypeError?'连接失败，请检查网络。':(e as Error).message);}
    finally{clearTimeout(timer);running.current=null;setBusy(false);}
  }
  return <div className="api-controls">
    {checking?<p>正在检查本机凭据…</p>:<>
      <p>{choice==='saved'?'此浏览器已记住 deepseek-flash 凭据，有效至 '+new Date(expiry!).toLocaleDateString()+'。':on?'当前标签页已启用 deepseek-flash，刷新后清除。':'默认模拟规划。输入 DeepSeek 密钥后可测试或在「帮我分步」使用。'}</p>
      {!on&&<>
        <label>DeepSeek API Key<Entry aria-label="DeepSeek API Key" type="password" ref={field} autoComplete="new-password" name="launcher-test-token" autoCapitalize="none" spellCheck={false} placeholder="sk-…" maxLength={256}/></label>
        <p>临时启用仅本页有效。选择记住会立即经本站 Worker 加密，密文保存在浏览器 30 天，应用不提供查看入口。请拒绝浏览器保存密码。</p>
        <button type="button" className="secondary-button full-width" disabled={busy} onClick={()=>void toggle()}>本页启用 · 暂不调用</button>
        <button type="button" className="secondary-button full-width" disabled={busy} onClick={()=>void toggle(true)}>加密记住 30 天 · 暂不调用</button>
      </>}
      {on&&<button type="button" className="secondary-button full-width" disabled={busy} onClick={()=>void toggle()}>{choice==='saved'?'删除本机凭据并恢复模拟':'清除密钥并恢复模拟'}</button>}
      <p>调用时经本站 Worker 转交 DeepSeek。共用此浏览器的人也能消耗余额，仅在私人设备记住。删除本机凭据不会撤销供应商密钥。</p>
    </>}
    {on&&!checking&&<>
      <p>虚构测试 · 写论文第 3 步，已选好两篇文献，只给一个 8 分钟内能做的动作。调用模型一次，可能计费，不读取或修改你的任务。</p>
      {busy?<button className="text-button" onClick={()=>running.current?.abort()}>停止测试</button>:
        <button className="primary-button full-width" onClick={()=>void test()}>同意计费并测试一次</button>}
    </>}
    {result&&<p role="status">{result}</p>}
  </div>;
}

import {useState,useRef,useEffect} from 'react';
import {currentMode,submit,type Mode} from './personal';
import {newId,pushDevice} from './storage';
import type {Thought} from './sortThoughts';

export default function SortAgent({raw,accept}:{raw:string;accept:(items:Thought[],review:string[])=>void}){
  const [mode,setMode]=useState<Mode>();
  const [error,fail]=useState('');
  const [busy,setBusy]=useState(false);
  const pending=useRef<AbortController|null>(null);
  useEffect(()=>{
    let live=true;
    void currentMode().then(value=>{if(live)setMode(value);}).catch(()=>{if(live)fail('无法确认密钥状态，可以先自己分行。');});
    return ()=>{live=false;pending.current?.abort();pending.current=null;};
  },[]);
  async function send(){
    if(!mode||mode==='mock'||pending.current)return;
    if(/sk-[a-zA-Z0-9_-]{16,}/.test(raw)){fail('请从原文中移除密钥。');return;}
    const controller=new AbortController();
    pending.current=controller;setBusy(true);fail('');
    const timeout=setTimeout(()=>controller.abort(),30000);
    try{
      const device=await pushDevice(true,'agent');
      if(!device)throw Error('缺少本机凭据');
      const body={intent:'organize',raw,provider:'deepseek',runId:newId(),taskRef:newId()};
      const response=await submit(body,device.secret,controller.signal,mode);
      if(pending.current!==controller)return;
      controller.signal.throwIfAborted();
      const rows:Thought[]=response.items;
      if(response.runId!==body.runId||response.taskRef!==body.taskRef||response.operation!=='organize'||
        !Array.isArray(rows)||rows.length>12||rows.some(r=>typeof r.text!=='string'||!r.text.trim()||r.text.length>200||
        !r.source||!raw.includes(r.source)||!['first','later','skip'].includes(r.choice)))throw Error('草稿与原文不符，请自己分行。');
      const review=Array.isArray(response.review)?response.review.filter((s:unknown)=>typeof s==='string'&&raw.includes(s)):[];
      if(!rows.length&&!review.length){fail('暂时没找到需要你做的事。可以先歇一会，或补充一句再试。');return;}
      accept(rows,review);
    }catch(e){
      if(pending.current===controller)fail(controller.signal.aborted?'已停止，原文还在。':e instanceof TypeError?'网络未连接，可以自己分行。':(e as Error).message);
    }finally{clearTimeout(timeout);if(pending.current===controller){pending.current=null;setBusy(false);}}
  }
  return <section className="sort-preview">
    {mode==='mock'?<p>先在右上角设置中启用 DeepSeek API，就能帮你分行。也可以直接自己分行。</p>:mode?<>
      <p>仅将上方原文经本站发给 DeepSeek，调用一次，最多整理 12 件。核对后再保存。</p>
      <button className="primary-button full-width" disabled={!raw.trim()||raw.length>1000} onClick={()=>busy?pending.current?.abort():void send()}>{busy?'停止整理':'同意计费并帮我分行'}</button>
    </>:!error&&<p>正在确认服务…</p>}
    {error&&<p role="alert">{error}</p>}
  </section>;
}

import { useRef, useState } from 'react';
import { previewBackup, restoreBackup } from './storage';

export function RestoreTasks({ disabled, run, refresh }: {
  disabled:boolean; run:(fn:()=>Promise<void>,panel:boolean)=>Promise<void>; refresh:()=>Promise<void>;
}) {
  const picker=useRef<HTMLInputElement>(null);
  const [backup,setBackup]=useState<{text:string;total:number;fresh:number} | null>(null);
  const [message,setMessage]=useState('');
  return <>
    <input hidden ref={picker} type="file" accept=".json,application/json" onChange={e=>{
      const file=e.target.files?.[0];
      e.target.value='';
      if (!file) return;
      setBackup(null); setMessage('');
      void run(async()=>{
        const text=await file.text();
        setBackup({text,...await previewBackup(text)});
      },true);
    }}/>
    <button className="secondary-button full-width restore-open" disabled={disabled} onClick={()=>picker.current?.click()}>从 JSON 恢复任务</button>
    {backup && <div className="restore-preview">
      <p>共 {backup.total} 件，可新增 {backup.fresh} 件。相同编号保留本机内容，正在做的任务按暂停恢复。不会恢复推送订阅。</p>
      <button className="primary-button" disabled={disabled || !backup.fresh} onClick={()=>void run(async()=>{
        const count=await restoreBackup(backup.text);
        setBackup(null); setMessage(`已恢复 ${count} 件任务`); await refresh();
      },true)}>确认合并</button>
      <button className="text-button" disabled={disabled} onClick={()=>setBackup(null)}>取消</button>
    </div>}
    {message && <p role="status">{message}</p>}
  </>;
}

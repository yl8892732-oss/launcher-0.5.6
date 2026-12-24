import {reassurance} from './guidance';
import {Entry} from './Entry';
import { lazy,Suspense, useState } from 'react';
import { DRAFT_LIMIT, reviewHints, sortThoughts, type Thought } from './sortThoughts';
import { MAX_TITLE_LENGTH } from '../../app/src/domain';
import { Revision } from './Revision';
import './companion.css';

type Item={title:string;bucket:'today'|'later'};
const SortAgent=lazy(()=>import('./SortAgent').catch(()=>({default:()=> <p>在线整理暂不可用，仍可自己分行。</p>})));
export function Thoughts({existing,raw,update,busy,close,save,canStart}:{
  existing:string[];raw:string;update:(text:string)=>void;busy:boolean;close:(clear:boolean)=>void;save:(items:Item[],start:boolean)=>void;canStart:boolean;
}) {
  const [rows,setRows]=useState<Thought[]|null>(null);
  const [choosing,setChoosing]=useState(false);
  const overLimit=raw.length>DRAFT_LIMIT;
  const [review,setReview]=useState<string[]>([]);
  const [ask,setAsk]=useState(false);
  const [revising,setRevising]=useState(false);
  const [error,setError]=useState('');
  const [history,setHistory]=useState<{rows:Thought[];choosing:boolean}[]>([]);
  function undo(){
    const latest=history.at(-1);
    if(!latest)return;
    setRows(latest.rows);setChoosing(latest.choosing);
    setHistory(entries=>entries.slice(0,-1));
  }
  function editOriginal(){
    setReview([]);setAsk(false);setHistory([]);setRows(null);setChoosing(false);setError('');
  }
  function manual(){
    const list=sortThoughts(raw);
    if(!list.length||list.some(r=>r.text.length>MAX_TITLE_LENGTH)) {
      setError('每行放一件事，最多 200 字。');return;
    }
    setRows(list);setError('');
    setChoosing(list.length>1 && !reviewHints(list,existing).some(Boolean));
  }
  if(rows===null)return <section className="thoughts" aria-label="理一理">
    <h2>先把脑子里的事放在这里。</h2>
    <Entry aria-label="想法原文" value={raw} rows={5} maxLength={overLimit?undefined:DRAFT_LIMIT}
      onChange={e=>{setAsk(false);update(e.target.value);setError('');}}/>
    {reassurance(raw)&&<p className="support-note">{reassurance(raw)}</p>}
    <p>自己整理时，换行或用分号分开。{raw.length} / {DRAFT_LIMIT}</p>
    {ask&&!overLimit&&<Suspense fallback={<p>正在打开分行助手…</p>}><SortAgent raw={raw} accept={(items,missing)=>{
      setReview(missing);
      const first=items.some(r=>r.choice==='first');
      setRows(items.map(r=>r.choice==='skip'?{...r,choice:'later'}:r));
      setChoosing(!missing.length&&items.length>1&&!first&&items.some(r=>r.choice==='skip'));setError('');
    }}/></Suspense>}
    {overLimit && <p role="alert">听写已完整保留。可在本机分行整理，或缩短后再编辑。</p>}
    {error && <p role="alert">{error}</p>}
    <footer>
      <button className="text-button" onClick={()=>close(false)}>返回</button>
      {!ask&&<button className="primary-button" disabled={!raw.trim()||overLimit} onClick={()=>setAsk(true)}>帮我分行</button>}
      <button className="secondary-button manual" disabled={!raw.trim()} onClick={manual}>自己分行</button>
    </footer>
  </section>;
  const hints=reviewHints(rows,existing,raw);
  if(revising)return <Revision rows={rows} back={()=>setRevising(false)} submit={next=>{
    setHistory(entries=>[...entries.slice(-2),{rows,choosing}]);
    setRows(next);setChoosing(false);setRevising(false);
  }}/>;
  const controls=<section className="draft-tools">
    {rows.length>0 && rows.length<=12 && <button className="text-button revise" disabled={busy||rows.some(r=>!r.text.trim())}
      onClick={()=>setRevising(true)}>补充一句</button>}
    {history.length>0 && <button className="text-button undo-revision" disabled={busy} onClick={undo}>撤回这次调整</button>}
  </section>;
  if(choosing){
    function pick(index:number){
      setRows(previous=>previous?.map((r,i)=>({...r,choice:i===index?'first':'later'}))??null);
      setChoosing(false);
    }
    return <section className="thoughts priority" aria-label="选择优先级">
      <h2>如果今天只做一件，你想选哪件？</h2>
      <p>选中的放今天，其余放稍后。</p>
      {rows.map((row,i)=><button className="priority-option" key={i} onClick={()=>pick(i)}>{row.text}</button>)}
      {controls}
      <footer>
        <button className="text-button" onClick={editOriginal}>改原文</button>
        <button className="text-button adjust" onClick={()=>setChoosing(false)}>自己调整</button>
        <button className="secondary-button defer" onClick={()=>pick(-1)}>都放稍后</button>
      </footer>
    </section>;
  }
  const items:Item[]=rows.filter(r=>r.choice!=='skip').map(r=>({
    title:r.text.trim(),bucket:r.choice==='first'?'today':'later'
  }));
  items.sort((a,b)=>Number(b.bucket==='today')-Number(a.bucket==='today'));
  const first=items[0]?.bucket==='today';
  const invalid=busy||items.some(t=>!t.title);
  return <section className="thoughts" aria-label="理一理">
    {!rows.length ? <><h2>说到这里也好。</h2><p>没有提取出明确的待办。你可以补充一句，或让它停在这里。</p></> :
      <><h2>{first?'今天先做这一件':'这些事，想怎么安排？'}</h2>
      <p role="status">{first?items[0].title+' · ':''}稍后 {items.filter(t=>t.bucket==='later').length} 件，暂不记 {rows.length-items.length} 件</p></>}
    <details><summary>核对原文</summary><p className="source">{raw}</p></details>
    {!!review.length&&<section><strong>可能漏掉了，点一下补入草稿</strong>
      {review.map((s,i)=><button key={i} disabled={busy||rows.length>=12||s.length>200} onClick={()=>{
        setHistory([]);setRows([...rows,{text:s,choice:'later',source:s}]);setReview(review.filter((_,j)=>j!==i));
      }}>{s}</button>)}</section>}
    {rows.map(({text,choice,source},i)=><section key={i}>
      {hints[i] && <p className="source">{hints[i]}</p>}
      {source && source!==text && <p className="source">「{source}」</p>}
      <div>
      <Entry aria-label={'想法 '+(i+1)} maxLength={MAX_TITLE_LENGTH} value={text} disabled={busy}
        onChange={e=>{setHistory([]);setRows(rows.map((r,j)=>i===j?{...r,text:e.target.value}:r));}}/>
      <select aria-label={'去向 '+(i+1)} value={choice} disabled={busy} onChange={e=>{
        setHistory([]);const next=e.target.value;
        setRows(rows.map((r,j)=>i===j?{...r,choice:next}:
          next==='first' && r.choice==='first'?{...r,choice:'later'}:r));
      }}>
        <option value="skip">暂不记</option><option value="first">今天先做</option><option value="later">稍后</option>
      </select>
    </div></section>)}
    {rows.length<12 && <button className="text-button append-row" disabled={busy} onClick={()=>{
      setHistory([]);setRows([...rows,{text:'',choice:'later'}]);
      requestAnimationFrame(()=>document.querySelector<HTMLInputElement>('.thoughts [aria-label="想法 '+(rows.length+1)+'"]')?.click());
    }}>＋ 补一件</button>}
    {controls}
    <footer>
      <button disabled={busy} className="text-button" onClick={editOriginal}>修改原文</button>
      {items.length ? <button disabled={invalid} className={canStart&&first?'secondary-button':'primary-button'} onClick={()=>save(items,false)}>保存 {items.length} 件</button> :
        <button disabled={busy} className="text-button" onClick={()=>close(true)}>清空，不保存</button>}
      {first && canStart && <button disabled={invalid} className="primary-button save-start" onClick={()=>save(items,true)}>保存并开始</button>}
    </footer>
  </section>;
}

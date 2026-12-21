import {Entry} from './Entry';
import {useRef, useState} from 'react';
import {VoiceCapture} from './VoiceCapture';
import {adjustDraft, numberedDraft, type Thought} from './sortThoughts';

export function Revision({rows,submit,back}:{
  rows:Thought[];submit:(next:Thought[])=>void;back:()=>void;
}){
  const [note,setNote]=useState('');
  const [recording,setRecording]=useState(false);
  const input=useRef<HTMLTextAreaElement>(null);
  const change=adjustDraft(rows,note);
  return <section className="thoughts revision" aria-label="补充一句">
    <h2>想改哪一件？</h2>
    <p className="numbered">{numberedDraft(rows)}</p>
    <label htmlFor="change-note">按编号调整，一次改一件</label>
    <Entry id="change-note" ref={input} rows={2} value={note}
      placeholder="比如，第一件先做、第一件放稍后或第一件不记"
      onChange={e=>setNote(e.target.value)}/>
    <section className="revision-voice">
      <VoiceCapture disabled={false} recording={setRecording}
        keyboard={()=>input.current?.click()}
        append={value=>setNote(old=>old?old+' '+value:value)}/>
    </section>
    <p role="status">{change?.preview ?? (note.trim()?'没能确定要改哪一件。可以返回草稿直接编辑。':'只在本机调整草稿，确认保存后才会写入任务。')}</p>
    <footer>
      <button className="text-button revision-back" onClick={back}>返回草稿</button>
      <button className="primary-button revise-send" disabled={recording||!change}
        onClick={()=>change&&submit(change.rows)}>本机调整</button>
    </footer>
  </section>;
}

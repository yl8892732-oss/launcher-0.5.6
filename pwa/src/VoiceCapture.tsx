import { useEffect, useRef, useState } from 'react';
import { readSpeech, voiceProblem, type Speech } from './speech';
import './voice.css';

const messages = {
  preparing:'正在准备麦克风…',
  listening:'正在听，请说话',
  speaking:'正在听…',
  processing:'正在转成文字…',
};
type Phase = keyof typeof messages;
// Decorative rhythm only. No second audio stream or microphone permission.
const bars = [7,12,18,10,22,30,16,24,34,21,12,26,17,10,6];

type SpeechConstructor=new()=>Speech;
type Session={stop:()=>void;cancel:()=>void};

export function VoiceCapture({disabled,append,keyboard,recording}:{
  disabled:boolean;append:(text:string)=>void;keyboard:()=>void;recording:(on:boolean)=>void;
}) {
  const api=window as Window & { SpeechRecognition?:SpeechConstructor; webkitSpeechRecognition?:SpeechConstructor };
  const Recognition=api.SpeechRecognition ?? api.webkitSpeechRecognition;
  const session=useRef<Session|null>(null);
  const latest=useRef(append);
  latest.current=append;
  const [open,setOpen]=useState(false);
  const [phase,setPhase]=useState<Phase|null>(null);
  const running=phase!==null;
  const [error,setError]=useState('');
  const [preview,setPreview]=useState('');
  const transcript=useRef<HTMLOutputElement>(null);
  useEffect(()=>{
    if(transcript.current)transcript.current.scrollTop=transcript.current.scrollHeight;
  },[preview]);
  function abort(){
    const old=session.current;
    session.current=null;
    old?.cancel();
    recording(false);
  }
  function close(){
    abort();setPreview('');setPhase(null);setError('');setOpen(false);
  }
  function accept(text:string){
    close();latest.current(text);
  }
  useEffect(()=>{
    const hide=()=>{
      if(!document.hidden||!session.current)return;
      abort();setPhase(null);setError('收音已暂停，回来后可以重新听写。');
    };
    document.addEventListener('visibilitychange',hide);
    window.addEventListener('pagehide',close);
    return ()=>{
      document.removeEventListener('visibilitychange',hide);
      window.removeEventListener('pagehide',close);
      abort();
    };
  },[]);
  useEffect(()=>{if(disabled)close();},[disabled]);
  function finish(){
    if(!session.current||phase==='processing')return;
    setPhase('processing');
    session.current.stop();
  }
  function start(){
    if(!Recognition||session.current)return;
    // Retry with the browser's default final-only path if live previews failed.
    const retry=Boolean(error);
    setPreview('');setError('');
    let timer=0;
    try {
      const speech=new Recognition();
      let heard='',ending=false;
      const current:Session={
        cancel(){
          clearTimeout(timer);
          try {speech.abort();} catch {/* Already released by the system. */}
        },
        stop(){
          if(!live())return;
          processing();
          try {speech.stop();} catch {endSoon();}
        }
      };
      const live=()=>session.current===current;
      function fail(code:string){
        if(!live())return;
        abort();setPhase(null);
        setError(heard?'只收到部分文字，请核对后再用。':voiceProblem(code));
      }
      function later(ms:number,fn:()=>void){
        clearTimeout(timer);
        timer=window.setTimeout(()=>{if(live())fn();},ms);
      }
      function processing(){
        if(!live()||ending)return;
        ending=true;setPhase('processing');
        later(8000,()=>fail('timeout'));
      }
      function endSoon(){
        if(!live())return;
        processing();
        // Keep this session eligible for a final result queued behind end.
        later(1200,()=>fail('empty'));
      }
      function listening(){
        if(!live()||ending)return;
        setPhase(old=>old==='speaking'?'speaking':'listening');
        later(60000,current.stop);
      }
      speech.lang='zh-CN';
      if(!retry){
        try {speech.interimResults=true;} catch {/* Native final-only implementation. */}
      }
      speech.onstart=speech.onaudiostart=listening;
      speech.onspeechstart=()=>{if(live()&&!ending)setPhase('speaking');};
      speech.onspeechend=speech.onaudioend=processing;
      speech.onresult=event=>{
        if(!live())return;
        const {text,final}=readSpeech(event);
        if(!text)return;
        if(final){
          clearTimeout(timer);
          session.current=null;
          accept(text);
        }else{
          heard=text;setPreview(text);
          if(!ending)setPhase('speaking');
        }
      };
      let terminalError=false;
      speech.onerror=e=>{
        if(!live())return;
        if(e.error==='no-speech' || e.error==='aborted'){
          terminalError=true;
          processing();
          later(1200,()=>fail(e.error));
        } else fail(e.error);
      };
      speech.onnomatch=speech.onend=()=>{if(live()&&!terminalError)endSoon();};
      session.current=current;
      recording(true);setPhase('preparing');
      later(15000,()=>fail('timeout'));
      speech.start();
    }catch(e){abort();setPhase(null);setError(voiceProblem(e instanceof Error?e.name:''));}
  }
  return <>
    <button type="button" className="voice-toggle" aria-label={running ? '取消语音记录' : '语音记录'} data-phase={phase} aria-expanded={open} disabled={disabled}
      onClick={()=>open ? close() : setOpen(true)}>
      <svg aria-hidden="true" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
        <rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v4M9 22h6"/>
      </svg>
    </button>
    {open && <div className="voice-help" data-phase={phase}>
      {phase && <div className="voice-wave" aria-hidden="true">
        {bars.map((height,i)=><i key={i} style={{height,animationDelay:`-${(i*137)%830}ms`}}/>)}
      </div>}
      {preview && <output ref={transcript} className="voice-preview" aria-live="off">{preview}</output>}
      <p role="status" aria-atomic="true">{error || (phase ? messages[phase] : Recognition ?
        '看到「正在听」后说普通话。浏览器可能把音频发到识别服务，启动器不保存录音。' :
        '这里不支持直接录音。点标题输入框，再点系统键盘的麦克风听写。')}</p>
      {preview && !running && <button type="button" className="secondary-button use-preview" onClick={()=>accept(preview)}>用这段文字</button>}
      {Recognition && !running && <button type="button" className="secondary-button" onClick={start} disabled={disabled}>{error?'再试一次':'开始说话'}</button>}
      {!running && (error||!Recognition) && <button type="button" className="text-button voice-keyboard" onClick={()=>{close();keyboard();}}>用键盘听写</button>}
      {running && <button type="button" className="voice-finish" disabled={phase==='preparing'||phase==='processing'} onClick={finish}>说完了</button>}
      <button type="button" className="text-button" onClick={close}>取消</button>
    </div>}
  </>;
}

type NativeList<T> = ArrayLike<T> & {item?:(index:number)=>T|null};
type Result=NativeList<{transcript:string}> & {isFinal?:boolean};
export type SpeechEvent={results:NativeList<Result>};
export interface Speech {
  lang:string;
  interimResults:boolean;
  onstart:()=>void;
  onaudiostart:()=>void;
  onspeechstart:()=>void;
  onspeechend:()=>void;
  onaudioend:()=>void;
  onresult:(event:SpeechEvent)=>void;
  onerror:(event:{error:string})=>void;
  onnomatch:()=>void;
  onend:()=>void;
  start:()=>void;
  stop:()=>void;
  abort:()=>void;
}

// A recognition event replaces the interim hypothesis, not the user's draft.
// Read index zero even when a native wrapper does not expose length or iteration.
export function readSpeech({results}:SpeechEvent) {
  let text='', final=true;
  for(let i=0;i<Math.max(1,results?.length||0);i++){
    const row=results?.[i]??results?.item?.(i);
    const value=(row?.[0]??row?.item?.(0))?.transcript?.trim();
    if(!value)continue;
    text+=value;
    if(row?.isFinal===false)final=false;
  }
  return {text,final};
}

export function voiceProblem(code:string) {
  switch(code){
    case 'NotAllowedError':
    case 'not-allowed':return '没有录音权限，请允许麦克风和语音识别，或用键盘听写。';
    case 'service-not-allowed':return '系统未允许语音服务，请检查听写设置。';
    case 'language-not-supported':return '系统不支持普通话识别，请用键盘听写。';
    case 'network':return '连不上系统语音服务，请检查网络后重试。';
    case 'audio-capture':
    case 'NotReadableError':
    case 'NotFoundError':return '麦克风不可用，请结束通话或其他录音后重试。';
    case 'no-speech':return '没有检测到声音。看到「正在听」后再开口。';
    case 'aborted':return '系统中断了收音，请重试。';
    case 'timeout':return '系统没有返回文字，请重试或用键盘听写。';
    default:return '没听清，请重试或用键盘听写。';
  }
}

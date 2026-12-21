import {useLayoutEffect,useRef,useState,type ReactNode} from 'react';
import './focus.css';

// Keep the last view visible during dismissal, after the task write has committed.
export function FocusDialog({children}:{children:ReactNode}){
  const node=useRef<HTMLDialogElement>(null);
  const [last,setLast]=useState<ReactNode>(null);
  const visible=!!children;
  const mounted=visible||!!last;
  useLayoutEffect(()=>{
    if(visible){setLast(children);return;}
    if(!mounted)return;
    const reduce=matchMedia('(prefers-reduced-motion: reduce)');
    const finish=()=>setLast(null);
    if(reduce.matches){finish();return;}
    const timer=setTimeout(finish,180);
    reduce.addEventListener('change',finish);
    return ()=>{clearTimeout(timer);reduce.removeEventListener('change',finish);};
  },[children,visible,mounted]);
  useLayoutEffect(()=>{
    const dialog=node.current;
    if(!mounted||!dialog)return;
    const trigger=document.activeElement as HTMLElement;
    const y=scrollY;
    const body=document.body;
    const {position,top,width,overflow}=body.style;
    Object.assign(body.style,{position:'fixed',top:-y+'px',width:'100%',overflow:'hidden'});
    dialog.showModal();
    dialog.focus({preventScroll:true});
    return ()=>{
      dialog.close();
      Object.assign(body.style,{position,top,width,overflow});
      window.scrollTo(0,y);
      const target=trigger?.isConnected && trigger!==body?trigger:document.querySelector<HTMLElement>('.resume-card,.quick-add input');
      target?.focus({preventScroll:true});
    };
  },[mounted]);
  if(!mounted)return null;
  return <dialog className="focus-dialog" ref={node} aria-labelledby="focus-title" data-leaving={!visible}
    onCancel={e=>{e.preventDefault();if(visible)node.current?.querySelector<HTMLButtonElement>('.action-back')?.click();}}
    onClick={e=>{
      if(!visible||e.target!==e.currentTarget)return;
      const r=e.currentTarget.getBoundingClientRect();
      if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)
        node.current?.querySelector<HTMLButtonElement>('.action-back[data-home=true]')?.click();
    }}>
    <div className="focus-scroll" inert={!visible}>{children||last}</div>
  </dialog>;
}

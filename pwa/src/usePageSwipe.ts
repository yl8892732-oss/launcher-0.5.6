import {useRef,type TouchEvent} from 'react';

export function usePageSwipe(review:boolean,disabled:boolean,show:(review:boolean)=>void){
  const start=useRef<{x:number;y:number;review:boolean}|null>(null);
  function free(){
    return !disabled && !document.querySelector('dialog[open]') && (window.visualViewport?.scale??1)===1;
  }
  function reset(node:HTMLElement){
    start.current=null;
    node.style.removeProperty('translate');
  }
  const reduced=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;
  return {
    onTouchStart(e:TouchEvent<HTMLElement>){
      reset(e.currentTarget);
      if(!free()||e.touches.length!==1||(e.target as Element).closest('input,textarea,select,[contenteditable],dialog'))return;
      const p=e.touches[0];
      start.current={x:p.clientX,y:p.clientY,review};
    },
    onTouchMove(e:TouchEvent<HTMLElement>){
      const a=start.current;
      if(!a)return;
      const p=e.touches[0],dx=p.clientX-a.x,dy=p.clientY-a.y;
      if(e.touches.length!==1||Math.abs(dy)>Math.max(10,Math.abs(dx)*.65)){
        reset(e.currentTarget);
        return;
      }
      if((review?dx:-dx)>10&&!reduced())
        e.currentTarget.style.translate=Math.sign(dx)*Math.min(70,(Math.abs(dx)-10)*.48)+'px';
      else e.currentTarget.style.removeProperty('translate');
    },
    onTouchCancel(e:TouchEvent<HTMLElement>){reset(e.currentTarget);},
    onTouchEnd(e:TouchEvent<HTMLElement>){
      const a=start.current,node=e.currentTarget,offset=node.style.translate;
      reset(node);
      if(!a||e.touches.length||a.review!==review||!free())return;
      const p=e.changedTouches[0],dx=(p.clientX-a.x)*(review?1:-1);
      const change=dx>Math.max(52,Math.min(86,node.clientWidth*.18))&&dx>Math.abs(p.clientY-a.y)*2;
      if(change)show(!review);
      if(!reduced()&&(offset||change))node.animate(
        [{translate:change?(review?'-52px':'52px'):offset,opacity:change ? .65 : 1},{translate:'0px',opacity:1}],
        {duration:change?210:130,easing:'ease-out'});
    }
  };
}

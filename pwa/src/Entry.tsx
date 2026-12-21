import {useState,type Ref} from 'react';
import {createPortal} from 'react-dom';
import {TextEditorDialog} from './TextEditorDialog';

type Props={
  value?:string|number;ref?:Ref<HTMLInputElement>|Ref<HTMLTextAreaElement>;disabled?:boolean;placeholder?:string;maxLength?:number;rows?:number;
  'aria-label'?:string;id?:string;type?:string;min?:number;max?:number;autoComplete?:string;name?:string;
  autoCapitalize?:string;spellCheck?:boolean;enterKeyHint?:'done';multiline?:boolean;
  onChange?:(e:{target:{value:string}})=>void;
};
export function Entry({onChange,ref,multiline,...attrs}:Props){
  const [source,show]=useState<HTMLInputElement|HTMLTextAreaElement|null>(null);
  const common={...attrs,readOnly:true,'aria-haspopup':'dialog' as const,inputMode:'none' as const,
    onMouseDown:(e:React.MouseEvent)=>e.preventDefault(),
    onClick:(e:React.MouseEvent<HTMLInputElement|HTMLTextAreaElement>)=>{
      e.preventDefault();e.currentTarget.focus({preventScroll:true});show(e.currentTarget);
    },
    onKeyDown:(e:React.KeyboardEvent<HTMLInputElement|HTMLTextAreaElement>)=>{
      if(e.key==='Enter'||e.key===' '){e.preventDefault();show(e.currentTarget);}
    }};
  return <>
    {attrs.rows?<textarea ref={ref as Ref<HTMLTextAreaElement>} {...common}/>:<input ref={ref as Ref<HTMLInputElement>} {...common}/>}
    {source&&createPortal(<TextEditorDialog field="entry" initialValue={String(attrs.value??source.value)}
      entry={{label:attrs['aria-label']||source.labels?.[0]?.textContent?.trim()||'编辑内容',
        placeholder:attrs.placeholder,limit:attrs.maxLength,kind:attrs.type,max:attrs.max,multiline:multiline||!!attrs.rows}}
      onCancel={()=>show(null)} onSaved={()=>show(null)} onSave={async value=>{
        if(onChange)onChange({target:{value}});
        else source.value=value;
      }}/>,document.body)}
  </>;
}

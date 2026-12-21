import { useId, useLayoutEffect, useRef, useState } from 'react';
import { MAX_NOTES_LENGTH, MAX_TITLE_LENGTH } from '../../app/src/domain';
import { createTextEditorMotion, type TextEditorMotion } from './text-editor-motion';
import { installTextScrollLock } from './text-scroll-lock';
import './text-editor.css';

export interface TextEditorDialogProps {
  field: 'title' | 'notes' | 'entry';
  entry?:{label:string;limit?:number;placeholder?:string;kind?:string;max?:number;multiline?:boolean};
  initialValue: string;
  onCancel: () => void;
  /** Persist only; dismissal follows the decorative exit via onSaved. */
  onSave: (value: string) => Promise<void>;
  onSaved: () => void;
}

/** Mount for one editing session; focus stays synchronous with the opening gesture. */
export function TextEditorDialog({ field, entry, initialValue, onCancel, onSave, onSaved }: TextEditorDialogProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const inputRef=useRef<HTMLInputElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const busyRef = useRef(false);
  const closingRef = useRef(false);
  const mountedRef = useRef(false);
  // Capture before showModal/autofocus/layout effects can replace the source.
  const [trigger] = useState(() => document.activeElement instanceof HTMLElement ? document.activeElement : null);
  const ghostRef = useRef<HTMLDivElement>(null);
  const motionRef = useRef<TextEditorMotion | null>(null);
  const [value, setValue] = useState(initialValue);
  const [pending, setPending] = useState(false);
  const [closing, setClosing] = useState(false);
  const [error, setError] = useState('');
  const id = useId();
  const label = entry?.label??(field === 'title' ? '标题' : '备注');
  const maxLength = entry?.limit??(field === 'title' ? MAX_TITLE_LENGTH : MAX_NOTES_LENGTH);
  const kind=entry?.kind;
  const native=kind==='password'||kind==='time'||kind==='datetime-local'||kind==='number';

  useLayoutEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    mountedRef.current = true;
    const sourceRect = trigger?.getBoundingClientRect();
    dialog.showModal();
    // Keep this in the mounting user gesture, not a timer/rAF: iOS requires it.
    textareaRef.current?.focus({ preventScroll: true });
    inputRef.current?.focus({preventScroll:true});
    const area=inputRef.current||textareaRef.current;
    const unlockScroll = area ? installTextScrollLock(dialog, area) : () => {};
    const body=document.body,lock=body.style.position!=='fixed',y=scrollY;
    const {position,top,width,overflow}=body.style;
    if(lock)Object.assign(body.style,{position:'fixed',top:-y+'px',width:'100%',overflow:'hidden'});
    if (textareaRef.current && ghostRef.current) {
      motionRef.current = createTextEditorMotion(dialog, textareaRef.current, ghostRef.current, trigger, sourceRect);
      motionRef.current.enter();
    }
    return () => {
      mountedRef.current = false;
      unlockScroll();
      if(lock){Object.assign(body.style,{position,top,width,overflow});window.scrollTo(0,y);}
      motionRef.current?.dispose();
      motionRef.current = null;
      if (dialog.open) dialog.close();
      if (trigger instanceof HTMLElement && trigger.isConnected) {
        trigger.focus({ preventScroll: true });
      }
    };
  }, []);

  async function dismiss(afterExit: () => void) {
    if (closingRef.current || !mountedRef.current) return;
    closingRef.current = true;
    setClosing(true);
    await motionRef.current?.leave();
    if (mountedRef.current) afterExit();
  }

  function cancel() {
    if (busyRef.current || closingRef.current) return;
    void dismiss(onCancel);
  }

  async function save() {
    if (busyRef.current || closingRef.current) return;
    const nextValue = inputRef.current?.value??(field === 'title' ? value.trim() : entry&&!entry.multiline?value.replace(/[\r\n]+/g,' '):value);
    if(kind==='number'&&(!/^\d+$/.test(nextValue)||+nextValue<1||+nextValue>(entry?.max||240))){
      setError('请填写 1–'+(entry?.max||240)+' 之间的整数');return;
    }
    if (field === 'title' && !nextValue) {
      setError('请输入任务标题');
      textareaRef.current?.focus({ preventScroll: true });
      return;
    }
    if (nextValue.length > maxLength) {
      setError(`${label}不能超过${maxLength}个字符`);
      return;
    }
    // Ref closes the gap before React commits disabled buttons (double taps / ESC).
    busyRef.current = true;
    setPending(true);
    setError('');
    try {
      await onSave(nextValue);
      if (mountedRef.current) await dismiss(onSaved);
    } catch (cause) {
      if (mountedRef.current) {
        setError(cause instanceof Error && cause.message ? cause.message : '保存失败，请重试');
      }
    } finally {
      busyRef.current = false;
      if (mountedRef.current) setPending(false);
    }
  }

  return <dialog
    ref={dialogRef}
    className="text-editor-dialog"
    data-entry={entry?(native?'short':'text'):undefined}
    onClick={e=>e.stopPropagation()}
    onKeyDown={e=>{e.stopPropagation();if(e.key==='Enter'&&!e.nativeEvent.isComposing&&entry&&!entry.multiline&&e.target===document.activeElement&&e.target instanceof HTMLInputElement){e.preventDefault();void save();}}}
    aria-labelledby={`${id}-heading`}
    aria-modal="true"
    aria-busy={pending}
    data-closing={closing || undefined}
    onCancel={event => {
      // Native ESC must never close before the async-save guard runs.
      event.preventDefault();
      event.stopPropagation();
      cancel();
    }}
  >
    <header className="text-editor-toolbar">
      <button type="button" autoFocus className="text-editor-cancel" disabled={pending || closing} onClick={cancel}>取消</button>
      <h2 id={`${id}-heading`}>{entry?'':'编辑'}{label}</h2>
      <button type="button" className="text-editor-save" disabled={pending || closing} onClick={() => void save()}>
        {pending ? '保存中…' : entry?'完成':'保存更改'}
      </button>
    </header>
    <div className="text-editor-content">
      {native?<input ref={inputRef} type={kind==='number'?'text':kind} aria-label={label} defaultValue={initialValue}
        inputMode={kind==='number'?'numeric':undefined} autoComplete={kind==='password'?'new-password':'off'} autoCapitalize="none" spellCheck={false}
        placeholder={entry?.placeholder} maxLength={kind==='number'?3:maxLength} readOnly={pending||closing}/>:<textarea
        ref={textareaRef}
        aria-label={label}
        aria-describedby={`${id}-count${error ? ` ${id}-error` : ''}`}
        aria-invalid={!!error}
        value={value}
        maxLength={maxLength}
        readOnly={pending || closing}
        placeholder={entry?entry.placeholder:field === 'title' ? '输入任务标题' : '添加备注'}
        onChange={event => { setValue(event.target.value); setError(''); }}
      />}
    </div>
    <div ref={ghostRef} className="text-editor-motion-ghost" aria-hidden="true" hidden />
    <footer className="text-editor-status">
      {error && <p id={`${id}-error`} className="text-editor-error" role="alert" title={error}>{error}</p>}
      <p id={`${id}-count`} className="text-editor-count">{native?'':value.length+' / '+maxLength}</p>
    </footer>
  </dialog>;
}

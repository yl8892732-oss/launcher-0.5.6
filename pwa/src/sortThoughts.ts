export const DRAFT_LIMIT=1000;
export type Thought={text:string;choice:string;source?:string};

// Only user-defined list boundaries. Never infer intent from keywords offline.
export function sortThoughts(raw:string):Thought[] {
  return raw.split(/[\n；;]+/).map(s=>s.trim()).filter(Boolean)
    .map(text=>({text,choice:'skip'}));
}

// Show only the current editable draft.
export function numberedDraft(rows:Thought[]) {
  const lines=rows.map(({text,choice},i)=>{
    const label=choice==='first'?'今天先做':choice==='later'?'稍后':'待定';
    return (i+1)+'. '+label+'｜'+text.trim();
  });
  return ['当前草稿',...lines].join('\n');
}

// Explicit draft controls only. Never guess a command from part of a sentence.
export function adjustDraft(rows:Thought[],note:string){
  const command=note.normalize('NFKC').trim().replace(/\s+/g,'').replace(/[。.!]$/,'');
  const match=/^(先做)?第([一二三四五六七八九十]{1,2}|\d{1,2})(?:件|项|条)(先做|放到稍后|放稍后|稍后|不记了?|不用了)?$/.exec(command);
  if(!match || !!match[1]===!!match[3])return null;
  const number=Number(match[2])||'零 一 二 三 四 五 六 七 八 九 十 十一 十二'.split(' ').indexOf(match[2]);
  const target=number-1;
  if(!rows[target])return null;
  const action=match[1]||match[3];
  const choice=action==='先做'?'first':action.includes('稍后')?'later':'skip';
  const label=choice==='first'?'今天先做':choice==='later'?'稍后':'暂不记';
  return {preview:label+' · '+rows[target].text,rows:rows.map((row,i)=>
    i===target?{...row,choice}:choice==='first'&&row.choice==='first'?{...row,choice:'later'}:row)};
}

function key(text:string){return text.normalize('NFKC').trim().replace(/[。.！!]$/,'');}

export function reviewHints(rows:Thought[],existing:string[],raw=''){
  const seen=new Set(existing.map(key));
  return rows.map(row=>{
    const title=key(row.text);
    const duplicate=!!title&&seen.has(title);
    seen.add(title);
    return hint(row,duplicate,raw);
  });
}

function hint(row:Thought,duplicate:boolean,raw:string){
  if(duplicate)return '已有同名任务';
  if(!row.source || row.source!==row.text)return '';
  const quote=row.source;
  if(/不对|改成|改到/.test(quote))return '有改口，请核对最后的说法';
  if(/取消了?|不用再|已完成|已经.{0,16}了/.test(quote))return '可能已完成或取消';
  // The model may omit the subject. Only use the same clause at a unique match.
  const start=raw.indexOf(quote);
  const prefix=start>=0 && start===raw.lastIndexOf(quote)
    ? raw.slice(0,start).split(/[，,。！？!?；;\n]/).at(-1) : '';
  const clause=((prefix ?? '')+quote).replace(/\s+/g,'');
  const assignments=clause.split('负责').slice(0,-1);
  if(assignments.some(subject=>subject && !/我(?:们|来|自己|会|也)?$/.test(subject))){
    return '可能由别人负责';
  }
  return '';
}

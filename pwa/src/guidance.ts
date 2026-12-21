export function suggestions(title: string, next: string, cue: string, minutes=0) {
  let first='把第一件要用的东西放到手边。';
  if (/写|论文|报告|方案|文档|简历/.test(title)) first='打开文档，写下一个小标题。';
  else if (/整理|收拾|清理|打扫/.test(title)) first='只把眼前的一件物品放回原处。';
  else if (/复习|学习|阅读|读书|背单词/.test(title)) first='翻到上次停下的地方，只读一段。';
  else if (/运动|跑步|散步|健身/.test(title)) first='换上鞋，先走到门口。';
  else if (/邮件|回复|联系|沟通/.test(title)) first='打开对话，先写一句草稿，暂时不用发。';
  else if (/代码|开发|调试|修复/.test(title)) first='打开项目，找到上次修改的文件。';
  const writing=/写|论文|报告|方案|文档|简历/.test(title);
  const mail=/邮件|回复|联系|沟通/.test(title);
  let chunk=minutes?'写下一个能单独完成的小动作，做完就停下来看看。':'挑出两分钟能做完的一小部分。';
  if(minutes>15){
    chunk=mail?'写完回复草稿，核对要回答的问题和附件，先不发送。':
      writing?'打开文档，围绕一个观点写完一段粗稿，再补一个例子。':
      '选一个能独立完成的部分，先连着做完，再一起检查。';
  }else if(minutes){
    if(mail)chunk='只写一句收件人最需要知道的结论，先不发送。';
    else if(writing)chunk='打开文档，只写一句最想说明的观点。';
  }
  return [
    {reason:'不知道怎么开始', guide:'先打开要用的材料。给自己留一个看得见的起点，做完就可以停。', steps:[first,'列出开始前唯一需要的东西。']},
    {reason:'事情太大', guide:minutes>15?'遇到拿不准的细节，先标记一下，留到最后检查。':'先选最小的一块。还觉得大，就把它拆成两个动作。', steps:[chunk,first]},
    {reason:'现在没精力', guide:'把目标降到只做准备。准备好以后，再决定是继续还是先休息。', steps:['只做准备工作，把材料放到手边。','试着做一分钟，之后再决定要不要继续。']},
    {reason:'缺少条件', guide:'写清缺什么、找谁拿。等回复时，挑一个不依赖它的动作。', steps:['记下现在缺的那一样东西。','先做一件不用等别人就能做的事。']},
    {reason:'怕做不好', guide:'先留一份粗稿。拿不准的地方标个问号，下一轮再修改。', steps:['先做一个只给自己看的粗稿。','只试一次，先不修改。']},
    {reason:'刚刚被打断', interrupted:true, guide:'重新打开刚才的材料，找到最后做完的地方。只接着做下面这一步。', steps:[next || (cue ? '看一眼上次的进度，接着做一个小动作。' : first),'把刚才用到的材料重新打开。']},
  ];
}

export function reassurance(raw:string){
  if(/不焦虑|不紧张|没那么累|不累|不害怕/.test(raw))return '';
  if(/焦虑|怕做不好|担心|紧张|完美|害怕/.test(raw))return '担心结果时，注意力很容易跑到「做不好怎么办」。这种顾虑很常见。先试一版只给自己看的草稿。';
  if(/没精力|累|疲惫|困了|不想动/.test(raw))return '累的时候，平常顺手的事也可能变难。先歇一会也可以，回来只做准备就好。';
  if(/崩溃|难过|委屈|好烦|自责|沮丧|我真没用/.test(raw))return '听起来这会儿很不好受。你不用马上把一切理顺，先给自己一点时间。';
  if(/打断|中断|分心/.test(raw))return '切换注意力后，需要一点时间找回刚才的思路。看一眼最后写下的那句话就好。';
  if(/太大|不知道怎么开始|不知道从哪|太乱|心里乱/.test(raw))return '同时要想的事情一多，就容易卡在选择上。先挑一个五分钟内能停下来的动作。';
  return '';
}

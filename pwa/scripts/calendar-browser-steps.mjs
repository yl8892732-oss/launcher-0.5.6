import assert from 'node:assert/strict';
export async function checkDeadline({evaluate,wait}) {
  await evaluate("Array.from(document.querySelectorAll('dialog button')).find(n=>n.textContent==='调整分组与时间').click()");
  await wait("!!document.querySelector('#task-edit-form')");
  assert.ok(await evaluate("document.querySelector('#task-edit-form input[type=datetime-local]:not([readonly])') && !document.querySelector('.text-editor-dialog')"));
  await evaluate(`(()=>{const input=document.querySelector('#task-edit-form input[type=datetime-local]');const d=new Date(Date.now()+3*3600000);const pad=n=>String(n).padStart(2,'0');const value=d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate())+'T'+pad(d.getHours())+':'+pad(d.getMinutes());Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);input.dispatchEvent(new Event('input',{bubbles:true}));input.dispatchEvent(new Event('change',{bubbles:true}));})()`);
  await evaluate("document.querySelector('.sheet-footer .primary-button').click()");
  await wait("!document.querySelector('#task-edit-form') && !!document.querySelector('.task-detail')");
  assert.equal(await evaluate("!!document.querySelector('.calendar-transfer,.push-reminder')"),false);
  return true;
}

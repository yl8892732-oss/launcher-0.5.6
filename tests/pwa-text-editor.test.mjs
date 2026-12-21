import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const app=readFileSync(new URL('../pwa/src/App.tsx',import.meta.url),'utf8');
const editor=readFileSync(new URL('../pwa/src/TextEditorDialog.tsx',import.meta.url),'utf8');
const css=readFileSync(new URL('../pwa/src/text-editor.css',import.meta.url),'utf8');
test('text editor: title/notes have dedicated triggers, metadata form has no typing area',()=>{
  assert.ok(app.includes('detail-title-trigger'));assert.ok(app.includes('detail-notes-trigger'));
  const form=app.slice(app.indexOf('<form id="task-edit-form"'),app.indexOf('</form> : <div className="task-detail"'));
  assert.ok(form.includes('datetime-local'));assert.ok(!form.includes('<textarea'));
  assert.ok(app.includes('onSave={saveTextField}'));
});
test('text editor: synchronous safe focus, no input autofocus, fixed top controls before textarea',()=>{
  assert.ok(editor.includes('useLayoutEffect'));assert.ok(editor.includes('focus({ preventScroll: true })'));
  const textarea=editor.slice(editor.indexOf('<textarea'),editor.indexOf('/>',editor.indexOf('<textarea')));
  assert.ok(!textarea.includes('autoFocus'));
  assert.ok(editor.indexOf('text-editor-toolbar')<editor.indexOf('<textarea'));
  assert.ok(editor.includes('trigger.isConnected'));
});
test('text editor: guards double-submit and cancellation, rejects blank title, preserves failed draft',()=>{
  assert.ok(editor.includes('busyRef.current || closingRef.current'));
  assert.ok(editor.includes('event.preventDefault()'));assert.ok(editor.includes('await onSave(nextValue)'));
  assert.ok(editor.includes('请输入任务标题'));assert.ok(editor.includes('setError('));
  assert.ok(editor.includes('maxLength={maxLength}'));
  assert.ok(!/fetch\(|requestPermission/.test(editor));
});
test('text editor: outer viewport cannot scroll or animate geometry; only textarea scrolls',()=>{
  assert.ok(css.includes('overflow: hidden'));assert.ok(css.includes('--viewport-top'));
  assert.ok(css.includes('--viewport-height'));assert.ok(css.includes('data-keyboard=true'));
  assert.ok(css.includes('resize: none'));assert.ok(css.includes('prefers-reduced-motion'));
  assert.ok(!/transition:\s*(?:all|height|top|bottom)/.test(css));
});

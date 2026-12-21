import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatHeaderDate, formatTaskDate, quickTaskBucket } from '../app/src/presentation.ts';

test('quick creation from completed history routes to today, never completed', () => {
  assert.equal(quickTaskBucket('completed'), 'today');
  assert.equal(quickTaskBucket('today'), 'today');
  assert.equal(quickTaskBucket('later'), 'later');
});
test('Chinese header uses local calendar day, not device English text or UTC slicing', () => {
  const local = new Date(2026, 11, 11, 0, 5);
  const text = formatHeaderDate(local.getTime());
  assert.match(text, /12月11日/);
  assert.match(text, /星期五/);
  assert.doesNotMatch(text, /Friday|December/i);
});
test('unset deadline stays optional and Chinese', () => {
  assert.equal(formatTaskDate(null), '未设置');
});
test('task date displays local calendar values and a 24-hour clock', () => {
  const text = formatTaskDate(new Date(2026, 11, 11, 18, 5).getTime());
  assert.match(text, /2026/);
  assert.match(text, /18:05/);
  assert.doesNotMatch(text, /AM|PM|December/i);
});

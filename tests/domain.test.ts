import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyTask, validateInput, type Task, type TaskInput } from '../app/src/domain.ts';

const now = new Date(2026, 11, 11, 12).getTime();
const input: TaskInput = { title: '写下一步', notes: '', bucket: 'later', dueAt: null, reminderAt: null };
const task: Task = { ...input, id: '1', completedAt: null, notificationId: null, createdAt: now, updatedAt: now };

test('valid minimal task; title trim and limits', () => {
  assert.equal(validateInput(input, now), null);
  assert.ok(validateInput({ ...input, title: ' \n\t ' }, now));
  assert.equal(validateInput({ ...input, title: '中'.repeat(200) }, now), null);
  assert.ok(validateInput({ ...input, title: '中'.repeat(201) }, now));
  assert.ok(validateInput({ ...input, notes: 'a'.repeat(10001) }, now));
});
test('runtime invalid bucket and timestamps', () => {
  assert.ok(validateInput({ ...input, bucket: 'bad' } as unknown as TaskInput, now));
  for (const value of [NaN, Infinity, -Infinity, 1.5, 8640000000000001, undefined, '123']) {
    assert.ok(validateInput({ ...input, dueAt: value } as unknown as TaskInput, now));
    assert.ok(validateInput({ ...input, reminderAt: value } as unknown as TaskInput, now));
  }
});
test('deadline may be past; reminder independent and strictly future', () => {
  assert.equal(validateInput({ ...input, dueAt: now - 1 }, now), null);
  assert.ok(validateInput({ ...input, reminderAt: now - 1 }, now));
  assert.ok(validateInput({ ...input, reminderAt: now }, now));
  assert.equal(validateInput({ ...input, reminderAt: now + 1 }, now), null);
});
test('bucket preserved; completion alone dominates even timestamp zero', () => {
  assert.equal(classifyTask(task, now), 'later');
  assert.equal(classifyTask({ ...task, bucket: 'today' }, now), 'today');
  assert.equal(classifyTask({ ...task, completedAt: 0, dueAt: now - 1 }, now), 'completed');
  assert.equal(classifyTask({ ...task, completedAt: null }, now), 'later');
});
test('due today and overdue promoted, tomorrow stays later', () => {
  const midnight = new Date(2026, 11, 12).getTime();
  assert.equal(classifyTask({ ...task, dueAt: now - 100000000 }, now), 'today');
  assert.equal(classifyTask({ ...task, dueAt: midnight - 1 }, now), 'today');
  assert.equal(classifyTask({ ...task, dueAt: midnight }, now), 'later');
  assert.equal(classifyTask({ ...task, bucket: 'today', dueAt: midnight + 1 }, now), 'today');
});
test('local boundary across year rollover, independent of UTC day', () => {
  const localNow = new Date(2026, 11, 31, 23, 30).getTime();
  const next = new Date(2027, 0, 1).getTime();
  assert.equal(classifyTask({ ...task, dueAt: next - 1 }, localNow), 'today');
  assert.equal(classifyTask({ ...task, dueAt: next }, localNow), 'later');
});
test('DST transition uses calendar midnight, not now + 24 hours', () => {
  for (const date of [new Date(2026, 2, 8, 0, 30), new Date(2026, 10, 1, 0, 30)]) {
    const next = new Date(date);
    next.setHours(24, 0, 0, 0);
    assert.equal(classifyTask({ ...task, dueAt: next.getTime() - 1 }, date.getTime()), 'today');
    assert.equal(classifyTask({ ...task, dueAt: next.getTime() }, date.getTime()), 'later');
  }
});

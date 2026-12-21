import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { viewportFrame } from '../pwa/src/viewport.ts';
import { APP_VERSION } from '../pwa/src/version.ts';

test('PWA viewport: layout fallback without VisualViewport', () => {
  assert.deepEqual(viewportFrame(874), { height: 874, offsetTop: 0 });
});
test('PWA viewport: keyboard height is consumed once, not subtracted twice', () => {
  assert.deepEqual(viewportFrame(874, { height: 420, offsetTop: 0 }), { height: 420, offsetTop: 0 });
});
test('PWA viewport: iOS visual panning offset is preserved', () => {
  assert.deepEqual(viewportFrame(874, { height: 420, offsetTop: 130 }), { height: 420, offsetTop: 130 });
});
test('PWA viewport: transient negative offsets and invalid dimensions are safe', () => {
  assert.deepEqual(viewportFrame(874, { height: NaN, offsetTop: -30 }), { height: 874, offsetTop: 0 });
  assert.deepEqual(viewportFrame(0, { height: 0, offsetTop: NaN }), { height: 1, offsetTop: 0 });
});
test('PWA modal contract: header and form footer stay outside scroll body', () => {
  const app = readFileSync(new URL('../pwa/src/App.tsx', import.meta.url), 'utf8');
  assert.ok(app.indexOf('className="sheet-header"') < app.indexOf('className="sheet-body"'));
  assert.ok(app.includes('form="task-edit-form"'));
  const metadata = JSON.parse(readFileSync(new URL('../pwa/package.json', import.meta.url), 'utf8'));
  assert.equal(APP_VERSION, metadata.version);
  assert.ok(app.includes('{APP_VERSION}'));
  assert.ok(app.includes("addEventListener('scroll', viewport)"));
  assert.ok(app.includes("focus({ preventScroll: true })"));
  assert.ok(!app.includes("querySelector<HTMLTextAreaElement>('textarea')"), 'Entering edit must not force open the software keyboard');
});
test('PWA modal contract: no old keyboard double-offset or scrollable outer sheet', () => {
  const css = readFileSync(new URL('../pwa/src/styles.css', import.meta.url), 'utf8');
  assert.ok(!css.includes('100dvh - var(--viewport-height)'));
  assert.match(css, /\.sheet-body\{[^}]*overflow-y:auto/);
  assert.match(css, /\.sheet-header\{[^}]*flex-shrink:0/);
  assert.ok(css.includes('prefers-reduced-motion:reduce'));
});

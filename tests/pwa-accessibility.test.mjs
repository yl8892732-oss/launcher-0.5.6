import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const css = readFileSync(new URL('../pwa/src/styles.css', import.meta.url), 'utf8');
function luminance(hex) {
  const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4);
  return c[0] * .2126 + c[1] * .7152 + c[2] * .0722;
}
function contrast(a, b) {
  const l = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (l[0] + .05) / (l[1] + .05);
}
const muted = css.match(/--muted:(#[\da-f]{6})/i)[1];
const accent = css.match(/--accent:(#[\da-f]{6})/i)[1];
for (const [label, fg, bg] of [
  ['secondary page text', muted, '#f4f7f5'],
  ['secondary card text', muted, '#ffffff'],
  ['secondary sheet text', muted, '#fbfcfa'],
  ['primary action label', '#ffffff', accent],
]) test(`PWA color tokens: ${label} >= 4.5:1`, () => {
  assert.ok(contrast(fg, bg) >= 4.5, `${label}: ${contrast(fg, bg).toFixed(2)}`);
});
test('PWA unchecked checkbox outline >= 3:1 and reduced motion supported', () => {
  const border = css.match(/\.check-button>span\{[^}]*border:1\.5px solid (#[\da-f]{6})/i)[1];
  assert.ok(contrast(border, '#ffffff') >= 3);
  assert.ok(css.includes('prefers-reduced-motion:reduce'));
});

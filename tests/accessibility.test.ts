import { test } from 'node:test';
import assert from 'node:assert/strict';
import { theme } from '../app/src/theme.ts';

function luminance(hex: string) {
  const rgb = [1, 3, 5].map(start => parseInt(hex.slice(start, start + 2), 16) / 255)
    .map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
  return rgb[0] * 0.2126 + rgb[1] * 0.7152 + rgb[2] * 0.0722;
}
function contrast(a: string, b: string) {
  const values = [luminance(a), luminance(b)].sort((x, y) => y - x);
  return (values[0] + 0.05) / (values[1] + 0.05);
}
const c = theme.color;
for (const [label, foreground, background] of [
  ['body on background', c.ink, c.background],
  ['body on card', c.ink, c.surface],
  ['secondary on background', c.muted, c.background],
  ['secondary on card', c.muted, c.surface],
  ['secondary on tinted message', c.muted, c.accentSoft],
  ['white button label', c.surface, c.accent],
  ['secondary button label', c.accent, c.accentSoft],
  ['error label', c.danger, c.dangerSoft],
] as const) {
  test(`text contrast >= 4.5:1: ${label}`, () => {
    const ratio = contrast(foreground, background);
    assert.ok(ratio >= 4.5, `${label}: ${ratio.toFixed(2)}:1`);
  });
}
test('unchecked checkbox border contrast >= 3:1 on task card', () => {
  assert.ok(contrast(c.controlBorder, c.surface) >= 3);
});
// Token checks are not a substitute for iOS VoiceOver or rendered screenshot testing.

import test from 'node:test';
import assert from 'node:assert/strict';
import { contrastRatio, lockup, lockupMetrics } from './brand.ts';

test('the lockup follows the Onesa standard: lowercase, inline product at 40–45%', () => {
  assert.equal(lockup.word, 'onesa');
  assert.equal(lockup.product, 'mobile');
  assert.equal(lockup.name, 'Onesa Mobile');
  assert.ok(lockup.productRatio >= 0.4 && lockup.productRatio <= 0.45);
  assert.ok(lockup.wordTracking < 0 && lockup.wordTracking >= -0.04);
  assert.ok(lockup.productGap >= 0.2 && lockup.productGap <= 0.35);
  assert.ok(lockup.markHeight >= 0.8 && lockup.markHeight <= 1);
  assert.deepEqual([...lockup.barHeights].sort((a, b) => a - b), [...lockup.barHeights]);
});

test('every size derives from the wordmark, and text growth is capped', () => {
  const m = lockupMetrics(24);
  assert.equal(m.wordSize, 24);
  assert.ok(Math.abs(m.productSize / m.wordSize - lockup.productRatio) < 1e-9);
  assert.equal(m.barHeights.at(-1), m.markHeight);
  assert.equal(lockupMetrics(24, 2).wordSize, 24 * lockup.maxScale);
  assert.equal(lockupMetrics(24, 0.8).wordSize, 24);
});

test('the product name passes WCAG AA on its background in light and dark', () => {
  for (const tone of Object.values(lockup.tones)) {
    assert.ok(contrastRatio(tone.product, tone.background) >= 4.5, tone.product);
    assert.ok(contrastRatio(tone.ink, tone.background) >= 4.5, tone.ink);
  }
  assert.ok(Math.abs(contrastRatio('#000000', '#FFFFFF') - 21) < 1e-9);
});

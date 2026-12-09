import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fitWithin } from '../js/image-resize.js';

test('fitWithin scales the long edge down to the max', () => {
  assert.deepEqual(fitWithin(4000, 3000, 1600), { width: 1600, height: 1200 });
  assert.deepEqual(fitWithin(3000, 4000, 1600), { width: 1200, height: 1600 });
});

test('fitWithin never upscales small images', () => {
  assert.deepEqual(fitWithin(800, 600, 1600), { width: 800, height: 600 });
});

test('fitWithin rounds to whole pixels and never returns zero', () => {
  assert.deepEqual(fitWithin(5000, 1, 1600), { width: 1600, height: 1 });
  assert.deepEqual(fitWithin(1601, 999, 1600), { width: 1600, height: 998 });
});

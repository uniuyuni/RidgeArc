import test from 'node:test';
import assert from 'node:assert/strict';
import {pruneFineRows,FINE_N} from '../public/field-terrain-worker.mjs';

test('fine rows of the current request survive the pruning', () => {
  const rows = new Map();
  // rays 100..300 fetched first (oldest), then 1400 others while the view was elsewhere
  for (let k = 100; k <= 300; k++) rows.set(k, k);
  for (let k = 3000; k < 4400; k++) rows.set(k, k);
  // the view comes back: rays 100..400 asked, 301..400 newly fetched
  for (let k = 301; k <= 400; k++) rows.set(k, k);
  pruneFineRows(rows, 100, 400, 1500);
  for (let k = 100; k <= 400; k++) assert.ok(rows.has(k), 'ray ' + k + ' kept');
  assert.equal(rows.size, 1500);
});

test('pruning across 0 deg uses the rays modulo the circle', () => {
  const rows = new Map();
  for (let k = FINE_N - 50; k < FINE_N; k++) rows.set(k, k);
  for (let k = 0; k < 50; k++) rows.set(k, k);
  for (let k = 1000; k < 2600; k++) rows.set(k, k);
  pruneFineRows(rows, -50, 49, 1500);
  for (let k = -50; k < 50; k++) assert.ok(rows.has(((k % FINE_N) + FINE_N) % FINE_N));
});

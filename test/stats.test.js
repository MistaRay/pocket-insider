import test from 'node:test';
import assert from 'node:assert/strict';
import { rank, trend, cardImpact } from '../public/stats.js';

const deck = (id, count, fam = id) => ({ id, name: id, icons: ['x'], fam, famName: fam, count, days: { 0: count } });
const by = (r, id) => r.find((d) => d.id === id);

test('a big sample outranks a lucky small one', () => {
  const r = rank({ decks: [deck('proven', 100), deck('lucky', 2), deck('rest', 400)], mu: [[0, 2, 560, 440, 0], [1, 2, 4, 1, 0]] }, false);
  assert.ok(by(r, 'lucky').raw > by(r, 'proven').raw);
  assert.ok(by(r, 'proven').score > by(r, 'lucky').score);
});

test('farming a weak, rare deck is discounted', () => {
  // Both win 60% as played, but "farmer" got there by mostly meeting the rare deck.
  const r = rank({ decks: [deck('farmer', 100), deck('solid', 100), deck('popular', 780), deck('rare', 20)],
    mu: [[0, 2, 100, 100, 0], [0, 3, 260, 140, 0], [1, 2, 360, 240, 0]] }, false);
  assert.equal(by(r, 'farmer').raw, by(r, 'solid').raw);
  assert.ok(by(r, 'solid').adj > by(r, 'farmer').adj + 0.03);
});

test('mirrors are ignored and combining variants turns their games into mirrors', () => {
  const meta = { decks: [deck('a1', 10, 'a'), deck('a2', 10, 'a'), deck('b', 10)], mu: [[0, 0, 5, 5, 0], [0, 1, 8, 2, 0], [0, 2, 6, 4, 0], [1, 2, 3, 7, 0]] };
  assert.equal(by(rank(meta, false), 'a1').games, 20);
  const a = by(rank(meta, true), 'a');
  assert.deepEqual([a.w, a.l, a.mirrors, a.count], [9, 11, 20, 20]);
});

test('card effect needs enough games on both sides', () => {
  const total = { w: 300, l: 200, t: 0 };
  assert.equal(cardImpact({ w: 290, l: 190, t: 0 }, total), null);
  assert.equal(cardImpact({ w: 200, l: 80, t: 0 }, total).clear, true);
  assert.equal(cardImpact({ w: 150, l: 100, t: 0 }, total).clear, false);
});

test('trend bins cover every entry', () => {
  const totals = Object.fromEntries(Array.from({ length: 30 }, (_, i) => [i, 10]));
  const bins = trend({ 0: 5, 29: 5 }, totals);
  assert.ok(bins.length <= 12);
  assert.equal(bins.reduce((n, b) => n + b.n, 0), 10);
});

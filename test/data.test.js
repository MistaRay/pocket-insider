import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { compact, family } from '../lib/compact.js';
import { parseSets, parseRateLimit } from '../lib/limitless.js';
import { Store } from '../lib/store.js';

const A = { id: 'hydreigon-mega-absol-ex-b1', name: 'Hydreigon Mega Absol ex', icons: ['hydreigon'] };
const B = { id: 'lugia-ex-c2', name: 'Lugia ex', icons: ['lugia'] };
const listA = { pokemon: [{ name: 'Mega Absol ex', set: 'B1', number: '1', count: 1 }, { name: 'Hydreigon', set: 'B1', number: '2', count: 2 }], trainer: [{ name: 'Copycat', set: 'B1', number: '225', count: 2 }] };
const info = { id: 't1', name: 'Cup', date: '2026-01-02T10:00:00.000Z' };

test('variants are grouped by lead Pokémon', () => {
  const fam = (id, name, ...mons) => family({ id, name }, mons.map((n) => ({ name: n }))).id;
  assert.equal(fam(A.id, A.name, 'Mega Absol ex', 'Hydreigon'), 'hydreigon-b1');
  assert.equal(fam('mega-mewtwo-x-ex-c1-mega-diancie-ex-b3b', 'Mega Mewtwo X ex Mega Diancie ex', 'Mega Diancie ex', 'Mega Mewtwo X ex'), 'mega-mewtwo-x-ex-c1');
  assert.equal(fam('magnezone-ex-b3-magnezone-b1a', 'Magnezone ex Magnezone', 'Magnezone', 'Magnezone ex'), 'magnezone-ex-b3');
});

test('byes and double losses are skipped, ties count, mirrors stay off list records', () => {
  const st = [{ player: 'p', name: 'P', placing: 1, deck: A, decklist: listA }, { player: 'q', name: 'Q', placing: 2, deck: B }, { player: 'r', name: 'R', placing: 3, deck: A }];
  const { head, body } = compact(info, st, [
    { player1: 'p', winner: 'p' }, { player1: 'p', player2: 'q', winner: -1 },
    { player1: 'q', player2: 'p', winner: 'p' }, { player1: 'p', player2: 'q', winner: 0 }, { player1: 'p', player2: 'r', winner: 'r' },
  ]);
  assert.deepEqual(head.mu, [[0, 1, 1, 0, 1], [0, 0, 0, 1, 0]]);
  assert.deepEqual(body.lists[0].slice(2, 5), [1, 0, 1]);
});

test('dual-deck events count each game for the deck that played it', () => {
  const two = (player) => ({ player, name: player, placing: 1, decks: { 1: A, 2: B }, decklists: { 1: listA } });
  const { head } = compact(info, [two('p'), two('q')], [{ player1: 'p', player2: 'q', winner: 'p', games: { 1: { p1deck: '1', p2deck: '2', winner: 'p' }, 2: { p1deck: '2', p2deck: '1', winner: 'p' } } }]);
  assert.deepEqual(head.mu, [[0, 1, 1, 1, 0]]);
  assert.deepEqual(head.count, [2, 2]);
});

test('storage round trip, filters and deck report', (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-insider-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  const st = [{ player: 'p', name: 'P', placing: 1, deck: A, decklist: listA }, { player: 'q', name: 'Q', placing: 2, deck: B }];
  new Store(dir).save(compact(info, st, [{ player1: 'q', player2: 'p', winner: 'p' }]), true);
  const store = new Store(dir), set = { code: 'X', start: '2026-01-01', end: null };
  assert.equal(store.meta(set).tournaments, 1);
  assert.equal(store.meta(set, { min: 32 }).tournaments, 0);
  assert.equal(store.meta({ ...set, end: '2026-01-02' }).tournaments, 0);
  const d = store.deck(set, {}, [A.id]);
  assert.deepEqual([d.total.w, d.cards.length, d.finishes[0].who], [1, 3, 'P']);
  const hydreigon = d.builds[0].cards.find((c) => c[1] === 'Hydreigon');
  assert.equal(hydreigon[0], 2);
  assert.ok(hydreigon[2] && hydreigon[3], 'has the set and number its picture needs');
});

test('set list and rate-limit header are parsed', () => {
  const sets = parseSets('<option data-set="C2" selected>C2 - New</option><option data-set="C1">C1 - Old &amp; Good</option>', '<a href="/cards/C2">16 Dec 26</a><a href="/cards/C1">29 Oct 26</a>');
  assert.deepEqual(sets, [{ code: 'C2', name: 'New', start: '2026-12-16', end: null }, { code: 'C1', name: 'Old & Good', start: '2026-10-29', end: '2026-12-16' }]);
  assert.deepEqual(parseRateLimit('"50-in-5min"; r=44; t=254'), { remaining: 44, reset: 254 });
});

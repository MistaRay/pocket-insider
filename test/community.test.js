import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { Community } from '../lib/community.js';
import { FilePosts, RedisPosts } from '../lib/posts.js';
import { Admin } from '../lib/admin.js';
import { createApi } from '../lib/routes.js';
import { parseCards } from '../lib/cards.js';
import { compact } from '../lib/compact.js';
import { Store } from '../lib/store.js';
import { checkDeck } from '../public/rules.js';

const temp = (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pocket-insider-'));
  t.after(() => fs.rmSync(dir, { recursive: true }));
  return dir;
};
const catalogue = [['A1', '1', 'Mew', '0', 'P'], ...Array.from({ length: 12 }, (_, i) => ['T1', String(i), `Item ${i}`, 'I', ''])];
const legal = [['A1', '1', 2], ...Array.from({ length: 9 }, (_, i) => ['T1', String(i), 2])];
const make = (t) => new Community(new FilePosts(temp(t)), { read: () => catalogue });

test('deck rules: 20 cards, 2 copies per name across prints, a Basic', () => {
  const c = (n, name, kind = 'I', set = 'X') => [set, name, name, kind, '', n];
  const fill = Array.from({ length: 9 }, (_, i) => c(2, 'i' + i));
  assert.deepEqual(checkDeck([c(2, 'Mew', '0'), ...fill]), []);
  assert.match(checkDeck([c(2, 'Mew', '1'), ...fill])[0], /Basic/);
  assert.match(checkDeck([c(2, 'Mew', '0'), c(1, 'Mew', '0', 'Y'), ...fill])[0], /Only 2 copies of Mew/);
  assert.match(checkDeck([c(1, 'Mew', '0'), ...fill])[0], /Add 1 more card/);
});

test('sharing keeps the owner key secret and only the owner can delete', async (t) => {
  const c = make(t);
  const a = await c.create({ title: ' <b>Hi</b>\u202e ', message: 'one\n\n\n\ntwo', cards: legal, energy: 'PPX' }, 'ip');
  const b = await c.create({ title: 'Second', cards: legal }, 'ip');
  const { posts, total } = await c.list();
  assert.equal(total, 2);
  const first = posts.find((p) => p.id === a.id);
  assert.deepEqual([first.title, first.message, first.energy, first.key], ['<b>Hi</b>', 'one\n\ntwo', 'P', undefined]);
  assert.equal(first.cards[0][2], 'Mew');
  assert.equal(await c.remove(a.id, b.key), false);
  assert.equal(await c.remove(a.id, undefined), false);
  assert.equal(await c.remove('../../index', b.key), false);
  assert.equal(await c.remove(a.id, a.key), true);
  assert.equal(await c.remove(b.id, b.key), true);
  assert.equal((await c.list()).total, 0);
});

test('bad decks are refused', async (t) => {
  const c = make(t);
  const bad = (input, why) => assert.rejects(c.create(input, 'ip'), why);
  await bad(null, /title/);
  await bad({ title: 'x' }, /not valid/);
  await bad({ title: 'x', cards: [null] }, /could not be found/);
  await bad({ title: 'x', cards: [['ZZ', '9', 2], ...legal.slice(1)] }, /could not be found/);
  await bad({ title: 'x', cards: [['A1', '1', 1.5], ...legal.slice(1)] }, /copies/);
  await bad({ title: 'x', cards: [['A1', '1', 1], ['A1', '1', 1], ...legal.slice(1)] }, /could not be found/);
  await bad({ title: 'x', cards: legal.slice(1) }, /Add 2 more/);
});

test('five posts an hour per visitor, and paging', async (t) => {
  const c = make(t);
  for (let ip = 0; ip < 3; ip++) for (let i = 0; i < 5; i++) await c.create({ title: `${ip}-${i}`, cards: legal }, ip);
  await assert.rejects(c.create({ title: 'x', cards: legal }, 0), /an hour/);
  const one = await c.list(), two = await c.list(one.posts.at(-1).id);
  assert.deepEqual([one.posts.length, one.more, two.posts.length, two.more], [12, true, 3, false]);
});

test('card list rows are parsed', () => {
  const row = (name, type) => `<tr data-hover="x"><td><a href="/cards/en/C2/7"></a></td><td>7</td><td><a>${name}</a></td><td><span>${type}</td></tr>`;
  assert.deepEqual(parseCards(row('Mew', 'P</span> Basic') + row('Duo', 'R P</span> Stage 2') + row('Professor&#039;s Research', '</span>Supporter')),
    [['C2', '7', 'Mew', '0', 'P'], ['C2', '7', 'Duo', '2', 'RP'], ['C2', '7', "Professor's Research", 'U', '']]);
});

test('off-meta finds decks with rare cards and leaves out popular ones', (t) => {
  const store = new Store(temp(t));
  const list = (mon) => ({ pokemon: [{ name: mon, set: 'S', number: mon, count: 2 }], trainer: [{ name: 'Ball', set: 'S', number: '0', count: 2 }] });
  const st = Array.from({ length: 500 }, (_, i) => { const n = i < 4 ? 'Wurmple' : 'Pikachu'; return { player: 'p' + i, name: 'P', placing: i + 1, deck: { id: n.toLowerCase() + '-s1', name: n, icons: [] }, decklist: list(n) }; });
  store.save(compact({ id: 't', name: 'T', date: '2026-01-02T00:00:00Z' }, st, []), true);
  const { decks } = store.offMeta({ code: 'X', start: '2026-01-01', end: null }, {});
  assert.deepEqual(decks.map((d) => [d.id, d.odd, d.signature.map((c) => c.name)]), [['wurmple-s1', 2, ['Wurmple']]]);
});

/** Just enough of Upstash's web API to run the real commands against. */
async function fakeRedis(t) {
  const kv = new Map(), z = new Set(), seen = [];
  const run = ([cmd, ...a]) => {
    seen.push(cmd);
    if (cmd === 'ZCARD') return z.size;
    if (cmd === 'ZADD') return z.add(a[2]) && 1;
    if (cmd === 'ZREM') return +z.delete(a[1]);
    if (cmd === 'ZRANGE') { assert.deepEqual(a.slice(2, 6), ['-', 'BYLEX', 'REV', 'LIMIT']); return [...z].sort().reverse().filter((id) => a[1] === '+' || id < a[1].slice(1)).slice(0, +a[7]); }
    if (cmd === 'SET') return kv.set(a[0], a[1]) && 'OK';
    if (cmd === 'GET') return kv.get(a[0]) ?? null;
    if (cmd === 'MGET') return a.map((k) => kv.get(k) ?? null);
    if (cmd === 'DEL') return +kv.delete(a[0]);
    if (cmd === 'INCR') { kv.set(a[0], (kv.get(a[0]) || 0) + 1); return kv.get(a[0]); }
    if (cmd === 'EXPIRE') return 1;
    if (cmd === 'EXISTS') return +kv.has(a[0]);
    throw new Error(cmd);
  };
  const server = http.createServer(async (req, res) => {
    assert.equal(req.headers.authorization, 'Bearer tok');
    let s = '';
    for await (const c of req) s += c;
    res.end(JSON.stringify(JSON.parse(s).map((c) => ({ result: run(c) }))));
  });
  await new Promise((r) => server.listen(0, r));
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  return { url: `http://localhost:${server.address().port}`, kv };
}

test('community decks work the same in Redis', async (t) => {
  const { url, kv } = await fakeRedis(t);
  const c = new Community(new RedisPosts(url, 'tok'), { read: () => catalogue });
  const made = [];
  for (let ip = 0; ip < 3; ip++) for (let i = 0; i < 5; i++) { made.push(await c.create({ title: `${ip}-${i}`, cards: legal }, '1.1.1.' + ip)); await new Promise((r) => setTimeout(r, 2)); }
  await assert.rejects(c.create({ title: 'x', cards: legal }, '1.1.1.0'), /an hour/);
  const one = await c.list(), two = await c.list(one.posts.at(-1).id);
  assert.deepEqual([one.total, one.posts.length, one.more, two.posts.length, two.more], [15, 12, true, 3, false]);
  assert.equal(one.posts[0].title, '2-4');
  assert.equal(one.posts[0].key, undefined);
  assert.equal(await c.remove(made[0].id, made[1].key), false);
  assert.equal(await c.remove(made[0].id, made[0].key), true);
  assert.equal((await c.list()).total, 14);
  assert.ok(![...kv.keys()].some((k) => k.includes('1.1.1.')), 'addresses are not stored');
});

test('hosted API: read-only files, no downloads, no cross-site posts', async (t) => {
  const dir = temp(t);
  const st = ['p', 'q'].map((player, i) => ({ player, name: player, placing: i + 1, deck: { id: player + '-s1', name: player, icons: [] } }));
  new Store(dir).save(compact({ id: 't', name: 'T', date: '2026-01-02T00:00:00Z' }, st, [{ player1: 'p', player2: 'q', winner: 'p' }]), true);
  fs.rmSync(path.join(dir, 'cache'), { recursive: true });
  const sets = [{ code: 'X', start: '2026-01-01', end: null }, { code: 'OLD', start: '2025-01-01', end: '2025-02-01' }];
  const api = createApi({ store: new Store(dir, { readOnly: true }), sets: () => sets, cards: { ready: false }, community: null, visitor: () => 'v', shared: 's-maxage=60' });
  const server = http.createServer(api);
  await new Promise((r) => server.listen(0, r));
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const base = `http://localhost:${server.address().port}`;
  const meta = await fetch(base + '/api/meta?set=X');
  assert.equal(meta.headers.get('cache-control'), 's-maxage=60');
  assert.equal((await meta.json()).tournaments, 1);
  assert.deepEqual((await (await fetch(base + '/api/sets')).json()).map((s) => s.code), ['X']);
  assert.equal((await fetch(base + '/api/sync?set=X', { method: 'POST', headers: { origin: base } })).status, 404);
  assert.equal((await fetch(base + '/api/community', { method: 'POST' })).status, 403);
  assert.equal((await fetch(base + '/api/community')).status, 503);
  assert.equal(fs.existsSync(path.join(dir, 'cache')), false);
});

for (const kind of ['files', 'Redis']) test(`admin with ${kind}: sign-in, deleting, pausing and limits`, async (t) => {
  const redis = kind === 'Redis' && await fakeRedis(t);
  const posts = redis ? new RedisPosts(redis.url, 'tok') : new FilePosts(temp(t));
  const community = new Community(posts, { read: () => catalogue });
  let who = 'owner';
  const admin = new Admin('secret-word', posts, { secure: true });
  const server = http.createServer(createApi({ sets: () => [], community, admin, visitor: () => who }));
  await new Promise((r) => server.listen(0, r));
  t.after(() => { server.closeAllConnections?.(); server.close(); });
  const base = `http://localhost:${server.address().port}`;
  const call = (path, body, headers = {}) => fetch(base + path, body ? { method: 'POST', body: JSON.stringify(body), headers: { origin: base, ...headers } } : { headers });
  const ids = [];
  for (let i = 0; i < 3; i++) ids.push((await community.create({ title: 'd' + i, cards: legal }, 'v')).id);

  // Nothing works without signing in, or with a made-up or expired cookie.
  for (const cookie of ['', 'admin=9999999999999.forged', 'admin=1.x']) {
    assert.equal((await call('/api/admin/decks', null, { cookie })).status, 401);
    assert.equal((await call('/api/admin/delete', { ids }, { cookie })).status, 401);
    assert.equal((await call('/api/admin/pause', { paused: true }, { cookie })).status, 401);
  }
  assert.equal((await community.list()).total, 3);
  assert.equal((await fetch(base + '/api/community/' + ids[0], { method: 'DELETE', headers: { origin: base, 'x-delete-key': 'secret-word' } })).status, 403, 'the password is no delete key');

  assert.equal((await call('/api/admin/sign-in', { password: 'nope' })).status, 401);
  assert.equal((await call('/api/admin/sign-in', { password: 'secret-word' }, { origin: 'https://evil.example' })).status, 403);
  const ok = await call('/api/admin/sign-in', { password: 'secret-word' });
  const set = ok.headers.get('set-cookie');
  assert.match(set, /HttpOnly; SameSite=Strict; Secure/);
  assert.ok(!set.includes('secret-word'));
  const cookie = set.split(';')[0], me = { cookie };

  const list = await (await call('/api/admin/decks', null, me)).json();
  assert.equal(list.total, 3);
  assert.equal(list.posts[0].key, undefined);
  assert.equal((await call('/api/admin/delete', { ids: ['../x'] }, me)).status, 400);
  assert.equal((await call('/api/admin/delete', { ids: ids.slice(0, 2) }, me)).status, 200);
  assert.deepEqual((await community.list()).posts.map((p) => p.id), [ids[2]]);

  await call('/api/admin/pause', { paused: true }, me);
  assert.equal((await community.list()).paused, true);
  await assert.rejects(community.create({ title: 'x', cards: legal }, 'v'), /paused/);
  await call('/api/admin/pause', { paused: false }, me);
  await community.create({ title: 'x', cards: legal }, 'v');

  // A new password ends old sessions.
  assert.equal(new Admin('changed', posts).check({ headers: { cookie } }), false);

  // Guessing is cut off, even with the right password, and only for that visitor.
  who = 'guesser';
  for (let i = 0; i < 10; i++) assert.equal((await call('/api/admin/sign-in', { password: 'g' + i })).status, 401);
  assert.equal((await call('/api/admin/sign-in', { password: 'secret-word' })).status, 400);
  who = 'owner';
  assert.equal((await call('/api/admin/sign-in', { password: 'secret-word' })).status, 200);
});

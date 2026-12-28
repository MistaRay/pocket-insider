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

test('sharing cleans up what visitors type, and only valid ids can be erased', async (t) => {
  const c = make(t);
  const a = await c.create({ title: ' <b>Hi</b>\u202e ', message: 'one\n\n\n\ntwo', cards: legal, energy: 'PPX' }, 'ip');
  const b = await c.create({ title: 'Second', cards: legal }, 'ip');
  const { posts, total } = await c.list();
  assert.equal(total, 2);
  const first = posts.find((p) => p.id === a.id);
  assert.deepEqual([first.title, first.message, first.energy], ['<b>Hi</b>', 'one\n\ntwo', 'P']);
  assert.deepEqual(Object.keys(a), ['id'], 'visitors get nothing they could delete with');
  assert.equal(first.cards[0][2], 'Mew');
  await assert.rejects(c.erase(['../../index']), /Pick up to/);
  await assert.rejects(c.erase([]), /Pick up to/);
  await c.erase([a.id, b.id]);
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
  const kv = new Map();
  const at = (key, make) => { if (!kv.has(key)) kv.set(key, make); return kv.get(key); };
  const z = (key) => at(key, new Map()), hash = z, set = (key) => at(key, new Set());
  const run = ([cmd, ...a]) => {
    assert.ok(a.every((x) => typeof x === 'string'), 'only text is sent');
    if (cmd === 'ZCARD') return z(a[0]).size;
    if (cmd === 'ZADD') return z(a[0]).set(a[2], +a[1]) && 1;
    if (cmd === 'ZREM') return +z(a[0]).delete(a[1]);
    if (cmd === 'ZSCORE') return z(a[0]).has(a[1]) ? String(z(a[0]).get(a[1])) : null;
    if (cmd === 'ZMSCORE') return a.slice(1).map((m) => (z(a[0]).has(m) ? String(z(a[0]).get(m)) : null));
    if (cmd === 'ZINCRBY') return String(z(a[0]).set(a[2], (z(a[0]).get(a[2]) || 0) + +a[1]).get(a[2]));
    if (cmd === 'ZUNIONSTORE') { const sum = new Map(); for (const k of a.slice(2)) for (const [m, n] of z(k)) sum.set(m, (sum.get(m) || 0) + n); kv.set(a[0], sum); return sum.size; }
    if (cmd === 'ZRANGE' && a[3] === 'REV') return [...z(a[0])].sort((x, y) => y[1] - x[1] || (x[0] < y[0] ? 1 : -1)).map((e) => e[0]).slice(+a[1], +a[2] + 1);
    if (cmd === 'ZRANGE') { assert.deepEqual(a.slice(2, 6), ['-', 'BYLEX', 'REV', 'LIMIT']); return [...z(a[0]).keys()].sort().reverse().filter((id) => a[1] === '+' || id < a[1].slice(1)).slice(0, +a[7]); }
    if (cmd === 'HSET') { const isNew = !hash(a[0]).has(a[1]); hash(a[0]).set(a[1], a[2]); return +isNew; }
    if (cmd === 'HGET') return hash(a[0]).get(a[1]) ?? null;
    if (cmd === 'HMGET') return a.slice(1).map((f) => hash(a[0]).get(f) ?? null);
    if (cmd === 'HVALS') return [...hash(a[0]).values()];
    if (cmd === 'HGETALL') return [...hash(a[0])].flat();
    if (cmd === 'HDEL') return a.slice(1).filter((f) => hash(a[0]).delete(f)).length;
    if (cmd === 'HINCRBY') return +hash(a[0]).set(a[1], String((+hash(a[0]).get(a[1]) || 0) + +a[2])).get(a[1]);
    if (cmd === 'SADD') { const isNew = !set(a[0]).has(a[1]); set(a[0]).add(a[1]); return +isNew; }
    if (cmd === 'SREM') return +set(a[0]).delete(a[1]);
    if (cmd === 'SET') return kv.set(a[0], a[1]) && 'OK';
    if (cmd === 'GET') return kv.get(a[0]) ?? null;
    if (cmd === 'MGET') return a.map((k) => kv.get(k) ?? null);
    if (cmd === 'DEL') return a.filter((k) => kv.delete(k)).length;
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
  await c.erase([made[0].id]);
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
    assert.equal((await call('/api/admin/reports', null, { cookie })).status, 401);
    for (const action of ['comment', 'delete-comment', 'keep-comment', 'lock']) assert.equal((await call('/api/admin/' + action, { deck: ids[0], id: ids[0], text: 'x', locked: true }, { cookie })).status, 401);
  }
  assert.equal((await community.list()).total, 3);
  assert.equal((await fetch(base + '/api/community/' + ids[0], { method: 'DELETE', headers: { origin: base, 'x-delete-key': 'secret-word' } })).status, 404, 'visitors cannot delete');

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

  // Comments over the web: visitors never get the editor badge, the admin does.
  assert.equal((await call('/api/community/comment', { deck: ids[2], text: 'hi', editor: true }, me)).status, 201);
  assert.equal((await call('/api/admin/comment', { deck: ids[2], text: 'hello' }, me)).status, 201);
  assert.equal((await call('/api/community/vote', { deck: ids[2], on: true })).status, 200);
  const talk = await (await call('/api/community/deck?id=' + ids[2])).json();
  assert.deepEqual([talk.post.votes, talk.comments.map((c) => c.editor)], [1, [undefined, true]]);
  assert.equal((await call('/api/community/report', { deck: ids[2], id: talk.comments[0].id })).status, 200);
  assert.equal((await (await call('/api/admin/reports', null, me)).json()).reports.length, 1);
  assert.equal((await call('/api/admin/delete-comment', { deck: ids[2], id: talk.comments[0].id }, me)).status, 200);
  assert.equal((await call('/api/admin/lock', { deck: ids[2], locked: true }, me)).status, 200);
  assert.equal((await call('/api/community/comment', { deck: ids[2], text: 'late' })).status, 400);
  assert.equal((await call('/api/community/comment', { deck: ids[2], text: 'x' }, { origin: 'https://evil.example' })).status, 403);
  assert.equal((await call('/api/community/deck?id=nope')).status, 404);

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

for (const kind of ['files', 'Redis']) test(`discussions with ${kind}: replies, votes, reports and moderation`, async (t) => {
  const redis = kind === 'Redis' && await fakeRedis(t);
  const posts = redis ? new RedisPosts(redis.url, 'tok') : new FilePosts(temp(t));
  const c = new Community(posts, { read: () => catalogue });
  const wait = () => new Promise((r) => setTimeout(r, 2));
  const deck = (await c.create({ title: 'One', cards: legal }, 'a')).id; await wait();
  const other = (await c.create({ title: 'Two', cards: legal }, 'a')).id;
  const say = async (text, more = {}, who = 'a', editor) => { await wait(); return (await c.comment({ deck, text, name: 'Ann', ...more }, who, editor)).id; };

  const first = await say(' <b>Hi</b>\u202e ');
  const answer = await say('Hello', { parent: first }, 'b');
  const deeper = await say('Again', { parent: answer });
  const boss = await say('Welcome', { name: 'ignored' }, 'owner', true);
  let seen = await c.read(deck);
  assert.deepEqual(seen.comments.map((x) => [x.id, x.parent, x.text, x.editor]), [[first, null, '<b>Hi</b>', undefined], [answer, first, 'Hello', undefined], [deeper, first, 'Again', undefined], [boss, null, 'Welcome', true]]);
  assert.equal((await c.list()).posts.find((p) => p.id === deck).comments, 4);

  await assert.rejects(say('  '), /Write something/);
  for (const name of ['Editor', ' ADMIN ', 'Ｅditor', 'The Editor', 'e.d.i.t.o.r']) await assert.rejects(say('x', { name }), /reserved/);
  assert.ok(await say('fine', { name: 'Modesto' }));
  await assert.rejects(say('x', { parent: '0'.repeat(17) }), /was removed/);
  await assert.rejects(say('x', { deck: '../../index' }), /no longer here/);
  await assert.rejects(say('x', { deck: { length: 17 } }), /no longer here/);
  assert.equal(await c.read('../../index'), null);

  // One vote each, which can be taken back.
  for (const who of ['a', 'a', 'b', 'c']) { await c.vote({ deck, on: true }, who); await c.vote({ deck, id: first, on: true }, who); }
  assert.deepEqual([await c.vote({ deck, on: false }, 'c'), await c.vote({ deck, on: false }, 'never voted'), await c.vote({ deck, id: first, on: true }, 'a')], [{ votes: 2 }, { votes: 2 }, { votes: 3 }]);
  seen = await c.read(deck);
  assert.deepEqual([seen.post.votes, seen.comments[0].votes, seen.comments[1].votes], [2, 3, 0]);
  await assert.rejects(c.vote({ deck, id: '0'.repeat(17), on: true }, 'a'), /no longer here/);
  assert.deepEqual((await c.list()).posts.map((p) => p.id), [other, deck]);
  assert.deepEqual((await c.list(null, true)).posts.map((p) => [p.id, p.votes]), [[deck, 2], [other, 0]]);
  assert.deepEqual((await c.list(null, true, 1)).posts.map((p) => p.id), [other]);

  // Three different visitors hide a comment, text and all. One visitor can't.
  for (let i = 0; i < 4; i++) await c.report({ deck, id: answer }, 'a');
  assert.equal((await c.read(deck)).comments[1].text, 'Hello');
  await c.report({ deck, id: answer }, 'b'); await c.report({ deck, id: answer }, 'c');
  assert.deepEqual((await c.read(deck)).comments[1], { id: answer, parent: first, date: seen.comments[1].date, votes: 0, hidden: true });
  assert.deepEqual((await c.reports()).map((r) => [r.id, r.reports, r.text, r.title, r.hidden]), [[answer, 3, 'Hello', 'One', true]]);
  await c.keep(deck, answer);
  for (const who of ['d', 'e', 'f']) { await c.report({ deck, id: answer }, who); await c.report({ deck, id: boss }, who); }
  assert.equal((await c.read(deck)).comments[1].text, 'Hello');
  assert.deepEqual(await c.reports(), []);

  // Removing a comment keeps its answers; removing an answer takes it away.
  await c.report({ deck, id: first }, 'd');
  await c.eraseComment(deck, first); await c.eraseComment(deck, deeper);
  seen = await c.read(deck);
  assert.deepEqual([seen.comments[0].removed, seen.comments[0].text, seen.comments.length, seen.post.comments], [true, undefined, 4, 3]);
  assert.equal((await c.list()).posts.find((p) => p.id === deck).comments, 3);
  await assert.rejects(c.eraseComment(deck, first), /no longer here/);
  await assert.rejects(say('x', { parent: first }), /was removed/);
  assert.deepEqual(await c.reports(), []);

  await c.lock(deck, true);
  await assert.rejects(say('x'), /locked/);
  assert.ok(await say('Locked by me', {}, 'owner', true));
  assert.equal((await c.read(deck)).locked, true);
  await c.lock(deck, false);
  await posts.setPaused(true, 'paused-comments');
  await assert.rejects(say('x'), /paused/);
  assert.equal(await posts.isPaused(), false, 'sharing decks is paused separately');
  await posts.setPaused(false, 'paused-comments');

  for (let i = 0; i < 15; i++) await say('n' + i, {}, 'busy');
  await assert.rejects(say('x', {}, 'busy'), /an hour/);

  // Deleting a deck takes its discussion with it.
  await c.report({ deck, id: boss }, 'z'); await c.report({ deck, id: (await c.read(deck)).comments.at(-1).id }, 'z');
  await c.erase([deck]);
  assert.equal(await c.read(deck), null);
  assert.deepEqual(await c.reports(), []);
  assert.deepEqual((await c.list(null, true)).posts.map((p) => p.id), [other]);
  if (redis) assert.ok(![...redis.kv].some(([k, v]) => (k.includes(deck) && v.size !== 0) || (v.size && [...v.keys()].some((m) => m.includes(deck)))), 'nothing is left behind');
});

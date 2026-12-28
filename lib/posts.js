// Where community decks are kept: files on your own computer, Redis when hosted.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/** Ids sort by time, so "newest first" is just reverse order. */
export class FilePosts {
  constructor(dir) {
    this.dir = path.join(dir, 'community');
    this.hits = new Map();
    fs.mkdirSync(path.join(this.dir, 'talk'), { recursive: true });
  }
  #file(id) { return path.join(this.dir, id + '.json'); }
  async count() { return fs.readdirSync(this.dir).filter((f) => f.endsWith('.json')).length; }
  async page(before, n) {
    const ids = fs.readdirSync(this.dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).filter((id) => !before || id < before).sort().reverse();
    return ids.slice(0, n).map((id) => JSON.parse(fs.readFileSync(this.#file(id), 'utf8')));
  }
  async get(id) { try { return JSON.parse(fs.readFileSync(this.#file(id), 'utf8')); } catch { return null; } }
  async put(post) {
    fs.writeFileSync(this.#file(post.id) + '.tmp', JSON.stringify(post));
    fs.renameSync(this.#file(post.id) + '.tmp', this.#file(post.id));
  }
  async del(id) { fs.rmSync(this.#file(id), { force: true }); fs.rmSync(this.#talk(id), { force: true }); }
  /** what = 'paused' for new decks, 'paused-comments' for comments. */
  async isPaused(what = 'paused') { return fs.existsSync(path.join(this.dir, what)); }
  async setPaused(on, what = 'paused') { on ? fs.writeFileSync(path.join(this.dir, what), '') : fs.rmSync(path.join(this.dir, what), { force: true }); }

  // Each deck's discussion is one file: comments, who voted or reported, and whether it is locked.
  #talk(id) { return path.join(this.dir, 'talk', id + '.json'); }
  #read(id) { try { return JSON.parse(fs.readFileSync(this.#talk(id), 'utf8')); } catch { return { comments: {}, marks: { votes: {}, reports: {} }, locked: false }; } }
  #change(id, edit) {
    const t = this.#read(id), result = edit(t);
    fs.writeFileSync(this.#talk(id) + '.tmp', JSON.stringify(t));
    fs.renameSync(this.#talk(id) + '.tmp', this.#talk(id));
    return result;
  }
  async counts(ids) {
    return ids.map((id) => { const t = this.#read(id); return { votes: t.marks.votes.deck?.length || 0, comments: Object.values(t.comments).filter((c) => !c.removed).length }; });
  }
  async top(from, n) {
    const ids = fs.readdirSync(this.dir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort().reverse();
    const votes = new Map(ids.map((id) => [id, this.#read(id).marks.votes.deck?.length || 0]));
    return ids.sort((a, b) => votes.get(b) - votes.get(a)).slice(from, from + n).map((id) => JSON.parse(fs.readFileSync(this.#file(id), 'utf8')));
  }
  async thread(deck) {
    const t = this.#read(deck), tally = (of) => Object.fromEntries(Object.entries(of).map(([k, v]) => [k, v.length]));
    return { comments: Object.values(t.comments), votes: tally(t.marks.votes), reports: tally(t.marks.reports), locked: t.locked };
  }
  async comment(deck, id) { return this.#read(deck).comments[id] || null; }
  async putComment(deck, c) { this.#change(deck, (t) => { t.comments[c.id] = c; }); }
  async delComment(deck, id) { this.#change(deck, (t) => { delete t.comments[id]; delete t.marks.reports[id]; }); }
  async setLocked(deck, on) { this.#change(deck, (t) => { t.locked = on; }); }
  /** Adds or takes back one visitor's vote or report, and returns the new total. */
  async mark(kind, deck, target, visitor, on) {
    return this.#change(deck, (t) => { const who = new Set(t.marks[kind][target]); on ? who.add(visitor) : who.delete(visitor); t.marks[kind][target] = [...who]; return who.size; });
  }
  async reported() {
    return fs.readdirSync(path.join(this.dir, 'talk')).filter((f) => f.endsWith('.json')).flatMap((f) => {
      const deck = f.slice(0, -5);
      return Object.entries(this.#read(deck).marks.reports).map(([id, who]) => ({ deck, id, reports: who.length }));
    });
  }
  async clearReports(deck, id) { this.#change(deck, (t) => { delete t.marks.reports[id]; }); }
  /** Counts a visitor's posts this hour, including this one. */
  async hit(visitor) {
    const hour = Math.floor(Date.now() / 36e5);
    if (this.hour !== hour) { this.hour = hour; this.hits.clear(); }
    this.hits.set(visitor, (this.hits.get(visitor) || 0) + 1);
    return this.hits.get(visitor);
  }
}

/** Upstash Redis over its web API, so no driver is needed. */
export class RedisPosts {
  constructor(url, token) { this.url = url.replace(/\/$/, ''); this.token = token; }
  async #run(...commands) {
    const res = await fetch(this.url + '/pipeline', { method: 'POST', headers: { authorization: `Bearer ${this.token}` }, body: JSON.stringify(commands), signal: AbortSignal.timeout(8000) });
    if (!res.ok) throw new Error(`Redis answered ${res.status}`);
    return (await res.json()).map((r) => { if (r.error) throw new Error(`Redis: ${r.error}`); return r.result; });
  }
  async count() { return (await this.#run(['ZCARD', 'posts']))[0]; }
  async page(before, n) {
    const [ids] = await this.#run(['ZRANGE', 'posts', before ? `(${before}` : '+', '-', 'BYLEX', 'REV', 'LIMIT', '0', String(n)]);
    if (!ids.length) return [];
    const [posts] = await this.#run(['MGET', ...ids.map((id) => 'post:' + id)]);
    return posts.filter(Boolean).map((p) => JSON.parse(p));
  }
  async get(id) { const [p] = await this.#run(['GET', 'post:' + id]); return p && JSON.parse(p); }
  async put(post) { await this.#run(['SET', 'post:' + post.id, JSON.stringify(post)], ['ZADD', 'posts', '0', post.id]); }
  async isPaused(what = 'paused') { return (await this.#run(['EXISTS', what]))[0] === 1; }
  async setPaused(on, what = 'paused') { await this.#run(on ? ['SET', what, '1'] : ['DEL', what]); }
  async del(id) { await this.#run(['ZREM', 'posts', id], ['ZREM', 'top', id], ['HDEL', 'talk-counts', id], ['DEL', 'post:' + id, 'talk:' + id, 'thread:' + id, 'marks:' + id]); }

  // talk:<deck> holds comments, thread:<deck> their tallies and the lock, marks:<deck> who voted or reported.
  async counts(ids) {
    if (!ids.length) return [];
    const [votes, comments] = await this.#run(['ZMSCORE', 'top', ...ids], ['HMGET', 'talk-counts', ...ids]);
    return ids.map((_, i) => ({ votes: +votes[i] || 0, comments: +comments[i] || 0 }));
  }
  async top(from, n) {
    // Every deck scores 0 in "posts", so the union adds decks without votes and changes nothing else.
    const [, ids] = await this.#run(['ZUNIONSTORE', 'top', '2', 'top', 'posts'], ['ZRANGE', 'top', String(from), String(from + n - 1), 'REV']);
    if (!ids.length) return [];
    const [posts] = await this.#run(['MGET', ...ids.map((id) => 'post:' + id)]);
    return posts.filter(Boolean).map((p) => JSON.parse(p));
  }
  async thread(deck) {
    const [comments, flat, score] = await this.#run(['HVALS', 'talk:' + deck], ['HGETALL', 'thread:' + deck], ['ZSCORE', 'top', deck]);
    const t = { comments: comments.map((c) => JSON.parse(c)), votes: { deck: +score || 0 }, reports: {}, locked: false };
    for (let i = 0; i < flat.length; i += 2) {
      if (flat[i] === 'locked') t.locked = true;
      else { const [kind, id] = flat[i].split(' '); t[kind][id] = +flat[i + 1]; }
    }
    return t;
  }
  async comment(deck, id) { const [c] = await this.#run(['HGET', 'talk:' + deck, id]); return c && JSON.parse(c); }
  async putComment(deck, c) {
    const [added] = await this.#run(['HSET', 'talk:' + deck, c.id, JSON.stringify(c)]);
    if (added || c.removed) await this.#run(['HINCRBY', 'talk-counts', deck, c.removed ? '-1' : '1']);
  }
  async delComment(deck, id) {
    const [gone] = await this.#run(['HDEL', 'talk:' + deck, id], ['HDEL', 'thread:' + deck, 'votes ' + id, 'reports ' + id], ['HDEL', 'reported', deck + ' ' + id]);
    if (gone) await this.#run(['HINCRBY', 'talk-counts', deck, '-1']);
  }
  async setLocked(deck, on) { await this.#run(on ? ['HSET', 'thread:' + deck, 'locked', '1'] : ['HDEL', 'thread:' + deck, 'locked']); }
  async mark(kind, deck, target, visitor, on) {
    // The deck is part of the hash, so one visitor can't be followed from deck to deck.
    const who = crypto.createHmac('sha256', this.token).update(deck + ' ' + visitor).digest('hex').slice(0, 24);
    const [changed] = await this.#run([on ? 'SADD' : 'SREM', 'marks:' + deck, `${kind} ${target} ${who}`]);
    if (!changed) return +(await this.#run(target === 'deck' ? ['ZSCORE', 'top', deck] : ['HGET', 'thread:' + deck, `${kind} ${target}`]))[0] || 0;
    const by = on ? '1' : '-1';
    const [total] = await this.#run(target === 'deck' ? ['ZINCRBY', 'top', by, deck] : ['HINCRBY', 'thread:' + deck, `${kind} ${target}`, by], ...(kind === 'reports' ? [['HINCRBY', 'reported', deck + ' ' + target, by]] : []));
    return +total;
  }
  async reported() {
    const [flat] = await this.#run(['HGETALL', 'reported']);
    return flat.flatMap((key, i) => { const [deck, id] = i % 2 ? [] : key.split(' '); return i % 2 ? [] : [{ deck, id, reports: +flat[i + 1] }]; });
  }
  async clearReports(deck, id) { await this.#run(['HDEL', 'thread:' + deck, 'reports ' + id], ['HDEL', 'reported', deck + ' ' + id]); }
  async hit(visitor) {
    // Addresses are hashed with the token, and forgotten after an hour.
    const key = 'hits:' + Math.floor(Date.now() / 36e5) + ':' + crypto.createHmac('sha256', this.token).update(String(visitor)).digest('hex').slice(0, 24);
    return (await this.#run(['INCR', key], ['EXPIRE', key, '3600']))[0];
  }
}

// Where community decks are kept: files on your own computer, Redis when hosted.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

/** Ids sort by time, so "newest first" is just reverse order. */
export class FilePosts {
  constructor(dir) {
    this.dir = path.join(dir, 'community');
    this.hits = new Map();
    fs.mkdirSync(this.dir, { recursive: true });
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
  async del(id) { fs.rmSync(this.#file(id), { force: true }); }
  async isPaused() { return fs.existsSync(path.join(this.dir, 'paused')); }
  async setPaused(on) { on ? fs.writeFileSync(path.join(this.dir, 'paused'), '') : fs.rmSync(path.join(this.dir, 'paused'), { force: true }); }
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
  async isPaused() { return (await this.#run(['EXISTS', 'paused']))[0] === 1; }
  async setPaused(on) { await this.#run(on ? ['SET', 'paused', '1'] : ['DEL', 'paused']); }
  async del(id) { await this.#run(['ZREM', 'posts', id], ['DEL', 'post:' + id]); }
  async hit(visitor) {
    // Addresses are hashed with the token, and forgotten after an hour.
    const key = 'hits:' + Math.floor(Date.now() / 36e5) + ':' + crypto.createHmac('sha256', this.token).update(String(visitor)).digest('hex').slice(0, 24);
    return (await this.#run(['INCR', key], ['EXPIRE', key, '3600']))[0];
  }
}

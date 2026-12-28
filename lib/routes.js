// The site's API, shared by the local server and the Vercel function.
import fs from 'node:fs';
import zlib from 'node:zlib';
import { Invalid } from './community.js';

function send(res, body, status, cache, cookie) {
  res.writeHead(status, { ...(cookie && { 'set-cookie': cookie }), 'content-type': 'application/json', 'content-encoding': 'gzip', 'cache-control': cache, 'x-content-type-options': 'nosniff' });
  res.end(body);
}
const json = (res, value, status = 200, cache = 'no-store', cookie) => send(res, zlib.gzipSync(JSON.stringify(value)), status, cache, cookie);

async function readBody(req, limit = 16384) {
  const bad = () => new Invalid('The request could not be read.');
  let body;
  try { body = req.body; } catch { throw bad(); } // Vercel has already read and parsed it
  if (body !== undefined) {
    if (JSON.stringify(body).length > limit) throw new Invalid('That is too much text.');
    return body;
  }
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    if ((size += c.length) > limit) throw new Invalid('That is too much text.');
    chunks.push(c);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { throw bad(); }
}

/**
 * sync is only given on your own computer, where the page may start downloads.
 * shared = how long the host may reuse a results answer; it is emptied on every deploy.
 */
export function createApi({ store, sets, sync, cards, community, admin, visitor, shared = 'no-store' }) {
  const coverage = (set) => {
    let n = 0;
    for (const [date, , state] of Object.values(store.index)) if (state >= 0 && date >= set.start && (!set.end || date < set.end)) n++;
    return n;
  };
  const file = (res, f, cache) => (Buffer.isBuffer(f) ? send(res, f, 200, cache) : send(res, fs.readFileSync(f), 200, cache));

  async function adminRoute(req, res, action) {
    if (!community) return json(res, { error: "Community decks aren't switched on yet, so there is nothing to manage" }, 503);
    if (!admin) return json(res, { error: 'No admin password is set. Add ADMIN_KEY to the settings, then redeploy' }, 503);
    const post = req.method === 'POST';
    if (post && action === 'sign-in') {
      const cookie = await admin.signIn((await readBody(req))?.password, visitor(req), Invalid);
      return cookie ? json(res, {}, 200, 'no-store', cookie) : json(res, { error: 'Wrong password' }, 401);
    }
    if (post && action === 'sign-out') return json(res, {}, 200, 'no-store', admin.signOut());
    // Everything below needs a valid sign-in.
    if (!admin.check(req)) return json(res, { error: 'Sign in first' }, 401);
    if (req.method === 'GET' && action === 'decks') return json(res, await community.list(new URL(req.url, 'http://localhost').searchParams.get('before')));
    if (post && action === 'delete') { await community.erase((await readBody(req))?.ids); return json(res, {}); }
    if (post && action === 'pause') { const paused = (await readBody(req))?.paused === true; await community.posts.setPaused(paused); return json(res, { paused }); }
    json(res, { error: 'Not found' }, 404);
  }

  async function route(req, res) {
    const read = req.method === 'GET' || req.method === 'HEAD';
    // Refuse changes sent from other sites.
    if (!read && (req.headers.origin || '').replace(/^https?:\/\//, '') !== req.headers.host) return json(res, { error: 'Forbidden' }, 403);
    const url = new URL(req.url, 'http://localhost'), path = url.pathname;

    if (path.startsWith('/api/admin/')) return adminRoute(req, res, path.slice(11));
    if (path === '/api/status') return sync ? json(res, { ...sync.status(), canSync: true }) : json(res, { running: null, stored: 0, waitingUntil: 0, canSync: false }, 200, shared);
    if (path === '/api/sets') return json(res, sets().map((s) => ({ ...s, stored: coverage(s) })).filter((s) => sync || s.stored), 200, shared);
    if (path === '/api/cards') return cards.ready ? file(res, cards.file, sync ? 'max-age=3600' : shared) : json(res, { error: 'The card list is still downloading. Try again in a minute' }, 503);
    if (path.startsWith('/api/community') && !community) return json(res, { error: "community decks aren't switched on yet" }, 503);
    if (path === '/api/community') {
      if (req.method === 'POST') return json(res, await community.create(await readBody(req), visitor(req)), 201);
      if (read) return json(res, await community.list(url.searchParams.get('before')));
    }
    if (req.method === 'DELETE' && path.startsWith('/api/community/')) {
      const ok = await community.remove(path.slice(15), req.headers['x-delete-key']);
      return json(res, ok ? {} : { error: 'This deck can only be deleted from the browser that shared it' }, ok ? 200 : 403);
    }

    const set = sets().find((s) => s.code === url.searchParams.get('set'));
    if (!set) return json(res, { error: 'Not found' }, 404);
    // Only the choices the page offers, so the cache can't be flooded.
    const pick = (key, allowed) => { const v = +url.searchParams.get(key); return allowed.includes(v) ? v : 0; };
    const filter = { min: pick('min', [32, 64, 128]), days: pick('days', [7, 14]) };
    const key = `${set.code}-${filter.min}-${filter.days}`;
    if (read && path === '/api/meta') return file(res, store.cached('meta-' + key, () => store.meta(set, filter)), shared);
    if (read && path === '/api/offmeta') return file(res, store.cached('offmeta-' + key, () => store.offMeta(set, filter)), shared);
    if (read && path === '/api/deck') return json(res, store.deck(set, filter, url.searchParams.getAll('id')), 200, shared);
    if (sync && path === '/api/sync' && req.method === 'POST') {
      sync.request(set.code);
      return json(res, sync.status());
    }
    json(res, { error: 'Not found' }, 404);
  }

  return async (req, res) => {
    try { await route(req, res); } catch (e) {
      if (!(e instanceof Invalid)) console.error(e);
      if (res.headersSent) res.end();
      else json(res, { error: e instanceof Invalid ? e.message : 'Something went wrong on the server' }, e instanceof Invalid ? 400 : 500);
    }
  };
}

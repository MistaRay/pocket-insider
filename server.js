// Runs the site on your own computer. When hosted on Vercel, api/index.js is used instead.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { Store } from './lib/store.js';
import { Syncer } from './lib/sync.js';
import { Cards } from './lib/cards.js';
import { Community } from './lib/community.js';
import { Admin } from './lib/admin.js';
import { FilePosts } from './lib/posts.js';
import { createApi } from './lib/routes.js';

const root = path.dirname(fileURLToPath(import.meta.url));
// Private settings can go in a .env file, which git ignores.
try {
  for (const [, key, value] of fs.readFileSync(path.join(root, '.env'), 'utf8').matchAll(/^(\w+)=(.*?)\r?$/gm)) process.env[key] ??= value;
} catch { /* no .env file */ }
const PORT = +process.env.PORT || 4173;
const SYNC_SETS = +process.env.SYNC_SETS || 1; // how many recent sets to keep up to date

const dir = process.env.DATA_DIR || path.join(root, 'data');
const store = new Store(dir);
const sync = new Syncer(store);
const cards = new Cards(dir);
const posts = new FilePosts(dir);
const api = createApi({
  store, sync, cards,
  sets: () => sync.sets,
  community: new Community(posts, cards),
  admin: process.env.ADMIN_KEY ? new Admin(process.env.ADMIN_KEY, posts) : null,
  visitor: (req) => req.socket.remoteAddress,
});

const TYPES = { html: 'text/html', js: 'text/javascript', css: 'text/css', svg: 'image/svg+xml' };
const FILES = new Set(fs.readdirSync(path.join(root, 'public')));
const headers = Object.fromEntries(JSON.parse(fs.readFileSync(path.join(root, 'vercel.json'), 'utf8')).headers[0].headers.map((h) => [h.key, h.value]));

const server = http.createServer((req, res) => {
  // For this computer only: refuse other hostnames (DNS rebinding).
  if (![`localhost:${PORT}`, `127.0.0.1:${PORT}`].includes(req.headers.host)) { res.writeHead(403); return res.end(); }
  let name = req.url.split('?')[0].slice(1) || 'index.html';
  if (name === 'admin') name = 'admin.html';
  if (!FILES.has(name)) return api(req, res);
  res.writeHead(200, { ...headers, 'content-type': `${TYPES[name.split('.').pop()]}; charset=utf-8`, 'cache-control': 'no-cache' });
  fs.createReadStream(path.join(root, 'public', name)).pipe(res);
});

const address = `http://localhost:${PORT}`;
const openBrowser = () => {
  if (!process.argv.includes('--open')) return;
  const [cmd, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', address]] : [process.platform === 'darwin' ? 'open' : 'xdg-open', [address]];
  spawn(cmd, args, { stdio: 'ignore', detached: true }).on('error', () => {}).unref();
};
server.on('error', (e) => {
  if (e.code !== 'EADDRINUSE') throw e;
  console.log(`Port ${PORT} is already in use. If Pocket Insider is running, open ${address}. Otherwise set PORT to another number.`);
  process.exit(1);
});

async function update() {
  await sync.loadSets();
  cards.refresh(sync.sets[0].start).catch((e) => console.error(`Card list: ${e.message}`));
  if (!process.argv.includes('--no-sync')) sync.auto(SYNC_SETS);
}

try { await update(); } catch (e) {
  console.error(`Can't reach Limitless for the first download: ${e.message}`);
  process.exit(1);
}
setInterval(() => update().catch((e) => console.error(e.message)), 3 * 36e5).unref();
server.listen(PORT, '127.0.0.1', () => {
  console.log(`Pocket Insider is running at ${address} (Ctrl+C to stop)`);
  openBrowser();
});

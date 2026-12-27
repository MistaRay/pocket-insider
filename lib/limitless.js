// Thin client for the public Limitless API. Uses node:https rather than fetch(),
// which would load a much larger HTTP stack into memory.
import https from 'node:https';
import zlib from 'node:zlib';

const API = 'https://play.limitlesstcg.com/api';
const agent = new https.Agent({ keepAlive: true, maxSockets: 1 });
const RESERVE = 2; // requests left unused in each rate-limit window

let resumeAt = 0;
export const waitingUntil = () => (resumeAt > Date.now() ? resumeAt : 0);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function get(url) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { agent, timeout: 30000, headers: { 'accept-encoding': 'gzip', 'user-agent': 'pocket-insider/1.0' } }, (res) => {
      const body = res.headers['content-encoding'] === 'gzip' ? res.pipe(zlib.createGunzip()) : res;
      const chunks = [];
      body.on('data', (c) => chunks.push(c));
      body.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
      body.on('error', reject);
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('Limitless took too long to answer')));
    req.on('error', reject);
  });
}

/** `ratelimit: "50-in-5min"; r=44; t=254` -> { remaining: 44, reset: 254 } */
export function parseRateLimit(header) {
  const m = /r=(\d+);\s*t=(\d+)/.exec(header || '');
  return m && { remaining: +m[1], reset: +m[2] };
}

export async function api(path) {
  let failure;
  for (let attempt = 0; attempt < 4; attempt++) {
    while (waitingUntil()) await sleep(Math.min(waitingUntil() - Date.now() + 50, 5000));
    let res;
    try {
      res = await get(API + path);
    } catch (e) {
      failure = e;
      await sleep(2000 * 2 ** attempt);
      continue;
    }
    const limit = parseRateLimit(res.headers.ratelimit);
    if (limit && limit.remaining <= RESERVE) resumeAt = Date.now() + (limit.reset + 1) * 1000;
    if (res.status === 200) return JSON.parse(res.text);
    if (res.status === 404) return null;
    failure = new Error(`Limitless answered ${res.status}`);
    if (res.status === 429) resumeAt = Date.now() + ((+res.headers['retry-after'] || limit?.reset || 300) + 1) * 1000;
    else if (res.status < 500) throw failure;
    else await sleep(2000 * 2 ** attempt);
  }
  throw failure;
}

export const unescape = (s) => s.replace(/&#0?39;/g, "'").replace(/&amp;/g, '&').replace(/&quot;/g, '"');

/** Sets that define a tournament meta (from the deck page) joined with release dates (card database). */
export function parseSets(decksHtml, cardsHtml) {
  const dates = {};
  for (const m of cardsHtml.matchAll(/href="\/cards\/([\w-]+)">(\d{1,2} \w{3} \d{2})<\/a>/g)) {
    const [day, mon, yr] = m[2].split(' ');
    const month = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'].indexOf(mon.slice(0, 3)) + 1;
    if (month) dates[m[1]] = `20${yr}-${String(month).padStart(2, '0')}-${day.padStart(2, '0')}`;
  }
  const sets = [];
  for (const m of decksHtml.matchAll(/<option data-set="([\w-]+)"[^>]*>([^<]+)</g)) {
    if (dates[m[1]]) sets.push({ code: m[1], name: unescape(m[2]).replace(/^[\w-]+ - /, '').trim(), start: dates[m[1]] });
  }
  sets.sort((a, b) => (a.start < b.start ? 1 : -1)); // newest first
  sets.forEach((s, i) => { s.end = i ? sets[i - 1].start : null; });
  return sets;
}

export async function page(url) {
  const res = await get(url);
  if (res.status !== 200) throw new Error(`Limitless answered ${res.status}`);
  return res.text;
}

export async function fetchSets() {
  const sets = parseSets(await page('https://play.limitlesstcg.com/decks?game=POCKET'), await page('https://pocket.limitlesstcg.com/cards'));
  if (!sets.length) throw new Error('Could not read the set list from Limitless');
  return sets;
}

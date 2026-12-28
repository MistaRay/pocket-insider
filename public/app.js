import { rank } from './stats.js';
import { $, h, num, day, getJson, state } from './dom.js';
import { renderMeta } from './meta.js';
import { countVisit } from './visits.js';

let sets = [], request = 0, lastStatus = null, seen = null, timer, lastLoad = 0;
state.query = () => new URLSearchParams({ set: $('set').value, days: $('days').value, min: $('min').value });

// ---------- pages ----------
const PAGES = { meta: 'Meta', 'off-meta': 'Off-meta', community: 'Community', build: 'Build a deck', post: 'Community deck' };
const postId = () => /^#post\/([a-z0-9]{17})$/.exec(location.hash)?.[1];
const page = () => { const name = location.hash.slice(1); return postId() ? 'post' : name !== 'post' && Object.hasOwn(PAGES, name) ? name : 'meta'; };
const usesResults = () => page() === 'meta' || page() === 'off-meta';

function message(text) {
  $('empty').hidden = !text;
  $('empty').textContent = text;
  $('summary').hidden = $('tip-off').hidden = !!text || !usesResults() || !state.meta;
  for (const id in PAGES) $('page-' + id).hidden = id !== page() || !!text;
}

async function show() {
  const here = page();
  if (here === 'post') countVisit('/community/' + postId(), '/community/[deck]'); else countVisit(here === 'meta' ? '/' : '/' + here);
  document.title = here === 'meta' ? 'Pocket Insider' : `${PAGES[here]} · Pocket Insider`;
  for (const a of document.querySelectorAll('nav a')) {
    if (a.hash === '#' + (here === 'build' || here === 'post' ? 'community' : here)) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  }
  $('filters').hidden = $('sync').hidden = !usesResults();
  for (const el of document.querySelectorAll('.meta-only')) el.hidden = here !== 'meta';
  message('');
  try {
    if (usesResults()) { if (state.meta) await render(); } // otherwise load() draws it
    else if (here === 'community') await (await import('./community.js')).renderCommunity();
    else if (here === 'post') { const title = await (await import('./post.js')).renderPost(postId()); if (title) document.title = `${title} · Pocket Insider`; }
    else await (await import('./builder.js')).renderBuilder();
  } catch (e) {
    if (here === page()) message(`Couldn't open this page: ${e.message}.`);
  }
}
addEventListener('hashchange', () => { scrollTo(0, 0); show(); });

// ---------- results ----------
async function load(reset) {
  if (!$('set').value) return usesResults() && message('Downloading the first tournaments. Results appear here soon.');
  const mine = ++request;
  $('page-meta').classList.add('stale');
  try {
    const data = await getJson('/api/meta?' + state.query());
    if (mine !== request) return; // a newer filter change won
    state.meta = data;
    if (usesResults()) await render(reset);
  } catch (e) {
    if (mine === request && usesResults()) message(`Couldn't load the results: ${e.message}. Reload the page to try again.`);
  }
}

async function render(reset) {
  const { meta } = state;
  $('page-meta').classList.remove('stale');
  if (!meta.tournaments) {
    return message(lastStatus?.running === $('set').value ? 'Downloading the first tournaments. Results appear here as they arrive.' : 'No tournaments here yet. Try a longer period, smaller events or another set.');
  }
  if (page() === 'off-meta') {
    message('');
    $('summary').hidden = true;
    return (await import('./offmeta.js')).renderOffMeta();
  }
  state.decks = rank(meta, $('combine').checked);
  state.shown = state.decks.filter((d) => d.known && d.games >= +$('games').value).sort((a, b) => b.score - a.score);
  if (!state.shown.length) return message('No deck has enough matches yet. Lower the "Deck needs" filter.');
  message('');
  const matches = meta.mu.reduce((n, m) => n + m[2] + m[3] + m[4], 0);
  $('summary').textContent = `${num(matches)} matches from ${num(meta.tournaments)} tournaments, ${day(meta.start)} to ${day(meta.last)}. ${state.shown.length} of ${state.decks.length} decks have enough matches to rank.`;
  renderMeta(reset);
}

// ---------- downloads ----------
async function poll() {
  clearTimeout(timer);
  let st;
  try { st = await getJson('/api/status'); } catch {
    $('sync').replaceChildren('Lost contact with the server.');
    timer = setTimeout(poll, 10000);
    return;
  }
  const finished = lastStatus?.running && !st.running;
  lastStatus = st;
  const code = $('set').value;
  const start = st.canSync ? h('button', { onclick: async () => { await getJson(`/api/sync?set=${encodeURIComponent(code)}`, { method: 'POST' }); poll(); } }, sets.find((x) => x.code === code)?.stored ? 'Check for new results' : 'Download this set') : '';
  if (st.running) {
    const wait = st.waitingUntil > Date.now() ? `, waiting ${Math.ceil((st.waitingUntil - Date.now()) / 60000)} min for Limitless's rate limit` : '';
    $('sync').replaceChildren(h('span', {}, st.total ? `Downloading ${st.running}: ${st.done} of ${st.total} tournaments${wait}` : `Checking ${st.running} for new results${wait}`), st.running !== code && st.queued !== code ? start : '');
  } else {
    $('sync').replaceChildren(h('span', {}, st.error && st.canSync ? `Download stopped: ${st.error}.` : 'Up to date'), start);
  }
  // Redraw during a download, but at most every 20 s, and never under an open deck.
  if (seen !== st.stored && !$('deck').open && (seen === null || finished || !state.shown.length || Date.now() - lastLoad > 20000)) {
    seen = st.stored;
    lastLoad = Date.now();
    await loadSets();
    load();
  }
  if (!document.hidden) timer = setTimeout(poll, st.running ? 4000 : 60000);
}
document.addEventListener('visibilitychange', () => { if (!document.hidden) poll(); });

async function loadSets() {
  sets = await getJson('/api/sets');
  const current = $('set').value || sets[0]?.code;
  $('set').replaceChildren(...sets.map((x) => h('option', { value: x.code, selected: x.code === current }, `${x.name} (${x.code})${x.stored ? '' : ' – not downloaded'}`)));
}

$('filters').addEventListener('submit', (e) => e.preventDefault());
for (const id of ['set', 'days', 'min']) $(id).addEventListener('change', () => { load(true); if (id === 'set') poll(); });
for (const id of ['games', 'combine']) $(id).addEventListener('change', () => state.meta && render());

// ---------- the coin ----------
let flips = 0;
$('coin').addEventListener('click', () => {
  flips++;
  $('coin').classList.remove('flip');
  void $('coin').offsetWidth; // restarts the animation
  $('coin').classList.add('flip');
  $('flips').textContent = flips === 1 ? 'Tails.' : flips < 5 ? 'Tails again.' : `${flips} tails in a row. Just like your ranked games.`;
});

show();
loadSets().then(poll, poll);

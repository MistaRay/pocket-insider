import { rank } from './stats.js';
import { $, h, icons, pct, num, getJson, cardArt, state } from './dom.js';
import { openDeck } from './deck.js';

let request = 0, limit = 12, list = [], lists = 0;

export async function renderOffMeta() {
  const mine = ++request;
  const data = await getJson('/api/offmeta?' + state.query());
  if (mine !== request) return;
  const ranked = new Map(rank(state.meta, true).map((d) => [d.id, d]));
  // Rare cards in a proven winner make a sleeper pick, not a for-fun deck, so S and A tier stay out.
  list = data.decks.map((o) => ({ ...o, deck: ranked.get(o.id) })).filter((o) => o.deck && !'SA'.includes(o.deck.tier));
  lists = data.total;
  limit = 12;
  draw();
}

function draw() {
  const by = $('off-sort').value;
  const rows = [...list].sort(by === 'wins' ? (a, b) => b.deck.score - a.deck.score : by === 'played' ? (a, b) => b.lists - a.lists : (a, b) => b.odd - a.odd);
  if (!rows.length) return $('off-list').replaceChildren(h('p', { class: 'blank' }, 'No unusual decks here yet. Try a longer period or smaller events.'));
  $('off-list').replaceChildren(...rows.slice(0, limit).map((o) => {
    const { deck: d } = o;
    return h('article', { class: 'fun' },
      h('div', { class: 'fun-head' }, icons(d), h('h3', {}, d.name), h('button', { onclick: () => openDeck(d) }, 'See the deck')),
      h('p', { class: 'note' }, h('b', {}, `${Math.round(o.odd)} of 20 cards`), ` are rarely seen elsewhere. Played ${num(o.lists)} times, wins ${pct(d.raw, 0)} of ${num(d.games)} matches`, o.best ? `, best finish ${num(o.best[0])} of ${num(o.best[1])}.` : '.'),
      h('div', { class: 'hand' }, o.signature.slice(0, 6).map((c) => cardArt(c.set, c.number, c.name))));
  }));
  if (rows.length > limit) $('off-list').append(h('button', { class: 'wide', onclick: () => { limit += 12; draw(); } }, `Show more (${rows.length - limit} left)`));
  $('off-count').textContent = `${rows.length} decks found in ${num(lists)} decklists.`;
}
$('off-sort').addEventListener('change', () => { limit = 12; draw(); });

import { $, h, num, getJson, cardArt } from './dom.js';

export const ENERGY = { G: 'Grass', R: 'Fire', W: 'Water', L: 'Lightning', P: 'Psychic', F: 'Fighting', D: 'Darkness', M: 'Metal' };
export const energyDot = (e) => h('i', { class: 'energy e-' + e, title: ENERGY[e] });

/** Browser storage that never throws, for example in private windows. */
export const saved = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* not kept */ } },
};
// Only decides which buttons show. The server checks the real sign-in on every admin action.
export const isAdmin = () => saved.get('admin-until', 0) > Date.now();
export const when = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
export const plural = (n, word) => `${num(n)} ${word}${n === 1 ? '' : 's'}`;

export async function send(action, body) {
  try {
    return await getJson('/api/' + action, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  } catch (e) {
    if (e.message === 'Sign in first') { // the page thought we were signed in, so put it back to what visitors see
      saved.set('admin-until', 0);
      document.querySelectorAll('.admin-only').forEach((el) => el.remove());
      throw Object.assign(new Error('You are no longer signed in as admin. Sign in again at /admin'), { signedOut: true });
    }
    throw e;
  }
}
/** Runs a button's action once at a time. A problem is shown by the button's own page. */
export const once = (work, failed = (text) => alert(text)) => async (e) => {
  const button = e.currentTarget;
  button.disabled = true;
  try { await work(button); } catch (err) { failed(err.message.replace(/\.?$/, '.')); }
  button.disabled = false;
};

/** An upvote that can be taken back. id is a comment, or nothing for the deck itself. */
export function voteButton(deck, id, votes, what) {
  const key = id || deck, count = h('span', {}, num(votes));
  const mine = () => !!saved.get('voted', {})[key];
  const button = h('button', { class: 'vote', title: 'Upvote', onclick: once(async () => {
    const on = !mine();
    ({ votes } = await send('community/vote', { deck, id, on }));
    const all = saved.get('voted', {});
    if (on) all[key] = 1; else delete all[key];
    saved.set('voted', all);
    draw();
  }) }, h('span', { 'aria-hidden': 'true' }, '▲'), count);
  const draw = () => { count.textContent = num(votes); button.setAttribute('aria-pressed', mine()); button.setAttribute('aria-label', `Upvote ${what}, ${plural(votes, 'vote')}`); };
  draw();
  return button;
}

// Evolved Pokémon and ex cards make the best cover; trainers come last.
const cover = (c) => ('012'.includes(c[3]) ? 10 + +c[3] + (/ ex$/.test(c[2]) ? 5 : 0) : 0);
const art = (c) => h('span', { class: 'copy' }, cardArt(c[0], c[1], c[2]), c[5] > 1 && h('b', {}, `×${c[5]}`));
export const hand = (p, n) => h('div', { class: 'hand' }, [...p.cards].sort((a, b) => cover(b) - cover(a)).slice(0, n).map(art));
export const byline = (p) => h('p', { class: 'by' }, `${p.author || 'Anonymous'}, ${when(p.date)}`);

export const copyButton = (p) => h('button', { onclick: () => {
  const draft = saved.get('draft', null);
  if (draft?.cards?.length && !confirm('Replace the deck you are building with a copy of this one?')) return;
  saved.set('draft', { title: '', message: '', author: draft?.author || '', energy: p.energy, picked: true, cards: p.cards });
  location.hash = 'build';
} }, 'Edit a copy');
/** Only for the admin. */
export const deleteButton = (p, done) => isAdmin() && h('button', { class: 'admin-only', onclick: once(async () => {
  if (!confirm(`Delete "${p.title}" and its comments? This can't be undone.`)) return;
  await send('admin/delete', { ids: [p.id] });
  done();
}) }, 'Delete');

export async function renderCommunity() {
  const box = $('posts'), sort = $('post-sort');
  const add = async (before, from = 0) => {
    const order = sort.value;
    const { posts, more, total, paused } = await getJson('/api/community?' + new URLSearchParams(order === 'top' ? { sort: 'top', from } : before ? { before } : {}));
    if (order !== sort.value) return; // the order was changed meanwhile
    if (!from) { box.replaceChildren(); $('paused').hidden = !paused; }
    if (!total) return box.append(h('p', { class: 'blank' }, 'Nobody has shared a deck yet. Yours could be the first.'));
    box.append(...posts.map(card));
    if (more) {
      box.append(h('button', { class: 'wide', onclick: async (e) => {
        e.target.disabled = true;
        try { await add(posts[posts.length - 1].id, from + posts.length); e.target.remove(); } catch { e.target.disabled = false; e.target.textContent = "Couldn't load more. Try again"; }
      } }, 'Show more'));
    }
  };
  sort.onchange = () => add().catch((e) => box.replaceChildren(h('p', { class: 'blank' }, `Couldn't load the decks: ${e.message}.`)));
  await add();
}

function card(p) {
  const link = '#post/' + p.id;
  return h('article', { class: 'fun' },
    h('div', { class: 'fun-head' }, h('h3', {}, h('a', { href: link }, p.title)), [...p.energy].map(energyDot)),
    byline(p),
    p.message && h('p', { class: 'message short' }, p.message),
    hand(p, 5),
    h('div', { class: 'actions' },
      voteButton(p.id, undefined, p.votes, p.title),
      h('a', { class: 'button', href: link }, p.comments ? plural(p.comments, 'comment') : 'Comment'),
      copyButton(p),
      deleteButton(p, renderCommunity)));
}

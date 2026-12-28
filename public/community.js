import { $, h, num, getJson, cardArt } from './dom.js';

export const ENERGY = { G: 'Grass', R: 'Fire', W: 'Water', L: 'Lightning', P: 'Psychic', F: 'Fighting', D: 'Darkness', M: 'Metal' };
export const energyDot = (e) => h('i', { class: 'energy e-' + e, title: ENERGY[e] });

/** Browser storage that never throws, for example in private windows. */
export const saved = {
  get(key, fallback) { try { return JSON.parse(localStorage.getItem(key)) ?? fallback; } catch { return fallback; } },
  set(key, value) { try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* not kept */ } },
};
// Evolved Pokémon and ex cards make the best cover; trainers come last.
const cover = (c) => ('012'.includes(c[3]) ? 10 + +c[3] + (/ ex$/.test(c[2]) ? 5 : 0) : 0);

export async function renderCommunity() {
  const box = $('posts');
  const add = async (before) => {
    const { posts, more, total, paused } = await getJson('/api/community' + (before ? `?before=${before}` : ''));
    if (!before) { box.replaceChildren(); $('paused').hidden = !paused; }
    if (!total) return box.append(h('p', { class: 'blank' }, 'Nobody has shared a deck yet. Yours could be the first.'));
    box.append(...posts.map(post));
    if (more) {
      box.append(h('button', { class: 'wide', onclick: async (e) => {
        e.target.disabled = true;
        try { await add(posts[posts.length - 1].id); e.target.remove(); } catch { e.target.disabled = false; e.target.textContent = "Couldn't load more. Try again"; }
      } }, 'Show more'));
    }
  };
  await add();
}

function post(p) {
  // Only decides whether the button shows. The server checks the real sign-in on every delete.
  const admin = saved.get('admin-until', 0) > Date.now();
  const art = (c) => h('span', { class: 'copy' }, cardArt(c[0], c[1], c[2]), c[5] > 1 && h('b', {}, `×${c[5]}`));
  const ordered = [...p.cards].sort((a, b) => cover(b) - cover(a));
  const hand = h('div', { class: 'hand' }, ordered.slice(0, 5).map(art));
  const el = h('article', { class: 'fun' },
    h('div', { class: 'fun-head' }, h('h3', {}, p.title), [...p.energy].map(energyDot)),
    h('p', { class: 'by' }, `${p.author || 'Anonymous'}, ${new Date(p.date).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })}`),
    p.message && h('p', { class: 'message' }, p.message),
    hand,
    h('div', { class: 'actions' },
      h('button', { onclick: (e) => { const all = e.target.textContent === 'Show all cards'; hand.replaceChildren(...(all ? ordered : ordered.slice(0, 5)).map(art)); e.target.textContent = all ? 'Show fewer cards' : 'Show all cards'; } }, 'Show all cards'),
      h('button', { onclick: () => {
        const draft = saved.get('draft', null);
        if (draft?.cards?.length && !confirm('Replace the deck you are building with a copy of this one?')) return;
        saved.set('draft', { title: '', message: '', author: draft?.author || '', energy: p.energy, picked: true, cards: p.cards });
        location.hash = 'build';
      } }, 'Edit a copy'),
      admin && h('button', { onclick: async () => {
        if (!confirm(`Delete "${p.title}"? This can't be undone.`)) return;
        try {
          await getJson('/api/admin/delete', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ids: [p.id] }) });
        } catch (e) {
          if (e.message === 'Sign in first') saved.set('admin-until', 0);
          alert(`Couldn't delete the deck: ${e.message}.`);
        }
        renderCommunity();
      } }, 'Delete')));
  return el;
}

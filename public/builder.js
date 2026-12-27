import { $, h, getJson, cardArt } from './dom.js';
import { ENERGY, energyDot, saved } from './community.js';
import { checkDeck, COPIES, SIZE } from './rules.js';

const PAGE = 24;
const TYPES = { ...ENERGY, N: 'Dragon', C: 'Colorless' };
let all = null, limit = PAGE, deck = new Map(), energy = '', picked = false, ready = false, sending = false;
const id = (c) => `${c[0]}|${c[1]}`;
const copies = (name) => [...deck.values()].reduce((n, c) => n + (c[2] === name ? c[5] : 0), 0);
const total = () => [...deck.values()].reduce((n, c) => n + c[5], 0);
const plain = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/’/g, "'").toLowerCase();

export async function renderBuilder() {
  if (!all) {
    $('results').replaceChildren(h('p', { class: 'blank' }, 'Loading cards…'));
    try { all = await getJson('/api/cards'); } catch (e) { $('results').replaceChildren(h('p', { class: 'blank' }, `${e.message}.`)); return; }
  }
  if (!ready) setup();
  const draft = saved.get('draft', {});
  for (const k of ['title', 'message', 'author']) $('my-' + k).value = draft[k] || '';
  deck = new Map((draft.cards || []).map((c) => [id(c), c]));
  energy = draft.energy || '';
  picked = !!draft.picked;
  search();
  tray();
}

function setup() {
  ready = true;
  $('type').append(...Object.entries(TYPES).map(([k, v]) => h('option', { value: k }, v)));
  let wait;
  $('find').addEventListener('input', () => { clearTimeout(wait); wait = setTimeout(() => { limit = PAGE; search(); }, 120); });
  for (const k of ['kind', 'type']) $(k).addEventListener('change', () => { limit = PAGE; search(); });
  for (const k of ['title', 'message', 'author']) $('my-' + k).addEventListener('input', () => { keep(); status(); });
  $('energies').append(...Object.entries(ENERGY).map(([k, v]) => h('button', { type: 'button', 'data-e': k, onclick: () => {
    picked = true;
    energy = energy.includes(k) ? energy.replace(k, '') : energy + k;
    tray();
  } }, energyDot(k), v)));
  $('clear').addEventListener('click', () => { if (deck.size && confirm('Remove all cards from this deck?')) { deck.clear(); picked = false; tray(); search(); } });
  $('share').addEventListener('submit', share);
}

function search() {
  const words = plain($('find').value).split(/\s+/).filter(Boolean), kind = $('kind').value, type = $('type').value;
  const found = all.filter((c) => (!kind || (kind === 'P' ? '012'.includes(c[3]) : kind === c[3])) && (!type || c[4].includes(type)) && words.every((w) => plain(c[2]).includes(w)));
  $('results').replaceChildren(...found.slice(0, limit).map((c) => h('button', { type: 'button', class: 'pick', 'data-name': c[2], 'data-id': id(c), onclick: () => add(c) }, cardArt(c[0], c[1], c[2]), h('span', { class: 'cap' }, `${c[2]} `, h('small', {}, `${c[0]} ${c[1]}`)))));
  if (!found.length) $('results').append(h('p', { class: 'blank' }, 'No cards match. Check the spelling or clear a filter.'));
  if (found.length > limit) $('results').append(h('button', { type: 'button', class: 'wide', onclick: () => { limit += PAGE; search(); } }, `Show more (${found.length - limit} left)`));
  marks();
}

function add(c) {
  if (total() >= SIZE) return say(`Your deck already has ${SIZE} cards. Remove one first.`);
  if (copies(c[2]) >= COPIES) return say(`You already have ${COPIES} copies of ${c[2]}.`);
  const have = deck.get(id(c));
  deck.set(id(c), [...c.slice(0, 5), (have?.[5] || 0) + 1]);
  tray();
}
function drop(c) {
  if (c[5] > 1) deck.set(id(c), [...c.slice(0, 5), c[5] - 1]); else deck.delete(id(c));
  tray();
}

/** Shows how many copies are in the deck on each search result. */
function marks() {
  for (const el of $('results').querySelectorAll('.pick')) {
    const n = deck.get(el.dataset.id)?.[5] || 0;
    el.querySelector('.n')?.remove();
    if (n) el.append(h('b', { class: 'n' }, `×${n}`));
    el.classList.toggle('full', copies(el.dataset.name) >= COPIES);
    el.setAttribute('aria-label', `Add ${el.dataset.name}${n ? `, ${n} in deck` : ''}`);
  }
}

function tray() {
  if (!picked) { // suggest Energy from the Pokémon until the visitor chooses
    const count = {};
    for (const c of deck.values()) for (const t of c[4]) if (t in ENERGY) count[t] = (count[t] || 0) + c[5];
    energy = Object.keys(count).sort((a, b) => count[b] - count[a]).slice(0, 3).join('');
  }
  const cards = [...deck.values()].sort((a, b) => ('012'.includes(b[3]) - '012'.includes(a[3])) || a[2].localeCompare(b[2]));
  $('tray').replaceChildren(
    ...cards.flatMap((c) => Array.from({ length: c[5] }, () => h('button', { type: 'button', class: 'slot', 'aria-label': `Remove ${c[2]}`, onclick: () => drop(c) }, cardArt(c[0], c[1], c[2])))),
    ...Array.from({ length: Math.max(0, SIZE - total()) }, () => h('span', { class: 'slot' })));
  for (const b of $('energies').children) b.setAttribute('aria-pressed', energy.includes(b.dataset.e));
  $('deck-count').textContent = `${total()} of ${SIZE} cards`;
  marks(); keep(); status();
}

const fields = () => ({ title: $('my-title').value, message: $('my-message').value, author: $('my-author').value });
const keep = () => saved.set('draft', { ...fields(), energy, picked, cards: [...deck.values()] });
const say = (text) => { $('share-status').textContent = text; };
function status() {
  const problems = checkDeck([...deck.values()], energy);
  if (!fields().title.trim()) problems.push('Give your deck a title.');
  $('send').disabled = problems.length > 0 || sending;
  say(problems[0] || 'Ready to share.');
}

async function share(e) {
  e.preventDefault();
  if ($('send').disabled) return;
  sending = true;
  status();
  say('Sharing…');
  try {
    const post = await getJson('/api/community', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ ...fields(), energy, cards: [...deck.values()].map((c) => [c[0], c[1], c[5]]) }) });
    saved.set('deck-keys', { ...saved.get('deck-keys', {}), [post.id]: post.key });
    saved.set('draft', { author: fields().author });
    sending = false;
    location.hash = 'community';
  } catch (err) {
    sending = false;
    status();
    say(err.message);
  }
}

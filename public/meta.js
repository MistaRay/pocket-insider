import { rate, TIERS } from './stats.js';
import { $, h, s, icons, iconUrl, pct, num, tipped, hideTip, state } from './dom.js';
import { openDeck } from './deck.js';
import { leadStory, sideStories } from './news.js';

let sort = { key: 'score', dir: -1 }, showAll = false;

export function renderMeta(reset) {
  if (reset) showAll = false;
  front(); tierList(); scatter(); matrix(); table();
}

// ---------- details on hover ----------
const facts = (d) => `Proven win rate ${pct(d.score)}\nField-adjusted ${pct(d.adj)}\nAs played ${pct(d.raw)} over ${num(d.games)} matches\n${pct(d.share)} of decks`;

// ---------- front page ----------
const art = (d) => h('div', { class: 'photo', 'aria-hidden': 'true' }, icons(d));
function front() {
  const lead = leadStory(state.shown), d = lead.deck;
  $('front').replaceChildren(
    h('div', { class: 'lead' },
      h('div', {}, h('h2', {}, lead.title, ' ', h('mark', {}, lead.mark)), h('p', {}, lead.text), h('button', { class: 'primary', onclick: () => openDeck(d) }, 'See the deck')),
      h('div', { class: 'scoop' }, art(d), h('div', {}, h('b', {}, pct(d.score)), h('span', {}, `proven win rate over ${num(d.games)} matches`)))),
    h('div', { class: 'stories' }, sideStories(state.shown, state.decks, state.meta.dayTotals).map((story) =>
      h('button', { class: 'story', onclick: () => openDeck(story.deck) }, icons(story.deck), h('strong', {}, story.title), h('span', {}, story.text)))));
}

const NICK = { S: 'The untouchables', A: 'Holding their own', B: 'On the bubble', C: 'In trouble', D: 'Back to the lab' };
function tierList() {
  const rows = (list) => list.map((d) => h('button', { class: 'row', onclick: () => openDeck(d), ...tipped(d.name, facts(d)) }, icons(d), h('span', {}, d.name), h('b', {}, pct(d.score))));
  $('tiers').replaceChildren(...TIERS.map(([tier, , meaning]) => {
    const all = state.shown.filter((d) => d.tier === tier);
    if (!all.length) return '';
    const box = h('div', { class: 'tier' }, h('h3', {}, `${tier}: ${NICK[tier]}`), h('p', {}, meaning), rows(all.slice(0, 6)));
    if (all.length > 6) box.append(h('button', { class: 'more', onclick: (e) => e.target.replaceWith(...rows(all.slice(6))) }, `Show ${all.length - 6} more`));
    return box;
  }));
}

// ---------- scatter ----------
function scatter() {
  const { shown } = state;
  const W = Math.max(300, $('scatter').clientWidth), H = W < 600 ? 360 : 440, L = 44, R = 16, T = 16, B = 44;
  const xs = shown.map((d) => d.share), ys = shown.map((d) => d.adj);
  const x0 = Math.log(Math.min(...xs) * 0.85), x1 = Math.log(Math.max(...xs) * 1.35);
  const y0 = Math.floor((Math.min(0.49, ...ys) - 0.005) * 50) / 50, y1 = Math.ceil((Math.max(0.51, ...ys) + 0.005) * 50) / 50;
  const x = (v) => L + (Math.log(v) - x0) / (x1 - x0 || 1) * (W - L - R), y = (v) => T + (y1 - v) / (y1 - y0) * (H - T - B);
  const root = s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'group', 'aria-label': 'Decks by popularity and field-adjusted win rate. The table below lists the same values.' });
  const step = y1 - y0 > 0.24 ? 5 : 2;
  for (let v = Math.ceil(y0 * 100 / step) * step; v <= Math.round(y1 * 100); v += step) {
    root.append(s('line', { class: 'grid', x1: L, x2: W - R, y1: y(v / 100), y2: y(v / 100) }), s('text', { x: L - 8, y: y(v / 100) + 4, 'text-anchor': 'end' }, v + '%'));
  }
  for (const v of (W < 600 ? [0.1, 0.3, 1, 3, 10, 30] : [0.1, 0.2, 0.5, 1, 2, 5, 10, 20])) {
    if (Math.log(v / 100) > x0 && Math.log(v / 100) < x1) root.append(s('text', { x: x(v / 100), y: H - B + 20, 'text-anchor': 'middle' }, v + '%'));
  }
  root.append(
    s('line', { class: 'axis', x1: L, x2: W - R, y1: H - B, y2: H - B }),
    s('line', { class: 'ref', x1: L, x2: W - R, y1: y(0.5), y2: y(0.5) }),
    s('text', { x: (L + W - R) / 2, y: H - 4, 'text-anchor': 'middle' }, 'Share of all decks played (log scale)'),
  );
  // The best and the most played decks get their Pokémon as the marker, and a name wherever it fits.
  const few = W < 600, R0 = few ? 13 : 16;
  const at = (d) => [x(d.share), y(d.adj)];
  const wanted = new Set([...shown.slice(0, few ? 6 : 10), ...[...shown].sort((a, b) => b.share - a.share).slice(0, few ? 5 : 9)]);
  const faces = [];
  for (const d of wanted) {
    const [cx, cy] = at(d);
    if (d.icons[0] && !faces.some((o) => Math.hypot(at(o)[0] - cx, at(o)[1] - cy) < R0 * 1.7)) faces.push(d);
  }
  const boxes = shown.map((d) => { const r = faces.includes(d) ? R0 : 6, [cx, cy] = at(d); return [cx - r, cy - r, cx + r, cy + r]; });
  const labels = [];
  for (const d of wanted) {
    const w = d.name.length * 7.3, [cx, cy] = at(d), r = (faces.includes(d) ? R0 : 6) + 4;
    for (const [lx, ly] of [[cx + r, cy + 4], [cx - r - w, cy + 4], [cx - w / 2, cy - r - 2], [cx - w / 2, cy + r + 11]]) {
      const box = [lx, ly - 11, lx + w, ly + 3];
      if (box[0] < L || box[2] > W || box[1] < 0 || boxes.some((o) => box[0] < o[2] && box[2] > o[0] && box[1] < o[3] && box[3] > o[1])) continue;
      boxes.push(box);
      labels.push(s('text', { class: 'name', x: lx, y: ly }, d.name));
      break;
    }
  }
  for (const d of [...shown].sort((a, b) => faces.includes(a) - faces.includes(b) || a.games - b.games)) {
    const [cx, cy] = at(d), face = faces.includes(d), r = face ? R0 : 5;
    root.append(s('g', { class: `pt${d.tier === 'S' ? ' top' : ''}${face ? ' face' : ''}`, tabindex: 0, role: 'button', 'aria-label': `${d.name}, ${pct(d.adj)} win rate, ${pct(d.share)} share`, onclick: () => openDeck(d), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openDeck(d); } }, ...tipped(d.name, facts(d)) },
      s('circle', { class: 'dot', cx, cy, r }),
      face && s('image', { href: iconUrl(d.icons[0]), x: cx - r + 1, y: cy - r + 1, width: r * 2 - 2, height: r * 2 - 2, onerror: (e) => e.target.remove() }),
      s('circle', { class: 'hit', cx, cy, r: Math.max(12, r) })));
  }
  root.append(s('g', { 'pointer-events': 'none' }, labels));
  $('scatter').replaceChildren(root);
}

// Redraw at the new size, so text stays readable at any width.
let resizeTimer, drawnWidth = innerWidth;
addEventListener('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (!state.shown.length || $('page-meta').hidden || innerWidth === drawnWidth) return;
    drawnWidth = innerWidth;
    scatter();
  }, 150);
});

// ---------- matchup matrix ----------
const heat = (p) => `color-mix(in oklab, ${p >= 0.5 ? 'var(--win)' : 'var(--lose)'} ${Math.min(75, Math.abs(p - 0.5) * 300).toFixed(0)}%, var(--mid))`;
function matrix() {
  const top = [...state.shown].sort((a, b) => b.share - a.share).slice(0, 12);
  $('matrix').replaceChildren(h('table', { class: 'mx' },
    h('thead', {}, h('tr', {}, h('th'), top.map((d) => h('th', { scope: 'col', title: d.name, 'aria-label': d.name }, icons(d))))),
    h('tbody', {}, top.map((a) => h('tr', {}, h('th', { scope: 'row' }, h('button', { class: 'name-cell', 'aria-label': a.name, onclick: () => openDeck(a) }, icons(a), h('span', {}, a.name))),
      top.map((b) => {
        if (a === b) return h('td', { class: 'muted', 'aria-label': 'Mirror match' }, '–');
        const r = a.vs.get(state.decks.indexOf(b));
        if (!r) return h('td', { class: 'muted', 'aria-label': 'No matches' }, '');
        const n = r[0] + r[1] + r[2], p = rate(...r);
        return h('td', { class: n < 20 && 'thin', style: `background:${heat(p)}`, ...tipped(`${pct(p)} for ${a.name}`, `against ${b.name}\n${r[0]} wins, ${r[1]} losses, ${r[2]} ties`) }, (p * 100).toFixed(0));
      }))))));
}

// ---------- table ----------
const COLS = [
  ['name', 'Deck'], ['tier', 'Tier'], ['score', 'Proven win rate'], ['adj', 'Field-adjusted'], ['range', ''], ['raw', 'As played'], ['share', 'Share'], ['games', 'Matches'], ['count', 'Entries'],
];
const HELP = {
  score: 'The win rate we are 90% sure this deck beats. It starts from the field-adjusted rate and takes off more when there are few matches. Tiers use this number.',
  adj: 'The win rate we would expect if this deck faced every other deck as often as people play it.\n\nThis evens out lucky and unlucky pairings: a deck that mostly met opponents it beats easily moves down, and one that kept meeting its worst matchups moves up. Matchups with few games are partly estimated.',
  raw: 'Plain win rate from the matches played. A tie counts as half a win, and matches against the same deck are left out.',
};
function table() {
  const { shown } = state;
  const key = sort.key === 'tier' ? 'score' : sort.key;
  const rows = [...shown].sort((a, b) => (key === 'name' ? a.name.localeCompare(b.name) : a[key] - b[key]) * sort.dir);
  const lo = Math.min(0.4, ...shown.map((d) => d.adj - 1.64 * d.se)), hi = Math.max(0.6, ...shown.map((d) => d.adj + 1.64 * d.se));
  const x = (v) => 5 + (v - lo) / (hi - lo) * 160;
  const range = (d) => s('svg', { viewBox: '0 0 170 20', 'aria-hidden': 'true' },
    s('line', { class: 'axis', x1: x(0.5), x2: x(0.5), y1: 0, y2: 20 }),
    s('line', { class: 'line', x1: x(d.adj - 1.64 * d.se), x2: x(d.adj + 1.64 * d.se), y1: 10, y2: 10 }),
    s('circle', { class: 'dot', cx: x(d.adj), cy: 10, r: 5 }));
  $('table').replaceChildren(h('table', {},
    h('thead', {}, h('tr', {}, COLS.map(([k, label]) => h('th', { scope: 'col', class: k === 'name' && 'left', 'aria-sort': sort.key === k && (sort.dir < 0 ? 'descending' : 'ascending') },
      label && h('button', {
        'data-key': k, class: HELP[k] && 'help', 'aria-description': HELP[k], ...(HELP[k] && tipped(label, HELP[k])),
        onclick: () => {
          sort = { key: k, dir: sort.key === k ? -sort.dir : k === 'name' ? 1 : -1 };
          hideTip();
          table();
          // The header was rebuilt. Focusing it again also shows its explanation after a tap on a phone.
          $('table').querySelector(`[data-key="${k}"]`).focus({ preventScroll: true });
        },
      }, label, sort.key === k ? (sort.dir < 0 ? ' ↓' : ' ↑') : ''))))),
    h('tbody', {}, (showAll ? rows : rows.slice(0, 20)).map((d) => h('tr', {},
      h('td', { class: 'left' }, h('button', { class: 'name-cell', onclick: () => openDeck(d) }, icons(d), d.name)),
      h('td', {}, d.tier), h('td', {}, h('b', {}, pct(d.score))), h('td', {}, pct(d.adj)),
      h('td', { class: 'range', ...tipped(d.name, `Likely between ${pct(d.adj - 1.64 * d.se)} and ${pct(d.adj + 1.64 * d.se)}`) }, range(d)),
      h('td', {}, pct(d.raw)), h('td', {}, pct(d.share)), h('td', {}, num(d.games)), h('td', {}, num(d.count))))),
  ));
  if (rows.length > 20) $('table').append(h('button', { class: 'wide', onclick: () => { showAll = !showAll; table(); } }, showAll ? 'Show top 20' : `Show all ${rows.length} decks`));
}

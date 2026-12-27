// The ranking maths. Pure functions, shared by the page and the tests.

export const TIERS = [
  ['S', 0.52, 'Proven to beat the field'],
  ['A', 0.50, 'Proven at least even'],
  ['B', 0.47, 'Close to even'],
  ['C', 0.43, 'Likely below even'],
  ['D', -1, 'Losing, or too little data'],
];
const Z = 1.28;       // one-sided 90% confidence
const DECK_PRIOR = 20;   // pretend games at 50%, so tiny samples don't look extreme
const PAIR_PRIOR = 20;   // pretend games at the expected result for a matchup

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
/** Ties count as half a win, so the average deck is exactly 50%. */
export const rate = (w, l, t) => (w + l + t ? (w + t / 2) / (w + l + t) : 0.5);
export const tierOf = (score) => TIERS.find(([, min]) => Math.round(score * 1000) / 1000 >= min)[0]; // rounded like the page shows it

/**
 * Builds ranked decks from raw tallies.
 *  raw    win rate as played, mirror matches left out
 *  adj    win rate if the deck met every other deck in proportion to its popularity.
 *         Removes lucky or unlucky pairings from the picture.
 *  score  the win rate we are 90% sure the deck beats. Few games = big discount.
 */
export function rank(meta, combine) {
  const decks = [], ix = new Map();
  const map = meta.decks.map((d) => {
    const id = combine ? d.fam : d.id;
    let i = ix.get(id);
    if (i === undefined) {
      ix.set(id, i = decks.length);
      decks.push({ id, name: combine ? d.famName : d.name, icons: combine ? d.icons.slice(0, 1) : d.icons, fam: d.fam, known: d.id !== 'other', count: 0, w: 0, l: 0, t: 0, mirrors: 0, days: {}, variants: [], vs: new Map() });
    }
    const deck = decks[i];
    deck.count += d.count;
    deck.variants.push(d.id);
    for (const day in d.days) deck.days[day] = (deck.days[day] || 0) + d.days[day];
    return i;
  });

  const add = (i, j, w, l, t) => {
    const d = decks[i];
    d.w += w; d.l += l; d.t += t;
    const row = d.vs.get(j);
    if (row) { row[0] += w; row[1] += l; row[2] += t; } else d.vs.set(j, [w, l, t]);
  };
  for (const [a, b, w, l, t] of meta.mu) {
    const i = map[a], j = map[b];
    if (i === j) { decks[i].mirrors += w + l + t; continue; }
    add(i, j, w, l, t);
    add(j, i, l, w, t);
  }

  const field = decks.reduce((n, d) => n + d.count, 0) || 1;
  for (const d of decks) {
    d.share = d.count / field;
    d.games = d.w + d.l + d.t;
    d.raw = rate(d.w, d.l, d.t);
    d.base = (d.w + d.t / 2 + DECK_PRIOR / 2) / (d.games + DECK_PRIOR);
  }
  decks.forEach((d, i) => {
    let sum = 0, weight = 0, variance = 0;
    decks.forEach((o, j) => {
      if (i === j) return;
      const [w, l, t] = d.vs.get(j) || [0, 0, 0];
      const n = w + l + t;
      // The expectation comes from the deck's other games, so no result is counted twice.
      const others = (d.w - w + (d.t - t) / 2 + DECK_PRIOR / 2) / (d.games - n + DECK_PRIOR);
      const expected = clamp(others + 0.5 - o.base, 0.1, 0.9);
      const p = (w + t / 2 + PAIR_PRIOR * expected) / (n + PAIR_PRIOR);
      sum += o.share * p;
      weight += o.share;
      variance += o.share ** 2 * p * (1 - p) / (n + PAIR_PRIOR);
    });
    d.adj = weight ? sum / weight : 0.5;
    // Matchup weighting can only add uncertainty, never remove it.
    d.se = Math.max(weight ? Math.sqrt(variance) / weight : 0, Math.sqrt(d.adj * (1 - d.adj) / (d.games + DECK_PRIOR)));
    d.score = d.adj - Z * d.se;
    d.tier = tierOf(d.score);
    d.field = decks; // opponents in d.vs are positions in this array
  });
  return decks;
}

/** A card's effect: win rate of lists with it minus lists without it. Null when either side is too small to compare. */
export function cardImpact(card, total) {
  const a = card.w + card.l + card.t;
  const b = total.w + total.l + total.t - a;
  if (a < 40 || b < 40) return null;
  const pa = rate(card.w, card.l, card.t);
  const pb = rate(total.w - card.w, total.l - card.l, total.t - card.t);
  const se = Math.sqrt(pa * (1 - pa) / a + pb * (1 - pb) / b);
  return { delta: pa - pb, clear: Math.abs(pa - pb) > 1.96 * se };
}

/** Share of the field over time, in at most `max` equal bins of whole days. */
export function trend(days, totals, max = 12) {
  const all = Object.keys(totals).map(Number);
  if (!all.length) return [];
  const first = Math.min(...all), span = Math.max(...all) - first + 1;
  const size = Math.ceil(span / max), bins = [];
  for (let s = 0; s < span; s += size) {
    let n = 0, total = 0;
    for (let d = first + s; d < first + s + size; d++) { n += days[d] || 0; total += totals[d] || 0; }
    if (total) bins.push({ day: first + s, size, n, share: n / total });
  }
  return bins;
}

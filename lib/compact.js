// Turns ~700 KB of raw standings + pairings into a few KB of tallies.

const slug = (s) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/['’.]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** The archetype a variant belongs to is its lead Pokémon plus the set that card is from. */
export function family(deck, pokemon = []) {
  let lead = '';
  for (const { name } of pokemon) {
    if (name.length > lead.length && (deck.name === name || deck.name.startsWith(name + ' '))) lead = name;
  }
  if (!lead) return { id: deck.id, name: deck.name };
  const base = slug(lead);
  const codes = deck.id.startsWith(base) ? deck.id.slice(base.length) : deck.id;
  const code = /^-([a-z]\d+[a-z]?|p-[a-z])(?=-|$)/.exec(codes) || /-([a-z]\d+[a-z]?|p-[a-z])$/.exec(codes);
  return { id: code ? `${base}-${code[1]}` : base, name: lead };
}

/**
 * head: { id, name, date, players, decks: [[id, name, icons, famId, famName]], count: [..], mu: [[a, b, aWins, bWins, ties]] }
 * body: { cards: [[name, set, number, isTrainer]], lists: [[deck, place, w, l, t, [card*4+copies...], who]] }
 * w/l/t on a list leave out mirror matches: those say nothing about a deck's strength.
 */
export function compact(info, standings, pairings) {
  const decks = [], deckIx = new Map(), count = [];
  const cards = [], cardIx = new Map();
  const lists = [], byPlayer = new Map();
  let multi = false;

  for (const s of standings) {
    if (s.decks) multi = true;
    const own = s.decks || (s.deck ? { 1: s.deck } : {});
    const slots = {};
    for (const [slot, deck] of Object.entries(own)) {
      if (!deck?.id) continue;
      const list = (s.decks ? s.decklists?.[slot] : s.decklist) || {};
      let d = deckIx.get(deck.id);
      if (d === undefined) {
        const fam = family(deck, list.pokemon);
        deckIx.set(deck.id, d = decks.length);
        decks.push([deck.id, deck.name, deck.icons || [], fam.id, fam.name]);
        count.push(0);
      }
      count[d]++;
      const packed = [];
      for (const [kind, group] of [[0, list.pokemon], [1, list.trainer]]) {
        for (const c of group || []) {
          const key = kind ? c.name : `${c.name}|${c.set}|${c.number}`;
          let i = cardIx.get(key);
          if (i === undefined) {
            cardIx.set(key, i = cards.length);
            cards.push([c.name, c.set, c.number, kind]);
          }
          packed.push(i * 4 + Math.min(c.count, 3));
        }
      }
      slots[slot] = lists.length;
      lists.push([d, s.placing ?? 0, 0, 0, 0, packed.sort((a, b) => a - b), s.placing <= 8 ? s.name : '']);
    }
    byPlayer.set(s.player, slots);
  }

  const mu = new Map();
  const tally = (la, lb, result) => { // result: 1 = a won, -1 = b won, 0 = tie
    if (la === undefined || lb === undefined) return;
    const A = lists[la], B = lists[lb];
    let [a, b, r] = [A[0], B[0], result];
    if (a !== b) {
      A[r > 0 ? 2 : r < 0 ? 3 : 4]++;
      B[r > 0 ? 3 : r < 0 ? 2 : 4]++;
    }
    if (a > b) [a, b, r] = [b, a, -r];
    const key = a * 4096 + b;
    let row = mu.get(key);
    if (!row) mu.set(key, row = [a, b, 0, 0, 0]);
    row[r > 0 ? 2 : r < 0 ? 3 : 4]++;
  };
  const outcome = (winner, p) => (winner === p.player1 ? 1 : winner === p.player2 ? -1 : winner === 0 ? 0 : null);

  for (const p of pairings) {
    if (!p.player2) continue; // bye
    const s1 = byPlayer.get(p.player1), s2 = byPlayer.get(p.player2);
    if (!s1 || !s2) continue;
    if (multi) {
      for (const g of Object.values(p.games || {})) {
        const r = outcome(g.winner, p);
        if (r !== null) tally(s1[g.p1deck], s2[g.p2deck], r);
      }
    } else {
      const r = outcome(p.winner, p); // null = unplayed or double loss
      if (r !== null) tally(s1[1], s2[1], r);
    }
  }

  return {
    head: { id: info.id, name: info.name, date: info.date, players: standings.length, decks, count, mu: [...mu.values()] },
    body: { cards, lists },
  };
}

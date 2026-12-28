// Writes the front page from the results. Every claim here is checked against the numbers first,
// so a headline can be cheeky but not wrong. Pure functions, shared by the page and the tests.

const pct = (x, d = 1) => (x * 100).toFixed(d) + '%';
const num = (n) => n.toLocaleString('en-US');

/** "Hoopa ex Mega Sableye ex" reads better in a headline as "Hoopa and Mega Sableye". */
export function shortName(d) {
  const second = d.icons[1]?.split('-')[0];
  let at = second ? d.name.toLowerCase().lastIndexOf(second) : -1;
  if (at > 5 && d.name.slice(at - 5, at) === 'Mega ') at -= 5;
  const tidy = (s) => s.trim().replace(/ ex$/, '');
  return at > 0 ? `${tidy(d.name.slice(0, at))} and ${tidy(d.name.slice(at))}` : tidy(d.name);
}

/** The main story: the deck with the best proven win rate. `shown` is sorted best first. */
export function leadStory(shown) {
  const [d, next] = shown, name = shortName(d);
  const [title, mark] = d.score >= 0.52 ? [name, "can't stop winning"] : d.score >= 0.5 ? [name, 'might be the one to beat'] : ['Wide open:', 'no deck has proven itself'];
  const text = d.score < 0.5 ? `${d.name} comes closest, but its results could still be luck.`
    : `It makes up ${d.share < 0.03 ? 'only ' : ''}${pct(d.share)} of decks played, and no ranked deck has a better proven win rate.`;
  return { deck: d, title, mark, text: text + (next ? ` ${next.name} is next at ${pct(next.score)}.` : '') };
}

/** Up to three smaller stories. Each is left out unless the results back it up. */
export function sideStories(shown, field, dayTotals) {
  const out = [], byShare = [...shown].sort((a, b) => b.share - a.share);
  const top = byShare[0];
  if (top) out.push({ deck: top, title: `Expect to face ${shortName(top)}`, text: `It's the most played ranked deck, at ${pct(top.share)} of all lists.` });

  // Share in the second half of the period against the first half.
  const days = Object.keys(dayTotals).map(Number), first = Math.min(...days), last = Math.max(...days);
  if (last - first >= 5) {
    const mid = (first + last) / 2;
    const sum = (o, late) => Object.entries(o).reduce((n, [k, v]) => n + ((+k > mid) === late ? v : 0), 0);
    const early = sum(dayTotals, false), late = sum(dayTotals, true);
    const rise = early && late ? shown.map((d) => ({ d, n: sum(d.days, true), a: sum(d.days, false) / early, b: sum(d.days, true) / late }))
      .filter((r) => r.n >= 15 && r.b >= 0.015 && r.b >= r.a * 1.4).sort((x, y) => (y.b - y.a) - (x.b - x.a))[0] : null;
    if (rise) out.push({ deck: rise.d, title: `More players turn to ${shortName(rise.d)}`, text: `Its share went from ${pct(rise.a)} in the first half of this period to ${pct(rise.b)} in the second.` });
  }

  // The most one-sided matchup between popular decks.
  const known = new Set(byShare.slice(0, 12));
  let worst = null;
  for (const a of known) for (const [j, [w, l, t]] of a.vs) {
    const n = w + l + t, p = (w + t / 2) / n;
    if (known.has(field[j]) && n >= 25 && p >= 0.62 && (!worst || p > worst.p)) worst = { a, b: field[j], n, p };
  }
  if (worst) out.push({ deck: worst.b, title: `Bad news for ${shortName(worst.b)}`, text: `${worst.a.name} won ${pct(worst.p, 0)} of their ${num(worst.n)} matches.` });

  const flop = byShare.slice(0, 10).filter((d) => d.adj < 0.48 && !out.some((s) => s.deck === d)).sort((a, b) => a.adj - b.adj)[0];
  if (flop) out.push({ deck: flop, title: "Popular isn't the same as good", text: `${flop.name} is one of the ten most played decks, but we'd expect it to win just ${pct(flop.adj)} against this field.` });
  return out.slice(0, 3);
}

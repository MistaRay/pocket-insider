// The panel with everything about one deck.
import { rank, trend, cardImpact, rate } from './stats.js';
import { $, h, s, icons, pct, num, day, tipped, hideTip, getJson, cardArt, state } from './dom.js';

const dialog = $('deck');
dialog.addEventListener('click', (e) => { if (e.target === dialog) dialog.close(); });
dialog.addEventListener('close', () => { hideTip(); document.body.append($('tip')); dialog.replaceChildren(); });

export async function openDeck(d) {
  hideTip();
  const more = h('div', {}, h('p', { class: 'muted' }, 'Loading decklists…'));
  const siblings = rank(state.meta, false).filter((v) => v.fam === d.fam && v.count).sort((a, b) => b.count - a.count);
  document.body.append($('tip')); // keep the tooltip out of the content being replaced
  dialog.replaceChildren(h('div', { class: 'sheet' },
    h('div', { class: 'sheet-head' }, icons(d), h('h2', { id: 'deck-title' }, d.name), h('button', { onclick: () => dialog.close() }, 'Close')),
    h('dl', { class: 'facts' }, [['Tier', d.tier], ['Proven win rate', pct(d.score)], ['As played', pct(d.raw)], ['Share', pct(d.share)], ['Matches', num(d.games)]].map(([k, v]) => h('div', {}, h('dt', {}, k), h('dd', {}, v)))),
    trendChart(d), matchups(d), siblings.length > 1 && variants(siblings, d), more));
  if (!dialog.open) dialog.showModal();
  dialog.scrollTop = 0;
  try {
    const q = state.query();
    d.variants.forEach((id) => q.append('id', id));
    more.replaceChildren(...deckLists(await getJson('/api/deck?' + q)));
  } catch (e) {
    more.replaceChildren(h('p', {}, `Couldn't load decklists: ${e.message}.`));
  }
}

function trendChart(d) {
  const bins = trend(d.days, state.meta.dayTotals);
  if (bins.length < 3) return '';
  const W = 630, H = 150, L = 40, T = 12, B = 24;
  const top = Math.max(...bins.map((b) => b.share), 0.01) * 1.1;
  const x = (i) => L + i / (bins.length - 1) * (W - L - 12), y = (v) => T + (1 - v / top) * (H - T - B);
  const date = (b) => day(Date.parse(state.meta.start) + b.day * 864e5);
  const pts = bins.map((b, i) => `${x(i)},${y(b.share)}`).join(' ');
  const slot = (W - L) / bins.length;
  return h('div', {}, h('h3', {}, 'Share over time'), s('svg', { viewBox: `0 0 ${W} ${H}`, role: 'group', 'aria-label': 'Share of the field over time' },
    [0, top / 2, top].map((v) => [s('line', { class: v ? 'grid' : 'axis', x1: L, x2: W, y1: y(v), y2: y(v) }), s('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end' }, pct(v))]),
    s('polygon', { class: 'area', points: `${x(0)},${y(0)} ${pts} ${x(bins.length - 1)},${y(0)}` }), s('polyline', { class: 'line', points: pts }),
    [0, bins.length - 1].map((i) => s('text', { x: x(i), y: H - 6, 'text-anchor': i ? 'end' : 'start' }, date(bins[i]))),
    bins.map((b, i) => s('g', { class: 'pt', tabindex: 0, ...tipped(pct(b.share), `${date(b)}${b.size > 1 ? ` and the next ${b.size - 1} days` : ''}\n${b.n} entries`) },
      s('circle', { class: 'dot', cx: x(i), cy: y(b.share), r: 4 }), s('rect', { class: 'hit', x: x(i) - slot / 2, y: 0, width: slot, height: H - B })))));
}

/** Bars that grow left (losing) or right (winning) from 50%. */
function matchups(d) {
  const rows = [...d.vs].map(([j, r]) => ({ o: d.field[j], r, n: r[0] + r[1] + r[2], p: rate(...r) })).filter((m) => m.o.known).sort((a, b) => b.n - a.n).slice(0, 14).sort((a, b) => b.p - a.p);
  if (!rows.length) return '';
  return h('div', {}, h('h3', {}, 'Most common opponents'), h('div', { class: 'bars' },
    h('span', { class: 'muted' }, 'Best to worst'), h('span'), h('span', { class: 'num muted' }, 'Win'), h('span', { class: 'num muted' }, 'Played'),
    rows.map(({ o, r, n, p }) => {
      const w = Math.min(50, Math.abs(p - 0.5) * 100);
      return [h('span', {}, o.name),
        h('span', { class: 'track mid', ...tipped(pct(p), `against ${o.name}\n${r[0]} wins, ${r[1]} losses, ${r[2]} ties`) }, h('i', { style: `width:${w}%;${p >= 0.5 ? 'left:50%;background:var(--win);border-radius:0 4px 4px 0' : 'right:50%;background:var(--lose);border-radius:4px 0 0 4px'}` })),
        h('span', { class: 'num' }, pct(p, 0)), h('span', { class: 'num muted' }, num(n))];
    })));
}

function variants(list, d) {
  return h('div', {}, h('h3', {}, 'Variants of this deck'), h('div', { class: 'scroll' }, h('table', {},
    h('thead', {}, h('tr', {}, h('th', { class: 'left' }, 'Variant'), ['Entries', 'Matches', 'As played', 'Proven'].map((t) => h('th', {}, t)))),
    h('tbody', {}, list.slice(0, 10).map((v) => h('tr', {}, h('td', { class: 'left' }, h(v.id === d.id ? 'b' : 'span', {}, v.name)), h('td', {}, num(v.count)), h('td', {}, num(v.games)), h('td', {}, v.games ? pct(v.raw) : '–'), h('td', {}, v.games ? pct(v.score) : '–')))))));
}

function deckLists(data) {
  const { total, cards, builds, finishes } = data;
  const out = [];
  if (total.lists) {
    const top = builds[0];
    // Pokémon first, then Trainers, with the 2-ofs leading each group.
    const list = [...top.cards].sort((a, b) => !!a[4] - !!b[4] || b[0] - a[0]);
    out.push(
      h('h3', {}, 'Card choices'),
      h('p', { class: 'note' }, `From ${num(total.lists)} decklists. "Effect" compares the win rate of lists with and without the card. Only differences larger than chance are shown; they can still reflect who plays the card.`),
      h('div', { class: 'scroll' }, h('table', {}, h('thead', {}, h('tr', {}, h('th', { class: 'left' }, 'Card'), h('th', {}, 'In lists'), h('th', {}, 'Copies'), h('th', {}, 'Effect'))),
        h('tbody', {}, cards.map((c) => {
          const e = cardImpact(c, total);
          return h('tr', {}, h('td', { class: 'left' }, c.name, !c.trainer && h('span', { class: 'muted' }, ` ${c.set} ${c.number}`)), h('td', {}, pct(c.lists / total.lists, 0)), h('td', {}, (c.copies / c.lists).toFixed(1)),
            h('td', { class: !e?.clear && 'muted' }, !e ? '–' : e.clear ? `${e.delta > 0 ? '+' : '−'}${Math.abs(e.delta * 100).toFixed(1)} pts` : 'No clear effect'));
        })))),
      h('h3', {}, 'Most played list'),
      h('p', { class: 'note' }, top.n > 1 ? `${top.n} entries used these exact cards: ${top.w} wins, ${top.l} losses, ${top.t} ties. ${num(data.uniqueBuilds)} different lists were played in total.` : `All ${num(data.uniqueBuilds)} lists are different, so this is one example.`),
      h('div', { class: 'hand deck-art' }, list.map(([n, name, set, number]) => h('span', { class: 'copy' }, cardArt(set, number, name), h('b', {}, `×${n}`)))),
      h('ul', { class: 'list' }, list.map(([n, name]) => h('li', {}, `${n} ${name}`))));
  }
  if (finishes.length) {
    out.push(h('h3', {}, 'Best finishes'), h('div', { class: 'scroll' }, h('table', {}, h('tbody', {}, finishes.map((f) => h('tr', {}, h('td', { class: 'left place' }, `#${f.place} of ${f.players}`), h('td', { class: 'left' }, f.who),
      h('td', { class: 'left' }, h('a', { href: `https://play.limitlesstcg.com/tournament/${encodeURIComponent(f.id)}/standings`, target: '_blank', rel: 'noopener' }, f.event)), h('td', {}, day(f.date))))))));
  }
  return out.length ? out : [h('p', { class: 'muted' }, 'No decklists were published for this deck.')];
}

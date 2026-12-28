// One small gzip file per tournament: line 1 = tallies, line 2 = decklists.
// Reports read one file at a time, so memory use doesn't grow with history.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';

const DAY = 864e5;

export class Store {
  /** readOnly is for hosts where files can't be written. */
  constructor(dir, { readOnly = false } = {}) {
    this.dir = dir;
    this.readOnly = readOnly;
    this.tdir = path.join(dir, 'tournaments');
    this.cdir = path.join(dir, 'cache');
    if (!readOnly) {
      fs.mkdirSync(this.tdir, { recursive: true });
      this.#clearCache();
    }
    this.index = this.readJson('index.json', {}); // id -> [date, players, state]; state 1 = final, 0 = may change, -1 = no usable data
  }

  readJson(name, fallback) {
    try { return JSON.parse(fs.readFileSync(path.join(this.dir, name), 'utf8')); } catch { return fallback; }
  }

  writeJson(name, value) { this.#write(path.join(this.dir, name), JSON.stringify(value)); }

  #write(file, data) { // write + rename, so a crash never leaves half a file
    fs.writeFileSync(file + '.tmp', data);
    fs.renameSync(file + '.tmp', file);
  }

  #clearCache() {
    fs.rmSync(this.cdir, { recursive: true, force: true });
    fs.mkdirSync(this.cdir, { recursive: true });
  }

  /** Finished reports as gzip files, so repeat visits cost almost nothing. Emptied whenever results change. */
  cached(name, make) {
    if (this.readOnly) return zlib.gzipSync(JSON.stringify(make())); // the host keeps finished answers instead
    const file = path.join(this.cdir, `${name}-${new Date().toISOString().slice(0, 10)}.gz`);
    if (!fs.existsSync(file)) this.#write(file, zlib.gzipSync(JSON.stringify(make())));
    return file;
  }

  save(t, final) {
    if (t.head) this.#write(path.join(this.tdir, t.head.id + '.gz'), zlib.gzipSync(JSON.stringify(t.head) + '\n' + JSON.stringify(t.body)));
    const { id, date, players } = t.head || t;
    this.index[id] = [date, players, t.head ? (final ? 1 : 0) : -1];
    this.writeJson('index.json', this.index);
    this.#clearCache();
  }

  /** Yields { head, body() } for stored tournaments in a set, oldest first. */
  *tournaments(set, { min = 0, days = 0 } = {}) {
    const since = days ? new Date(Date.now() - days * DAY).toISOString() : '';
    const ids = Object.keys(this.index)
      .filter((id) => {
        const [date, players, state] = this.index[id];
        return state >= 0 && players >= min && date >= set.start && date >= since && (!set.end || date < set.end);
      })
      .sort((a, b) => (this.index[a][0] < this.index[b][0] ? -1 : 1));
    for (const id of ids) {
      const text = zlib.gunzipSync(fs.readFileSync(path.join(this.tdir, id + '.gz'))).toString('utf8');
      const nl = text.indexOf('\n');
      yield { head: JSON.parse(text.slice(0, nl)), body: () => JSON.parse(text.slice(nl + 1)) };
    }
  }

  /** Everything the dashboard needs for one set. */
  meta(set, filter) {
    const decks = [], ix = new Map(), mu = new Map(), dayTotals = {};
    let tournaments = 0, players = 0, last = null;
    for (const { head } of this.tournaments(set, filter)) {
      tournaments++;
      players += head.players;
      last = head.date;
      const day = Math.floor((Date.parse(head.date) - Date.parse(set.start)) / DAY);
      const map = head.decks.map(([id, name, icons, fam, famName], i) => {
        let d = ix.get(id);
        if (d === undefined) {
          ix.set(id, d = decks.length);
          decks.push({ id, name, icons, fam, famName, count: 0, days: {} });
        }
        const deck = decks[d];
        deck.count += head.count[i];
        deck.days[day] = (deck.days[day] || 0) + head.count[i];
        dayTotals[day] = (dayTotals[day] || 0) + head.count[i];
        return d;
      });
      for (let [a, b, w, l, t] of head.mu) {
        a = map[a]; b = map[b];
        if (a > b) [a, b, w, l] = [b, a, l, w];
        const key = a * 65536 + b;
        const row = mu.get(key);
        if (row) { row[2] += w; row[3] += l; row[4] += t; } else mu.set(key, [a, b, w, l, t]);
      }
    }
    return { set: set.code, start: set.start, last, tournaments, players, dayTotals, decks, mu: [...mu.values()] };
  }

  /**
   * Decks built around cards hardly anyone else plays. Variants are taken together, so two
   * versions of one odd deck don't make each other look common.
   * odd = how many of the deck's 20 cards appear in under 1% of all other lists.
   */
  offMeta(set, filter) {
    const fams = new Map(), usage = new Map();
    let total = 0;
    for (const { head, body } of this.tournaments(set, filter)) {
      const { cards, lists } = body();
      for (const [d, place, , , , packed] of lists) {
        if (!packed.length) continue;
        total++;
        const id = head.decks[d][3];
        let fam = fams.get(id);
        if (!fam) fams.set(id, fam = { id, lists: 0, best: null, cards: new Map() });
        fam.lists++;
        if (place && (!fam.best || place / head.players < fam.best[0] / fam.best[1])) fam.best = [place, head.players];
        for (const p of packed) {
          const [name, code, number, trainer] = cards[p >> 2];
          const key = trainer ? name : `${name}|${code}|${number}`;
          usage.set(key, (usage.get(key) || 0) + 1);
          const c = fam.cards.get(key);
          if (c) { c[4]++; c[5] += p & 3; } else fam.cards.set(key, [name, code, number, trainer, 1, p & 3]);
        }
      }
    }
    const decks = [];
    for (const fam of fams.values()) {
      if (fam.lists < 3 || fam.lists > total * 0.01) continue;
      let odd = 0;
      const signature = [];
      for (const [key, c] of fam.cards) {
        const elsewhere = (usage.get(key) - c[4]) / (total - fam.lists);
        if (elsewhere >= 0.01) continue;
        odd += c[5] / fam.lists;
        if (c[4] >= fam.lists * 0.4) signature.push({ name: c[0], set: c[1], number: c[2], trainer: c[3], inLists: c[4] / fam.lists, elsewhere });
      }
      signature.sort((a, b) => a.elsewhere - b.elsewhere || b.inLists - a.inLists);
      if (odd >= 2 && signature.length) decks.push({ id: fam.id, lists: fam.lists, best: fam.best, odd: Math.round(odd * 10) / 10, signature: signature.slice(0, 12) });
    }
    return { total, decks: decks.sort((a, b) => b.odd - a.odd) };
  }

  /** Card choices, common lists and best finishes for one deck (or several variants of it). */
  deck(set, filter, ids) {
    const wanted = new Set(ids), cards = new Map(), builds = new Map(), finishes = [];
    const total = { lists: 0, w: 0, l: 0, t: 0 };
    for (const { head, body } of this.tournaments(set, filter)) {
      const own = new Set(head.decks.flatMap((d, i) => (wanted.has(d[0]) ? [i] : [])));
      if (!own.size) continue;
      const { cards: names, lists } = body();
      for (const [d, place, w, l, t, packed, who] of lists) {
        if (!own.has(d)) continue;
        if (place && place <= 8) finishes.push({ place, players: head.players, who, date: head.date, event: head.name, id: head.id, deck: head.decks[d][1] });
        if (!packed.length) continue;
        total.lists++; total.w += w; total.l += l; total.t += t;
        const list = [];
        for (const p of packed) {
          const [name, setCode, number, trainer] = names[p >> 2], copies = p & 3;
          const key = trainer ? name : `${name}|${setCode}|${number}`;
          let c = cards.get(key);
          if (!c) cards.set(key, c = { name, set: setCode, number, trainer, lists: 0, copies: 0, w: 0, l: 0, t: 0 });
          c.lists++; c.copies += copies; c.w += w; c.l += l; c.t += t;
          list.push(`${copies} ${key}`);
        }
        const key = list.sort().join('\n');
        const b = builds.get(key);
        if (b) { b.n++; b.w += w; b.l += l; b.t += t; } else builds.set(key, { n: 1, w, l, t });
      }
    }
    // Beating a bigger field ranks higher: 3rd of 322 outranks 1st of 17.
    finishes.sort((a, b) => a.place / a.players - b.place / b.players);
    // Each line of a build is "copies key"; the card itself has the picture's set and number.
    const line = (s) => { const c = cards.get(s.slice(2)); return [+s[0], c.name, c.set, c.number, c.trainer]; };
    return {
      total,
      cards: [...cards.values()].filter((c) => c.lists >= total.lists * 0.03).sort((a, b) => b.lists - a.lists).slice(0, 60),
      builds: [...builds].sort((a, b) => b[1].n - a[1].n).slice(0, 3).map(([key, b]) => ({ ...b, cards: key.split('\n').map(line) })),
      uniqueBuilds: builds.size,
      finishes: finishes.slice(0, 10),
    };
  }
}

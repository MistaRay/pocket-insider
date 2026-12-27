// Downloads tournaments one at a time, largest first, within Limitless's rate limit.
import { api, fetchSets, waitingUntil } from './limitless.js';
import { compact } from './compact.js';

const HOUR = 36e5;
export const MIN_PLAYERS = 8;

export class Syncer {
  constructor(store) {
    this.store = store;
    this.sets = store.readJson('sets.json', []);
    this.state = { running: null, done: 0, total: 0, error: null };
    this.next = null;
    this.backlog = []; // sets to fetch once nothing else is waiting
    this.stored = 0; // goes up on every save, so the page knows to refresh
  }

  status() { return { ...this.state, queued: this.next, stored: this.stored, waitingUntil: waitingUntil() }; }

  async loadSets() {
    const fetched = this.store.readJson('sets-fetched.json', 0);
    if (this.sets.length && Date.now() - fetched < 12 * HOUR) return;
    try {
      this.sets = await fetchSets();
      this.store.writeJson('sets.json', this.sets);
      this.store.writeJson('sets-fetched.json', Date.now());
    } catch (e) {
      if (!this.sets.length) throw e; // otherwise carry on with the saved list
    }
  }

  /** Checks the newest `count` sets, one after another. */
  auto(count) {
    const codes = this.sets.slice(0, count).map((s) => s.code);
    if (this.state.running) this.backlog = codes;
    else { this.backlog = codes.slice(1); this.request(codes[0]); }
  }

  /** Starts syncing a set, or lines it up behind the one in progress. */
  request(code) {
    if (this.state.running) {
      this.next = this.state.running === code ? null : code;
      return;
    }
    this.state = { running: code, done: 0, total: 0, error: null };
    this.#run(this.sets.find((s) => s.code === code))
      .catch((e) => { this.state.error = e.message; })
      .finally(() => {
        this.state.running = null;
        const code = this.next || this.backlog.shift();
        this.next = null;
        if (code) this.request(code);
      });
  }

  async #run(set) {
    const todo = await this.#pending(set);
    this.state.total = todo.length;
    for (const t of todo) {
      if (this.next) return; // another set was asked for; finished work is kept
      const standings = await api(`/tournaments/${t.id}/standings`);
      const pairings = standings?.some((s) => s.deck?.id || s.decks) ? await api(`/tournaments/${t.id}/pairings`) : null;
      const age = Date.now() - Date.parse(t.date);
      if (pairings?.length) this.store.save(compact(t, standings, pairings), age > 24 * HOUR);
      else if (age > 24 * HOUR) this.store.save(t);
      this.state.done++;
      this.stored++;
    }
  }

  async #pending(set) {
    const found = [];
    for (let page = 1; page < 50; page++) {
      const list = await api(`/tournaments?game=POCKET&limit=1000&page=${page}`);
      if (!list?.length) break;
      for (const t of list) {
        if (t.format && t.format !== 'STANDARD') continue; // custom rules aren't the regular meta
        if (t.date < set.start || (set.end && t.date >= set.end) || t.players < MIN_PLAYERS) continue;
        if (Date.now() - Date.parse(t.date) < 5 * HOUR) continue; // probably still being played
        const known = this.store.index[t.id];
        if (!known || known[2] === 0) found.push({ id: t.id, name: t.name, date: t.date, players: t.players });
      }
      if (list[list.length - 1].date < set.start) break;
    }
    return found.sort((a, b) => b.players - a.players);
  }
}

// Checks community decks and comments before they are kept.
import crypto from 'node:crypto';
import { checkDeck } from '../public/rules.js';

const PAGE = 12, MAX_POSTS = 20000, PER_HOUR = 5;
const COMMENTS_PER_HOUR = 15, MAX_COMMENTS = 500, VOTES_PER_HOUR = 120, REPORTS_PER_HOUR = 10;
const HIDE_AT = 3; // reports from different visitors before a comment is hidden until an admin looks
const isId = (s) => typeof s === 'string' && /^[a-z0-9]{17}$/.test(s);
const newId = (now) => now.toString(36).padStart(9, '0') + crypto.randomBytes(4).toString('hex');
// Names that could pass for the person running the site.
const OFFICIAL = /^(the)?(editor|admin|administrator|mod|moderator|owner|staff|pocketinsider)(inchief|team|staff)?$/;
// Drops control and text-direction characters, which can be used to garble a page.
const clean = (s, max, lines) => {
  if (typeof s !== 'string') return '';
  s = s.normalize('NFC').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '').replace(/(\p{M}{3})\p{M}+/gu, '$1');
  s = lines ? s.replace(/\n{3,}/g, '\n\n') : s.replace(/\n/g, ' ');
  return [...s.trim()].slice(0, max).join('');
};
/** Something the visitor can fix. The message is shown to them. */
export class Invalid extends Error {}

export class Community {
  constructor(posts, cards) {
    this.posts = posts;
    this.cards = cards;
  }

  /** Newest first, continuing after the deck "before"; or most upvoted first, skipping "from" decks. */
  async list(before, top, from) {
    from = Math.min(MAX_POSTS, Math.max(0, Math.trunc(+from) || 0));
    const [total, paused, found] = await Promise.all([this.posts.count(), this.posts.isPaused(), top ? this.posts.top(from, PAGE + 1) : this.posts.page(isId(before) ? before : null, PAGE + 1)]);
    const shown = found.slice(0, PAGE), counts = await this.posts.counts(shown.map((p) => p.id));
    return { total, paused, more: found.length > PAGE, posts: shown.map(({ key, ...post }, i) => ({ ...post, ...counts[i] })) /* older posts still hold a delete key */ };
  }

  /** One deck with its discussion, or null. Hidden comments are sent without their text. */
  async read(id) {
    const found = isId(id) && await this.posts.get(id);
    if (!found) return null;
    const [t, paused] = await Promise.all([this.posts.thread(id), this.posts.isPaused('paused-comments')]);
    const { key, ...post } = found;
    const comments = t.comments.sort((a, b) => (a.id < b.id ? -1 : 1)).map((c) => {
      const base = { id: c.id, parent: c.parent, date: c.date, votes: t.votes[c.id] || 0 };
      if (c.removed) return { ...base, removed: true };
      if (!c.checked && (t.reports[c.id] || 0) >= HIDE_AT) return { ...base, hidden: true };
      return { ...base, name: c.name, text: c.text, editor: c.editor };
    });
    return { post: { ...post, votes: t.votes.deck || 0, comments: comments.filter((c) => !c.removed).length }, comments, locked: t.locked, paused };
  }

  /** editor = a signed-in admin, who gets a badge and can still write in a locked discussion. */
  async comment(input, visitor, editor = false) {
    const text = clean(input?.text, 1000, true), name = clean(input?.name, 24), deck = input?.deck;
    if (!text) throw new Invalid('Write something first.');
    if (!editor && OFFICIAL.test(name.normalize('NFKC').toLowerCase().replace(/[^\p{L}]/gu, ''))) throw new Invalid('That name is reserved. Pick another one.');
    await this.#deck(deck);
    if (!editor) {
      if (await this.posts.isPaused('paused-comments')) throw new Invalid('Comments are paused right now. Try again later.');
      if (await this.posts.hit('comment ' + visitor) > COMMENTS_PER_HOUR) throw new Invalid(`You can write ${COMMENTS_PER_HOUR} comments an hour. Try again later.`);
    }
    const t = await this.posts.thread(deck);
    if (t.locked && !editor) throw new Invalid('This discussion is locked.');
    if (t.comments.length >= MAX_COMMENTS) throw new Invalid('This discussion is full.');
    let parent = null;
    if (input.parent) {
      const to = t.comments.find((c) => c.id === input.parent);
      if (!to || to.removed) throw new Invalid('The comment you are answering was removed.');
      parent = to.parent || to.id; // answers stay one level deep
    }
    const now = Date.now(), id = newId(now);
    await this.posts.putComment(deck, { id, parent, name: editor ? '' : name, text, date: new Date(now).toISOString(), ...(editor && { editor: true }) });
    return { id };
  }

  /** Sets or takes back a visitor's upvote on a deck, or on one of its comments. */
  async vote(input, visitor) {
    const { deck, id } = input || {};
    if (await this.posts.hit('vote ' + visitor) > VOTES_PER_HOUR) throw new Invalid('That is a lot of votes. Try again in an hour.');
    await this.#deck(deck);
    if (id) await this.#comment(deck, id);
    return { votes: await this.posts.mark('votes', deck, id || 'deck', visitor, input.on === true) };
  }

  async report(input, visitor) {
    const { deck, id } = input || {};
    if (await this.posts.hit('report ' + visitor) > REPORTS_PER_HOUR) throw new Invalid('You have sent a lot of reports. Try again in an hour.');
    await this.#deck(deck);
    const c = await this.#comment(deck, id);
    if (!c.checked && !c.editor) await this.posts.mark('reports', deck, id, visitor, true);
  }

  async #deck(id) {
    const post = isId(id) && await this.posts.get(id);
    if (!post) throw new Invalid('This deck is no longer here.');
    return post;
  }
  async #comment(deck, id) {
    const c = isId(id) && await this.posts.comment(deck, id);
    if (!c || c.removed) throw new Invalid('This comment is no longer here.');
    return c;
  }

  async create(input, visitor) {
    const title = clean(input?.title, 60), message = clean(input?.message, 1000, true), author = clean(input?.author, 24);
    if (!title) throw new Invalid('Give your deck a title.');
    if (!Array.isArray(input.cards) || input.cards.length > 20) throw new Invalid('The card list is not valid.');
    const wanted = new Map(input.cards.map((c) => [`${c?.[0]}|${c?.[1]}`, c?.[2]]));
    // Names and kinds come from our own card list, never from the visitor.
    const cards = this.cards.read().filter((c) => wanted.has(`${c[0]}|${c[1]}`)).map((c) => [...c, wanted.get(`${c[0]}|${c[1]}`)]);
    if (cards.length !== input.cards.length) throw new Invalid('Some of these cards could not be found.');
    const energy = [...new Set(String(input.energy || ''))].filter((e) => 'GRWLPFDM'.includes(e)).join('');
    const problem = checkDeck(cards, energy)[0];
    if (problem) throw new Invalid(problem);
    if (await this.posts.isPaused()) throw new Invalid('Sharing is paused right now. Your deck is kept in this browser, so try again later.');
    if (await this.posts.hit(visitor) > PER_HOUR) throw new Invalid(`You can share ${PER_HOUR} decks an hour. Try again later.`);
    if (await this.posts.count() >= MAX_POSTS) throw new Invalid('The community page is full.');

    const now = Date.now();
    const id = newId(now);
    await this.posts.put({ id, title, message, author, energy, cards, date: new Date(now).toISOString() });
    return { id };
  }

  /** Deletes posts. Only reachable for a signed-in admin. */
  async erase(ids) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 100 || !ids.every(isId)) throw new Invalid('Pick up to 100 decks to delete.');
    for (const id of ids) await this.posts.del(id);
  }

  // The rest is only reachable for a signed-in admin.
  async eraseComment(deck, id) {
    const c = await this.#comment(deck, id);
    const answered = !c.parent && (await this.posts.thread(deck)).comments.some((x) => x.parent === id);
    // Answers keep their place under a comment marked as removed.
    if (answered) {
      await this.posts.putComment(deck, { id, parent: null, date: c.date, removed: true });
      await this.posts.clearReports(deck, id);
    } else await this.posts.delComment(deck, id);
  }
  /** Reported comments, most reported first. */
  async reports() {
    const found = (await this.posts.reported()).filter((r) => r.reports > 0).sort((a, b) => b.reports - a.reports).slice(0, 50);
    const full = await Promise.all(found.map(async (r) => {
      const [post, c] = await Promise.all([this.posts.get(r.deck), this.posts.comment(r.deck, r.id)]);
      if (post && c && !c.removed) return { ...r, title: post.title, name: c.name, text: c.text, date: c.date, hidden: r.reports >= HIDE_AT };
      await this.posts.clearReports(r.deck, r.id); // the deck or comment was deleted
      return null;
    }));
    return full.filter(Boolean);
  }
  /** Keeps a reported comment. It can't be hidden by reports again. */
  async keep(deck, id) {
    const c = await this.#comment(deck, id);
    await this.posts.putComment(deck, { ...c, checked: true });
    await this.posts.clearReports(deck, id);
  }
  async lock(deck, on) { await this.#deck(deck); await this.posts.setLocked(deck, on); }
}

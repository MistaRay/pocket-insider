// Checks community decks before they are kept, and decides who may delete them.
import crypto from 'node:crypto';
import { checkDeck } from '../public/rules.js';

const PAGE = 12, MAX_POSTS = 20000, PER_HOUR = 5;
const hash = (s) => crypto.createHash('sha256').update(s).digest('hex');
const isId = (s) => /^[a-z0-9]{17}$/.test(s);
// Drops control and text-direction characters, which can be used to garble a page.
const clean = (s, max, lines) => {
  if (typeof s !== 'string') return '';
  s = s.normalize('NFC').replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\u200b\u200e\u200f\u202a-\u202e\u2066-\u2069]/g, '');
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

  async list(before) {
    const [total, paused, found] = await Promise.all([this.posts.count(), this.posts.isPaused(), this.posts.page(before && isId(before) ? before : null, PAGE + 1)]);
    return { total, paused, more: found.length > PAGE, posts: found.slice(0, PAGE).map(({ key, ...post }) => post) };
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
    const id = now.toString(36).padStart(9, '0') + crypto.randomBytes(4).toString('hex');
    const key = crypto.randomBytes(18).toString('base64url');
    await this.posts.put({ id, title, message, author, energy, cards, date: new Date(now).toISOString(), key: hash(key) });
    return { id, key }; // the key lets this browser delete the post later
  }

  /** Visitors can delete a post with the key they got when they shared it. */
  async remove(id, key) {
    const post = isId(id) && await this.posts.get(id);
    if (!post) return false;
    if (!crypto.timingSafeEqual(Buffer.from(post.key), Buffer.from(hash(String(key || ''))))) return false;
    await this.posts.del(id);
    return true;
  }

  /** For the admin page only: deletes any posts. */
  async erase(ids) {
    if (!Array.isArray(ids) || !ids.length || ids.length > 100 || !ids.every((id) => typeof id === 'string' && isId(id))) throw new Invalid('Pick up to 100 decks to delete.');
    for (const id of ids) await this.posts.del(id);
  }
}

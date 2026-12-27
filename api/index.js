// Vercel entry point. Results are read from the data/ folder that ships with each deploy;
// community decks live in Redis, because nothing written here would be kept.
import path from 'node:path';
import { Store } from '../lib/store.js';
import { Cards } from '../lib/cards.js';
import { Community } from '../lib/community.js';
import { RedisPosts } from '../lib/posts.js';
import { createApi } from '../lib/routes.js';

const dir = path.join(process.cwd(), 'data');
const store = new Store(dir, { readOnly: true });
const cards = new Cards(dir);
const sets = store.readJson('sets.json', []);
const env = process.env;
const url = env.KV_REST_API_URL || env.UPSTASH_REDIS_REST_URL, token = env.KV_REST_API_TOKEN || env.UPSTASH_REDIS_REST_TOKEN;

export default createApi({
  store, cards,
  sets: () => sets,
  community: url && token ? new Community(new RedisPosts(url, token), cards, env.ADMIN_KEY) : null,
  visitor: (req) => req.headers['x-forwarded-for'] || 'unknown', // Vercel sets this itself, so it can't be faked
  shared: 'public, max-age=0, s-maxage=21600',
});

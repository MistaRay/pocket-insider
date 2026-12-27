// Downloads new results into data/ and exits. Run by the scheduled GitHub job.
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Store } from '../lib/store.js';
import { Syncer } from '../lib/sync.js';
import { Cards } from '../lib/cards.js';

const MINUTES = +process.env.MAX_MINUTES || 40; // whatever is left is picked up by the next run
const dir = process.env.DATA_DIR || path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'data');
const store = new Store(dir), sync = new Syncer(store), cards = new Cards(dir);

await sync.loadSets();
await cards.refresh(sync.sets[0].start).catch((e) => console.error(`Card list: ${e.message}`));
const end = Date.now() + MINUTES * 6e4;
let failed = false;
sync.auto(+process.env.SYNC_SETS || 3);
while (sync.state.running && Date.now() < end) {
  await new Promise((r) => setTimeout(r, 1000));
  if (sync.state.error) { console.error(sync.state.error); failed = true; sync.state.error = null; }
}
console.log(`Saved ${sync.stored} tournaments.${sync.state.running ? ' Out of time; the next run continues.' : ''}`);
process.exit(failed && !sync.stored ? 1 : 0);

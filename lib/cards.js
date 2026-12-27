// The full card list for the deck builder, kept as a gzip file and never held in memory.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { page, unescape } from './limitless.js';

const KINDS = { Item: 'I', Tool: 'T', Supporter: 'U', Stadium: 'A' };

/** Rows of [set, number, name, kind, types]. kind: 0/1/2 = Pokémon stage, I/T/U/A = trainer. */
export function parseCards(html) {
  const out = [];
  for (const [, row] of html.matchAll(/<tr data-hover="[^"]*">([\s\S]*?)<\/tr>/g)) {
    const link = /\/cards\/(?:en\/)?([\w-]+)\/(\d+)"/.exec(row);
    const cells = [...row.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/g)].map((m) => unescape(m[1].replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim());
    if (!link || cells.length < 4) continue;
    const mon = /^((?:[A-Z] )*)(Basic|Stage 1|Stage 2)$/.exec(cells[3]);
    const kind = mon ? { Basic: '0', 'Stage 1': '1', 'Stage 2': '2' }[mon[2]] : KINDS[cells[3]] || 'I';
    out.push([link[1], link[2], cells[2], kind, mon ? mon[1].replace(/ /g, '') : '']);
  }
  return out;
}

export class Cards {
  constructor(dir) {
    this.file = path.join(dir, 'cards.json.gz');
    this.stamp = path.join(dir, 'cards-fetched.json');
  }

  get ready() { return fs.existsSync(this.file); }

  /** Refreshes weekly, or sooner when a set came out after the last refresh. */
  async refresh(newestSetDate) {
    let at = 0; // kept in a file, because copying a project resets file dates
    try { if (this.ready) at = JSON.parse(fs.readFileSync(this.stamp, 'utf8')); } catch { /* never fetched */ }
    if (Date.now() - at < 7 * 864e5 && at > Date.parse(newestSetDate) + 864e5) return;
    const cards = [];
    for (let n = 1; n < 20; n++) {
      const rows = parseCards(await page(`https://pocket.limitlesstcg.com/cards?q=lang:en&display=list&unique=cards&show=all&page=${n}`));
      cards.push(...rows);
      if (rows.length < 1000) break;
    }
    if (cards.length < 1000) throw new Error('The card list from Limitless looks incomplete');
    fs.writeFileSync(this.file + '.tmp', zlib.gzipSync(JSON.stringify(cards)));
    fs.renameSync(this.file + '.tmp', this.file);
    fs.writeFileSync(this.stamp, String(Date.now()));
  }

  read() { return JSON.parse(zlib.gunzipSync(fs.readFileSync(this.file)).toString('utf8')); }
}

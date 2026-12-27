# Pocket Insider

A Pokémon TCG Pocket Analysis site with three sections:

- **Meta**: tournament results from [Limitless](https://play.limitlesstcg.com) as tier lists, charts and matchup tables, one card set at a time.
- **Off-meta**: decks people really played, built around cards hardly anyone else uses.
- **Community**: decks shared by visitors, with a visual deck builder.

## Run it

Double-click `start.cmd`, or run `npm start` and open http://localhost:4173. Needs Node 18 or newer. There is nothing to install.

The newest set downloads by itself at launch. For an older set, choose it and select **Download this set**. Limitless limits how fast data can be fetched, so older sets with many events can take a while. The largest events come first, results show up as they arrive, and an interrupted download continues where it stopped.

## Put it online for free

- **Vercel** serves the site.
- **GitHub** keeps the code and runs `.github/workflows/update.yml` every 6 hours. It downloads new results into `data/` and commits them, and Vercel publishes each commit.
- **Upstash Redis**, added inside Vercel, stores community decks.

Setup:

1. On GitHub, create an empty **public** repository. Public ones get free scheduled jobs.
2. In this folder, run the commands below. Use the private "noreply" address from GitHub > Settings > Emails, because the address in a commit is visible to everyone.

   ```
   git init -b main
   git config user.name "YOUR-GITHUB-NAME"
   git config user.email "YOUR-NOREPLY-ADDRESS"
   git add .
   git commit -m "Pocket Insider"
   git remote add origin https://github.com/YOUR-GITHUB-NAME/pocket-insider.git
   git push -u origin main
   ```
3. On vercel.com, sign up with GitHub, choose **Add New > Project**, import the repository and deploy. Keep the suggested settings.
4. In the Vercel project, open **Storage**, add **Upstash for Redis** on the free plan and connect it to the project.
5. In **Settings > Environment Variables**, add `ADMIN_KEY` with a long random password. It lets you delete any community deck.
6. Under **Deployments**, redeploy the latest one so it picks up steps 4 and 5.
7. On GitHub, open **Actions > Update results > Run workflow** once to check that updates work.

Vercel's free plan is for personal, non-commercial sites, so no ads or paid features.

To remove someone's deck as the owner:

```
curl -X DELETE -H "Origin: https://YOUR-SITE" -H "x-delete-key: YOUR-ADMIN-KEY" https://YOUR-SITE/api/community/DECK-ID
```

Deck ids are in `/api/community`. On your own computer, community decks are files in `data/community/`; they are not uploaded.

Settings for running it yourself: `PORT`, `DATA_DIR`, `ADMIN_KEY` and `SYNC_SETS` (how many recent sets to keep up to date).

## Off-meta decks

A deck qualifies when it was played at least 3 times, is at most 1% of all decklists, isn't S or A tier, and at least 2 of its 20 cards appear in under 1% of all other lists. "Most unusual" sorts by how many such cards it has. Variants of a deck are counted together.

## Community decks

Decks must be legal: 20 cards, at most 2 with the same name, and a Basic Pokémon. The server checks this again. There are no accounts: the browser that shared a deck keeps a secret key that lets it delete the deck. Each visitor can share 5 decks an hour. Posts appear at once, without review, so check the page now and then once the site is public.

## How decks are ranked

| Number | Meaning |
|---|---|
| As played | Plain win rate. Mirror matches are left out and a tie counts as half a win. |
| Field-adjusted | Win rate if the deck met every other deck as often as that deck is played. Corrects for easy or hard pairings. |
| Proven win rate | The win rate we are 90% sure the deck beats. Few matches means a bigger discount. Tiers use this number. |

Tier cut-offs and the other constants are at the top of `public/stats.js`.

**Combine variants** groups decks by their lead Pokémon, as Limitless does. Select any deck for its variants, card choices, most played list and best finishes.

Differences from Limitless's own table: its win rate counts ties as non-wins and includes mirrors. Share here is a deck's part of all decks played, so a player with two decks in a dual-deck event counts twice. Events with custom rules, or fewer than 8 players, are left out.

## Why it uses little memory

- No framework or database: one small Node process. Each section's code and the card list load only when opened.
- Each tournament is reduced from about 700 KB to a few KB, then stored as one compressed file in `data/`.
- Reports read those files one at a time, so memory stays about the same however much history you keep.
- Finished reports are kept as files in `data/cache/`, not in memory.
- The Node heap is capped at 64 MB.

## Files

- `server.js`: runs the site on your computer; `api/index.js` and `vercel.json` run it on Vercel
- `scripts/update.js`: downloads new results once, for the scheduled job
- `lib/`: Limitless client, download queue, storage, reports, card list and community decks
- `public/`: the page; `stats.js` holds the ranking maths and `rules.js` the deck rules
- `test/`: run with `npm test`

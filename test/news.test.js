import test from 'node:test';
import assert from 'node:assert/strict';
import { shortName, leadStory, sideStories } from '../public/news.js';

const deck = (name, icons, o = {}) => ({ name, icons, score: 0.5, adj: 0.52, share: 0.02, games: 100, days: {}, vs: new Map(), ...o });

test('headline names join two Pokémon and drop "ex"', () => {
  for (const [name, icons, want] of [
    ['Hoopa ex Mega Sableye ex', ['hoopa', 'sableye-mega'], 'Hoopa and Mega Sableye'],
    ['Hydreigon Mega Absol ex', ['hydreigon', 'absol-mega'], 'Hydreigon and Mega Absol'],
    ['Magnezone Miraidon ex', ['magnezone', 'miraidon'], 'Magnezone and Miraidon'],
    ['Magnezone ex Magnezone', ['magnezone', 'magnezone'], 'Magnezone and Magnezone'],
    ['Lugia ex', ['lugia'], 'Lugia'],
    ['Odd Name', ['one', 'two'], 'Odd Name'],
  ]) assert.equal(shortName({ name, icons }), want);
});

test('the lead only claims what the win rate supports', () => {
  const lead = (score, share) => leadStory([deck('Lugia ex', ['lugia'], { score, share }), deck('Mew ex', ['mew'], { score: 0.4 })]);
  assert.match(lead(0.56, 0.01).mark, /stop winning/);
  assert.match(lead(0.56, 0.01).text, /only 1\.0% of decks.*Mew ex is next at 40\.0%/);
  assert.doesNotMatch(lead(0.56, 0.1).text, /only/);
  assert.match(lead(0.505, 0.1).mark, /might/);
  assert.match(lead(0.48, 0.1).mark, /no deck has proven/);
  assert.ok(leadStory([deck('Lugia ex', ['lugia'])]).text, 'works with a single deck');
});

test('side stories need real evidence', () => {
  const quiet = [deck('A', ['a'], { share: 0.1 }), deck('B', ['b'])];
  assert.deepEqual(sideStories(quiet, quiet, { 0: 50 }).map((s) => s.title), ['Expect to face A']);

  const a = deck('A', ['a'], { share: 0.1, vs: new Map([[1, [30, 10, 0]]]) }), b = deck('B', ['b'], { days: { 1: 2, 9: 30 }, vs: new Map([[0, [10, 30, 0]]]) });
  const titles = sideStories([a, b], [a, b], { 0: 100, 1: 100, 9: 200 }).map((s) => `${s.title}|${s.text}`);
  assert.match(titles[1], /More players turn to B\|.*1\.0%.*15\.0%/);
  assert.match(titles[2], /Bad news for B\|A won 75% of their 40 matches/);
  a.vs.set(1, [8, 2, 0]);
  assert.ok(!sideStories([a, b], [a, b], { 0: 100 }).some((s) => /Bad news/.test(s.title)), 'ten matches are not enough');
});

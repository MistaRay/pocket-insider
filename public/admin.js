// The /admin page. Every action is checked again on the server; hiding things here is only for looks.
import { $, h, num } from './dom.js';
import { saved, plural } from './community.js';

const shown = new Map(), picked = new Set();
let paused = false, talkPaused = false, total = 0;
const say = (text) => { $('notice').textContent = text; };

async function call(action, body) {
  const res = await fetch('/api/admin/' + action, body && { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  const data = await res.json();
  if (res.status === 401 && action !== 'sign-in') signedOut();
  if (!res.ok) throw Object.assign(new Error(data.error), { status: res.status });
  return data;
}
/** Runs a button's action once at a time, and shows what went wrong. */
const run = (button, work) => async (e) => {
  e?.preventDefault();
  button.disabled = true;
  try { await work(); } catch (err) { say(`${err.message}.`.replace(/\.\.$/, '.')); }
  button.disabled = false;
  tools();
};

function signedOut() {
  saved.set('admin-until', 0);
  shown.clear(); picked.clear();
  $('decks').replaceChildren();
  $('panel').hidden = $('sign-out').hidden = true;
  $('sign-in').hidden = false;
  $('password').focus();
}

function tools() {
  $('total').textContent = `${num(total)} ${total === 1 ? 'deck' : 'decks'}`;
  $('delete').textContent = picked.size ? `Delete ${picked.size} selected` : 'Delete selected';
  $('delete').disabled = !picked.size;
  $('all').checked = shown.size > 0 && picked.size === shown.size;
  $('all').disabled = !shown.size;
  $('pause-title').textContent = paused ? 'Sharing is paused' : 'Sharing is open';
  $('pause-note').textContent = paused ? 'Visitors can see decks but not add new ones.' : 'Anyone can add a deck. Pause this if you get spam.';
  $('pause').textContent = paused ? 'Open sharing' : 'Pause sharing';
  $('talk-title').textContent = talkPaused ? 'Comments are paused' : 'Comments are open';
  $('talk-note').textContent = talkPaused ? 'Visitors can read discussions but not write in them.' : 'Anyone can comment. To stop just one discussion, open its deck and lock it.';
  $('talk-pause').textContent = talkPaused ? 'Open comments' : 'Pause comments';
}

function row(p) {
  const box = h('input', { type: 'checkbox', 'aria-label': `Select ${p.title}`, onchange: () => { box.checked ? picked.add(p.id) : picked.delete(p.id); tools(); } });
  const button = h('button', {}, 'Delete');
  button.addEventListener('click', run(button, () => remove([p.id])));
  const el = h('article', { class: 'deck-row' }, box,
    h('div', {}, h('h3', {}, h('a', { href: '/#post/' + p.id }, p.title)), h('p', { class: 'by' }, `${p.author || 'Anonymous'}, ${new Date(p.date).toLocaleString()}, ${plural(p.votes, 'vote')}, ${plural(p.comments, 'comment')}`),
      p.message && h('p', { class: 'message' }, p.message),
      h('details', {}, h('summary', {}, 'Cards'), p.cards.map((c) => `${c[5]} ${c[2]}`).join(', '))),
    button);
  return { p, el, box };
}

function report(r) {
  const act = (label, action, sure) => {
    const button = h('button', {}, label);
    button.addEventListener('click', run(button, async () => {
      if (sure && !confirm(sure)) return;
      await call(action, { deck: r.deck, id: r.id });
      await loadReports();
      say(action === 'keep-comment' ? 'Kept the comment.' : 'Deleted the comment.');
    }));
    return button;
  };
  return h('article', { class: 'report' },
    h('p', { class: 'by' }, h('b', {}, r.name || 'Anonymous'), ' on ', h('a', { href: '/#post/' + r.deck }, r.title), `, ${plural(r.reports, 'report')}${r.hidden ? ', hidden now' : ''}`),
    h('p', { class: 'message' }, r.text),
    h('div', { class: 'actions' }, act('Keep', 'keep-comment'), act('Delete', 'delete-comment', "Delete this comment? This can't be undone.")));
}
async function loadReports() {
  const data = await call('reports');
  talkPaused = data.paused;
  $('reports').replaceChildren(...data.reports.map(report));
  if (!data.reports.length) $('reports').append(h('p', { class: 'muted' }, 'Nothing has been reported.'));
}

async function load(before) {
  const [data] = await Promise.all([call('decks' + (before ? `?before=${before}` : '')), !before && loadReports()]);
  if (!before) { shown.clear(); picked.clear(); $('decks').replaceChildren(); }
  ({ total, paused } = data);
  for (const p of data.posts) {
    const r = row(p);
    shown.set(p.id, r);
    $('decks').append(r.el);
  }
  if (!total) $('decks').replaceChildren(h('p', { class: 'blank' }, 'No decks have been shared yet.'));
  $('more').hidden = !data.more;
  $('sign-in').hidden = true;
  $('panel').hidden = $('sign-out').hidden = false;
  tools();
}

async function remove(ids) {
  const what = ids.length === 1 ? `"${shown.get(ids[0]).p.title}"` : `${ids.length} decks`;
  if (!confirm(`Delete ${what}? This can't be undone.`)) return;
  await call('delete', { ids });
  await load();
  say(`Deleted ${what}.`);
}

$('sign-in').addEventListener('submit', run($('sign-in').querySelector('button'), async () => {
  const { until } = await call('sign-in', { password: $('password').value });
  saved.set('admin-until', until); // shows Delete buttons on the community page too
  $('password').value = '';
  say('');
  await load();
}));
$('sign-out').addEventListener('click', run($('sign-out'), async () => { await call('sign-out', {}); signedOut(); say('Signed out.'); }));
$('pause').addEventListener('click', run($('pause'), async () => { ({ paused } = await call('pause', { paused: !paused })); say(''); }));
$('talk-pause').addEventListener('click', run($('talk-pause'), async () => { ({ paused: talkPaused } = await call('pause', { what: 'comments', paused: !talkPaused })); say(''); }));
$('delete').addEventListener('click', run($('delete'), () => remove([...picked].slice(0, 100))));
$('more').addEventListener('click', run($('more'), () => load([...shown.keys()].at(-1))));
$('all').addEventListener('change', () => {
  for (const [id, r] of shown) { r.box.checked = $('all').checked; r.box.checked ? picked.add(id) : picked.delete(id); }
  tools();
});

load().catch((e) => { if (e.status !== 401) say(`${e.message}.`); });

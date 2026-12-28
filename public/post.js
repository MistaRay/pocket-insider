// One community deck and its discussion.
import { $, h, getJson } from './dom.js';
import { saved, isAdmin, when, plural, send, once, voteButton, energyDot, hand, byline, copyButton, deleteButton } from './community.js';

let deck = null, talk = null, order = 'top';

/** Resolves to the deck's title, or null if the visitor has moved on. */
export async function renderPost(id) {
  const box = $('page-post');
  if (deck !== id) box.replaceChildren(h('p', { class: 'blank' }, 'Opening the deck…'));
  deck = id;
  let found;
  try { found = await getJson('/api/community/deck?id=' + id); } catch (e) {
    if (deck === id) box.replaceChildren(h('p', { class: 'blank' }, `Couldn't open it: ${e.message}. `, h('a', { href: '#community' }, 'See all community decks')));
    return null;
  }
  if (deck !== id) return null;
  talk = found;
  const p = talk.post;
  const status = h('span', { class: 'muted', role: 'status' });
  box.replaceChildren(
    h('a', { class: 'back', href: '#community' }, 'All community decks'),
    h('article', { class: 'post' },
      h('div', { class: 'post-text' },
        h('div', { class: 'fun-head' }, h('h2', {}, p.title), [...p.energy].map(energyDot)),
        byline(p),
        p.message && h('p', { class: 'message' }, p.message),
        h('div', { class: 'actions' },
          voteButton(p.id, undefined, p.votes, p.title),
          copyButton(p),
          h('button', { onclick: async () => { try { await navigator.clipboard.writeText(location.href); status.textContent = 'Link copied.'; } catch { status.textContent = 'Copy the link from the address bar.'; } } }, 'Copy link'),
          deleteButton(p, () => { location.hash = 'community'; }), status)),
      hand(p)),
    h('section', { class: 'letters' },
      h('div', { class: 'letters-head' }, h('h2', {}, 'Letters to the editor'), h('span', { id: 'letter-count', class: 'muted' }),
        h('label', {}, 'Sort by ', h('select', { id: 'letter-sort', onchange: (e) => { order = e.target.value; letters(); } }, h('option', { value: 'top', selected: order === 'top' }, 'Top'), h('option', { value: 'new', selected: order === 'new' }, 'New'))),
        isAdmin() && h('button', { class: 'admin-only', onclick: once(async () => { await send('admin/lock', { deck, locked: !talk.locked }); await renderPost(id); }) }, talk.locked ? 'Unlock comments' : 'Lock comments')),
      (talk.locked || talk.paused) && h('p', { class: 'notice' }, talk.locked ? 'This discussion is locked. You can still read it.' : 'Comments are paused right now. You can still read them.'),
      canWrite() && form(),
      h('div', { id: 'letters' })));
  letters();
  return p.title;
}
const canWrite = () => isAdmin() || !(talk.locked || talk.paused);

async function refresh() {
  const id = deck, found = await getJson('/api/community/deck?id=' + id);
  if (deck === id) { talk = found; letters(); }
}

/** Draws the comments only, so text being typed in the main box is never lost. */
function letters() {
  const by = order === 'new' ? (a, b) => (a.id < b.id ? 1 : -1) : (a, b) => b.votes - a.votes || (a.id < b.id ? -1 : 1);
  const answers = (id) => talk.comments.filter((c) => c.parent === id);
  const threads = talk.comments.filter((c) => !c.parent && (!c.removed || answers(c.id).length)).sort(by);
  $('letter-count').textContent = talk.post.comments ? plural(talk.post.comments, 'comment') : '';
  $('letters').replaceChildren(...threads.map((c) => h('div', { class: 'thread' }, letter(c), answers(c.id).length > 0 && h('div', { class: 'answers' }, answers(c.id).map(letter)))));
  if (!threads.length) $('letters').append(h('p', { class: 'blank' }, canWrite() ? 'No letters yet. Write the first one.' : 'No letters yet.'));
}

function letter(c) {
  const status = h('span', { class: 'muted', role: 'status' }), say = (text) => { status.textContent = text; };
  const remove = isAdmin() && !c.removed && h('button', { class: 'quiet admin-only', onclick: once(async () => {
    if (!confirm("Delete this comment? This can't be undone.")) return;
    await send('admin/delete-comment', { deck, id: c.id });
    await refresh();
  }, say) }, 'Delete');
  if (c.removed || c.hidden) {
    return h('article', { class: 'letter gone' }, h('p', {}, c.removed ? 'This comment was removed.' : 'Hidden after several reports, until the editor has a look.'), remove && h('div', { class: 'letter-actions' }, remove, status));
  }
  const name = c.editor ? 'Pocket Insider' : c.name || 'Anonymous', reported = () => !!saved.get('reported', {})[c.id];
  const el = h('article', { class: 'letter' },
    h('p', { class: 'by' }, h('b', {}, name), c.editor && h('span', { class: 'badge' }, 'Editor'), ` ${when(c.date)}`),
    h('p', { class: 'message' }, c.text),
    h('div', { class: 'letter-actions' },
      voteButton(deck, c.id, c.votes, `the comment by ${name}`),
      canWrite() && h('button', { class: 'quiet', onclick: () => {
        const open = el.querySelector('form');
        $('letters').querySelectorAll('form').forEach((f) => f.remove());
        if (open) return;
        const f = form(c.id, name);
        el.append(f);
        f.querySelector('textarea').focus();
      } }, 'Reply'),
      !c.editor && h('button', { class: 'quiet', disabled: reported(), onclick: async (e) => {
        if (!confirm('Report this comment to the editor?')) return;
        e.target.disabled = true;
        try {
          await send('community/report', { deck, id: c.id });
          saved.set('reported', { ...saved.get('reported', {}), [c.id]: 1 });
          e.target.textContent = 'Reported';
        } catch (err) { e.target.disabled = false; say(`${err.message}`); }
      } }, reported() ? 'Reported' : 'Report'),
      remove, status));
  return el;
}

function form(parent, to) {
  const admin = isAdmin();
  const text = h('textarea', { rows: parent ? 3 : 4, maxlength: 1000, required: true });
  const name = !admin && h('input', { maxlength: 24, autocomplete: 'nickname' });
  if (name) name.value = saved.get('nickname', '');
  const status = h('p', { class: 'muted', role: 'status' });
  const button = h('button', { class: 'primary' }, parent ? 'Post reply' : 'Post comment');
  const el = h('form', { class: 'write', onsubmit: async (e) => {
    e.preventDefault();
    button.disabled = true;
    status.textContent = 'Posting…';
    try {
      await send(admin ? 'admin/comment' : 'community/comment', { deck, parent, text: text.value, name: name ? name.value : '' });
      if (name) saved.set('nickname', name.value);
      text.value = '';
      status.textContent = 'Posted.';
      await refresh();
    } catch (err) {
      if (err.signedOut) { // carry on as a visitor, keeping what was typed
        const visitor = form(parent, to);
        visitor.querySelector('textarea').value = text.value;
        visitor.querySelector('[role=status]').replaceChildren('You are no longer signed in as admin, so nothing was posted. ', h('a', { href: '/admin' }, 'Sign in again'), ' or post it as a visitor.');
        return el.replaceWith(visitor);
      }
      status.textContent = err.message.replace(/\.?$/, '.');
    }
    button.disabled = false;
  } },
  h('label', { class: 'field' }, parent ? `Reply to ${to}` : 'Your comment', text),
  !parent && h('p', { class: 'note' }, "Be kind, stick to the deck, and don't share personal details like your full name, school or address. Comments appear right away and only the editor can remove them."),
  h('div', { class: 'write-foot' }, admin ? h('p', { class: 'by' }, 'Posting as ', h('b', {}, 'Pocket Insider'), h('span', { class: 'badge' }, 'Editor')) : h('label', { class: 'field' }, 'Nickname (optional)', name), button, status));
  return el;
}

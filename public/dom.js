// Small helpers shared by every page.

/** What the current filters show. */
export const state = { meta: null, decks: [], shown: [], query: null };

export const $ = (id) => document.getElementById(id);
export const pct = (x, d = 1) => (x * 100).toFixed(d) + '%';
export const num = (n) => n.toLocaleString('en-US');
export const day = (iso) => new Date(iso).toLocaleDateString(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** Tiny element builder. Text always goes in as text nodes, never as HTML. */
function build(ns, tag, props, kids) {
  const el = ns ? document.createElementNS('http://www.w3.org/2000/svg', tag) : document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v == null || v === false) continue;
    if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  el.append(...kids.flat(Infinity).filter((x) => x != null && x !== false));
  return el;
}
export const h = (tag, props, ...kids) => build(false, tag, props, kids);
export const s = (tag, props, ...kids) => build(true, tag, props, kids);

export const iconUrl = (name) => `https://r2.limitlesstcg.net/pokemon/gen9/${encodeURIComponent(name)}.png`;
export const icons = (d) => h('span', { class: 'icons' }, d.icons.slice(0, 2).map((i) => h('img', {
  src: iconUrl(i), alt: '', loading: 'lazy', width: 32, height: 32,
  onerror: (e) => e.target.remove(),
})));

// ---------- tooltip ----------
const tip = $('tip');
function showTip(e, title, text) {
  tip.replaceChildren(h('b', {}, title), text);
  // An open dialog sits in the top layer, so the tooltip has to live inside it.
  ($('deck').open ? $('deck') : document.body).append(tip);
  tip.hidden = false;
  const box = e.currentTarget.getBoundingClientRect();
  const x = e.clientX || box.right, y = e.clientY || box.top;
  const w = tip.offsetWidth, t = tip.offsetHeight;
  tip.style.transform = `translate(${Math.max(8, x + 14 + w > innerWidth - 8 ? x - w - 14 : x + 14)}px, ${Math.max(8, Math.min(y + 14, innerHeight - t - 8))}px)`;
}
export const hideTip = () => { tip.hidden = true; };
export const tipped = (title, text) => ({
  onpointermove: (e) => showTip(e, title, text), onpointerleave: hideTip,
  onfocus: (e) => showTip(e, title, text), onblur: hideTip,
});
addEventListener('scroll', hideTip, { passive: true });

export async function getJson(url, options) {
  const res = await fetch(url, options);
  const data = await res.json();
  if (!res.ok) throw new Error(data.error || res.statusText);
  return data;
}

const ART = 'https://limitlesstcg.nyc3.cdn.digitaloceanspaces.com/pocket';
/** A card picture that falls back to its name if the image is missing. */
export const cardArt = (set, number, name) => h('img', {
  class: 'art', src: `${ART}/${encodeURIComponent(set)}/${encodeURIComponent(set)}_${String(number).padStart(3, '0')}_EN_SM.webp`,
  alt: name, title: name, loading: 'lazy', decoding: 'async', width: 367, height: 512,
  onerror: (e) => e.target.replaceWith(h('span', { class: 'art missing' }, name)),
});

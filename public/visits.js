// Counts visits with Vercel Web Analytics, on the hosted site only. No cookies.
// Sections live after the # in the address, which Vercel can't see, so each one is reported here.
const hosted = !['localhost', '127.0.0.1'].includes(location.hostname);
let last = null;

if (hosted) {
  window.va ??= (...call) => { (window.vaq ??= []).push(call); }; // kept until the script has loaded
  const script = document.createElement('script');
  script.src = '/_vercel/insights/script.js';
  script.defer = true;
  script.dataset.disableAutoTrack = '1';
  document.head.append(script);
}

/** route groups pages of the same kind, such as every community deck. */
export function countVisit(path, route = path) {
  if (!hosted || path === last) return;
  last = path;
  window.va('pageview', { path, route });
}

// Served as a same-origin classic script in <head>, before the client's module script.
(() => {
  const log = (window.__probeLog = []);
  const tabOf = () => new URLSearchParams(location.hash.split('?')[1] ?? '').get('tab') ?? location.hash.split('?')[0];
  let current = null;
  const check = (via) => {
    if (tabOf() !== current) log.push({ tab: (current = tabOf()), via });
  };
  for (const name of ['pushState', 'replaceState']) {
    const original = history[name];
    history[name] = function (...args) {
      original.apply(this, args);
      check(name);
    };
  }
  addEventListener('popstate', () => check('popstate'));
  addEventListener('hashchange', () => check('hashchange'));
  const fetchOriginal = window.fetch;
  window.fetch = async (...args) => {
    const res = await fetchOriginal(...args);
    log.push({ tab: current, request: res.headers.get('X-Loghub-Route') });
    return res;
  };
  check('load');
})();

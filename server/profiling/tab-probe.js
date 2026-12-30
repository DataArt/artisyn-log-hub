'use strict';
/**
 * The browser probe of the profiling mode: a classic script, first in `<head>`, that the server adds
 * to `index.html` only while the mode is on. For the page load and for every switch of a session tab
 * it counts the requests and the walks over the log lines, and sends the numbers to the server.
 *
 * Raw URLs are compared here and never sent: a request is named by the route template that the server
 * returns in `X-Loghub-Route`. The page always gets the original result, and an error of the probe
 * itself is swallowed by `guard`.
 */
(() => {
  const SUMMARY_PATH = '/api/v1/perf/tab-summary';
  const PAGE_LOAD = 'page-load';
  /** Without a request, a walk or a script load for this long, the next idle moment ends the activation. */
  const QUIET_MS = 500;
  const SEND_EVERY_MS = 5_000;
  // Limits of the route: 50 records, 100 requests in a record, a body of 16 KB.
  const MAX_RECORDS = 50;
  const MAX_REQUESTS = 100;
  const MAX_RECORDS_LENGTH = 16_000;

  function guard(fn) {
    try {
      return fn();
    } catch {
      return undefined;
    }
  }

  // ---- Sending ----

  const queue = [];
  let sendTimer;

  /** The next request body, within the limits of the route; undefined when nothing is left. */
  function takeBody() {
    const batch = [];
    let length = 0;
    while (queue.length > 0 && batch.length < MAX_RECORDS) {
      length += queue[0].length + 1;
      if (batch.length > 0 && length > MAX_RECORDS_LENGTH) break;
      batch.push(queue.shift());
    }
    return batch.length > 0 ? `{"records":[${batch.join(',')}]}` : undefined;
  }

  function sendAll(send) {
    clearTimeout(sendTimer);
    sendTimer = undefined;
    for (let body = takeBody(); body !== undefined; body = takeBody()) send(body);
  }

  /** Through the page's own `fetch`: in a VS Code frame it adds the identity. */
  function sendBatch(body) {
    window
      .fetch(SUMMARY_PATH, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body,
        keepalive: true,
      })
      .catch(() => {});
  }

  function sendOnUnload(body) {
    navigator.sendBeacon(SUMMARY_PATH, new Blob([body], { type: 'application/json' }));
  }

  /** Requests by route, the most repeated first. One that got no route template is left out. */
  function requestsOf(activation) {
    const routes = new Map();
    for (const { method, template, count } of activation.requests.values()) {
      if (template === null) continue;
      const route = `${method} ${template}`;
      const sum = routes.get(route) ?? { route, count: 0, repeats: 0 };
      sum.count += count;
      sum.repeats = Math.max(sum.repeats, count);
      routes.set(route, sum);
    }
    return [...routes.values()].sort((a, b) => b.repeats - a.repeats).slice(0, MAX_REQUESTS);
  }

  function enqueue(activation) {
    activation.recorded = true;
    unrecorded.delete(activation);
    const record = {
      tab: activation.tab,
      requests: requestsOf(activation),
      walks: Math.max(0, ...activation.walks.values()),
    };
    let json = JSON.stringify(record);
    while (json.length > MAX_RECORDS_LENGTH) {
      record.requests.pop();
      json = JSON.stringify(record);
    }
    queue.push(json);
    sendTimer ??= setTimeout(() => guard(() => sendAll(sendBatch)), SEND_EVERY_MS);
  }

  // ---- Activations ----

  /** The one being measured; undefined between activations. */
  let current;
  /** Those without a record yet: the current one and the ended ones that wait for an answer. */
  const unrecorded = new Set();

  function start(tab) {
    end();
    if (document.visibilityState === 'hidden') return;
    current = {
      tab,
      /** `<method> <URL>` -> `{ method, template, count }`; in memory only. */
      requests: new Map(),
      /** Log array -> walks. */
      walks: new Map(),
      /** Requests, bodies and scripts still loading. */
      open: 0,
      /** Grows with everything that happens, so that a planned end can see it is outdated. */
      events: 0,
      recorded: false,
    };
    unrecorded.add(current);
    touch(current);
  }

  /** Ends the current activation. Its record waits for the answers that name the routes. */
  function end() {
    const activation = current;
    current = undefined;
    if (activation?.open === 0) enqueue(activation);
  }

  const whenIdle = window.requestIdleCallback ?? ((fn) => setTimeout(fn));

  /** Notes that something happened and plans the end for when nothing more does. */
  function touch(activation) {
    const event = ++activation.events;
    // Before the `load` event the application may not have started.
    if (activation.open > 0 || document.readyState !== 'complete') return;
    const isLast = () => activation === current && activation.events === event;
    setTimeout(() => {
      if (isLast()) whenIdle(() => guard(() => isLast() && end()));
    }, QUIET_MS);
  }

  /** Keeps the activation open until the returned function is called. */
  function hold(activation) {
    activation.open++;
    activation.events++;
    let held = true;
    return () =>
      guard(() => {
        if (!held) return;
        held = false;
        activation.open--;
        if (activation === current) touch(activation);
        else if (activation.open === 0 && !activation.recorded) enqueue(activation);
      });
  }

  // ---- Tab changes ----

  /**
   * The session tab in the address, `#/repos/1?session=…&tab=logs`; undefined without a session.
   * The default tab, summary, is not in the address.
   */
  function sessionTab() {
    const query = location.hash.split('?')[1];
    const params = new URLSearchParams(query);
    if (!params.has('session')) return undefined;
    const tab = params.get('tab') ?? '';
    return /^[a-z0-9-]{1,40}$/.test(tab) ? tab : 'summary';
  }

  let shownTab;

  function onAddress() {
    const tab = sessionTab();
    if (tab === shownTab) return;
    shownTab = tab;
    if (tab === undefined) end();
    else start(tab);
  }

  function watchAddress() {
    for (const name of ['pushState', 'replaceState']) {
      const original = history[name];
      history[name] = function (...args) {
        const result = original.apply(this, args);
        guard(onAddress);
        return result;
      };
    }
    // Registered before the router's own listeners, so the activation starts before the rendering.
    addEventListener('popstate', () => guard(onAddress));
    addEventListener('hashchange', () => guard(onAddress));
  }

  // ---- Requests ----

  /** A body is read after the answer has arrived; a large log takes long to download. */
  function holdWhileRead(activation, response) {
    for (const name of ['arrayBuffer', 'blob', 'json', 'text']) {
      const original = response[name];
      response[name] = function (...args) {
        const body = original.apply(this, args);
        guard(() => {
          const release = hold(activation);
          body.then(release, release);
        });
        return body;
      };
    }
  }

  function countRequest(activation, url, method, answer) {
    const key = `${method} ${url.href}`;
    const request = activation.requests.get(key) ?? { method, template: null, count: 0 };
    request.count++;
    activation.requests.set(key, request);
    const release = hold(activation);
    answer.then((response) => {
      guard(() => {
        request.template ??= response.headers.get('X-Loghub-Route');
        if (activation === current) holdWhileRead(activation, response);
      });
      release();
    }, release);
  }

  function watchFetch() {
    const original = window.fetch;
    window.fetch = (...args) => {
      const answer = original.apply(window, args);
      guard(() => {
        if (current === undefined) return;
        const [input, init] = args;
        const isRequest = input instanceof Request;
        const url = new URL(isRequest ? input.url : input, document.baseURI);
        if (url.pathname === SUMMARY_PATH) return;
        const method = init?.method ?? (isRequest ? input.method : 'GET');
        countRequest(current, url, method.toUpperCase(), answer);
      });
      return answer;
    };
  }

  // ---- Script loads ----

  /** The first opening of a tab loads its code: Vite adds a `<link>` for each file to `<head>`. */
  function watchScripts() {
    new MutationObserver((mutations) =>
      guard(() => {
        for (const node of mutations.flatMap(({ addedNodes }) => [...addedNodes])) {
          if (current === undefined) return;
          if (!(node instanceof HTMLLinkElement) || node.rel !== 'modulepreload') continue;
          const release = hold(current);
          node.addEventListener('load', release);
          node.addEventListener('error', release);
        }
      }),
    ).observe(document.head, { childList: true });
  }

  // ---- Start ----

  function onUnload() {
    current = undefined;
    // Requests that got no answer have no route and are left out.
    for (const activation of unrecorded) enqueue(activation);
    sendAll(sendOnUnload);
  }

  guard(() => {
    // The log-line walk marker of the client, `markLogWalk`.
    window.__loghubTabProbe = {
      walk: (lines) =>
        guard(() => {
          if (current === undefined) return;
          current.walks.set(lines, (current.walks.get(lines) ?? 0) + 1);
          touch(current);
        }),
    };
    shownTab = sessionTab();
    start(PAGE_LOAD);
    watchAddress();
    watchFetch();
    watchScripts();
    addEventListener('load', () => guard(() => current && touch(current)));
    addEventListener('pagehide', () => guard(onUnload));
    document.addEventListener('visibilitychange', () =>
      guard(() => {
        if (document.visibilityState === 'hidden') end();
      }),
    );
  });
})();

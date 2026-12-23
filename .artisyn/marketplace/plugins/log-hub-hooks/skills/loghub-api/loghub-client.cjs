'use strict';
/**
 * The API client for the scripts of the `loghub-api` skill. `pat-connect.js prepare` copies it into
 * the scripts folder and overwrites it each time: put your own code into other files.
 *
 *   const get = require('./loghub-client.cjs').connect(serverUrl, tokenFile);
 *   const me = await get('/api/v1/auth/me');
 */
const fs = require('node:fs');

const MAX_ATTEMPTS = 5;

/**
 * Returns a function that GETs an API path and throws on anything but success; the error has the
 * HTTP `status`. It waits and repeats on 429. The token is read from its file and never shown.
 * @param {string} serverUrl
 * @param {string} tokenFile
 */
exports.connect = (serverUrl, tokenFile) => {
  const headers = { Authorization: `Bearer ${fs.readFileSync(tokenFile, 'utf8').trim()}` };
  return async function get(path, query = {}) {
    const url = new URL(serverUrl.replace(/\/+$/, '') + path);
    for (const [name, value] of Object.entries(query)) {
      for (const item of [value].flat()) url.searchParams.append(name, item);
    }
    for (let attempt = 1; ; attempt++) {
      const res = await fetch(url, { headers, redirect: 'error' });
      if (res.ok) return res.json();
      const body = await res.json().catch(() => ({}));
      if (res.status !== 429 || attempt === MAX_ATTEMPTS) {
        const error = new Error(`${res.status} ${body.error || ''} ${body.message || ''} for ${url.pathname}${url.search}`);
        throw Object.assign(error, { status: res.status });
      }
      await new Promise((done) => setTimeout(done, 1000 * (Number(res.headers.get('retry-after')) || 1)));
    }
  };
};

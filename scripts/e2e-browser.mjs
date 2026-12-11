/* eslint-disable no-console */
// Real-browser checks for the built package. Jest can't load Puppeteer (ESM-only), so
// the unit tests mock it; this runs real Chrome against a local server instead.
// Run with `npm run test:browser` (builds first).

import dns from 'node:dns';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Chrome resolves *.localhost to loopback itself. Telling Node's lookup that this host is
// public lets a locally served page pass the start-URL check, so we can watch the guard
// handle the private requests the page makes.
const PUBLIC_LOOKING_HOST = 'scraper-e2e.localhost';
const realLookup = dns.promises.lookup;
dns.promises.lookup = (host, options) =>
  host === PUBLIC_LOOKING_HOST
    ? Promise.resolve([{ address: '93.184.215.14', family: 4 }])
    : realLookup(host, options);

const { WebScraper } = await import(
  pathToFileURL(path.join(root, 'dist', 'mjs', 'index.mjs')).href
);

let secretHits = 0;
const server = http.createServer((req, res) => {
  if (req.url.startsWith('/secret')) {
    secretHits++;
    res.end('secret');
    return;
  }
  const { port } = server.address();
  res.setHeader('content-type', 'text/html');
  res.end(`<!doctype html>
    <h1 id="title"></h1>
    <p class="static">static text</p>
    <p id="viewport"></p>
    <img src="http://127.0.0.1:${port}/secret.png">
    <script>
      document.getElementById('title').textContent = 'rendered by JS';
      document.getElementById('viewport').textContent = String(window.innerWidth);
      fetch('http://127.0.0.1:${port}/secret').catch(() => {});
    </script>`);
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const { port } = server.address();
const pageUrl = `http://${PUBLIC_LOOKING_HOST}:${port}/page`;
const rules = { title: '#title', text: '.static', missing: '#nope' };

const failures = [];
const check = (ok, message) => {
  console.log(`${ok ? '✔' : '✖'} ${message}`);
  if (!ok) failures.push(message);
};

try {
  secretHits = 0;
  const data = await new WebScraper({ throttle: 0, rules }).scrape(pageUrl);
  check(
    data.title === 'rendered by JS',
    `extracts JS-rendered content (got ${JSON.stringify(data.title)})`,
  );
  check(data.text === 'static text', 'extracts static content');
  check(data.missing === null, 'returns null for a missing selector');
  check(
    secretHits > 0,
    `control: without the guard the page reaches the private address (${secretHits} hits)`,
  );

  secretHits = 0;
  const guarded = await new WebScraper({
    throttle: 0,
    rules,
    blockPrivateNetworks: true,
  }).scrape(pageUrl);
  check(
    guarded.title === 'rendered by JS',
    'with blockPrivateNetworks, public requests still load and render',
  );
  check(
    secretHits === 0,
    `with blockPrivateNetworks, the page's private requests are aborted (${secretHits} hits)`,
  );

  const viewportRules = { width: '#viewport' };
  const defaultView = await new WebScraper({
    throttle: 0,
    rules: viewportRules,
  }).scrape(pageUrl);
  const customView = await new WebScraper({
    throttle: 0,
    rules: viewportRules,
    launchOptions: { defaultViewport: { width: 777, height: 555 } },
  }).scrape(pageUrl);
  check(
    customView.width === '777' && defaultView.width !== '777',
    `launchOptions reach Chrome (viewport ${defaultView.width} by default, ${customView.width} with launchOptions)`,
  );

  const blockedStart = await new WebScraper({
    throttle: 0,
    blockPrivateNetworks: true,
  })
    .scrape(`http://127.0.0.1:${port}/page`)
    .then(
      () => 'not blocked',
      (err) => err.message,
    );
  check(
    /Blocked request to a private network address/.test(blockedStart),
    'with blockPrivateNetworks, a private start URL is rejected',
  );
} catch (err) {
  check(false, `unexpected error: ${err.stack ?? err}`);
} finally {
  server.close();
}

if (failures.length) {
  console.error(`\n✖ browser e2e failed (${failures.length})`);
  process.exit(1);
}
console.log('\n✔ browser e2e passed');

// Security read of the pilot build (26 Dec 2026), two low findings: the public app had no content
// security policy (the site server sends one as a header; GitHub Pages sends none), and nothing kept
// another site from showing the app in a frame. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = (p) => readFileSync(fileURLToPath(new URL(p, import.meta.url)), 'utf8');
const HTML = read('../../web/app/index.html');
const SERVER = read('../../tools/ospeli-server/site-server.mjs');
const CSS = read('../../web/app/app.css');
const BOOT = read('../../web/app/boot.js');

test('the app page carries the site server\'s content security policy as a meta tag, before any script', () => {
  const meta = HTML.match(/<meta http-equiv="Content-Security-Policy" content="([^"]+)">/);
  assert.ok(meta, 'a CSP meta tag in web/app/index.html');
  assert.ok(HTML.indexOf(meta[0]) < HTML.indexOf('<script'), 'before the first script');
  const header = SERVER.match(/STATIC_HEADERS = \{[^}]*'Content-Security-Policy': "([^"]+)"/)[1];
  // frame-ancestors is not read from a meta tag (the browser says so in the console), so it is left out there.
  const want = header.split(';').map((s) => s.trim()).filter((s) => !s.startsWith('frame-ancestors')).join('; ');
  assert.equal(meta[1], want, 'the same policy as the site server, less frame-ancestors');
  assert.match(meta[1], /object-src 'none'/);
  assert.doesNotMatch(meta[1], /script-src[^;]*'unsafe-inline'/);
});

test('a framed app hides itself: boot.js marks the page and the style sheet hides everything but one line', () => {
  assert.match(BOOT, /window\.top !== window\.self/);
  assert.match(BOOT, /setAttribute\('data-framed'/);
  assert.match(CSS, /html\[data-framed\] body > \*/);
});

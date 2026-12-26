// 26 Dec 2026: every preview (web/demo/<id>/) carries the public site's own header, one badge that says
// what it is, and a link back to its module's page. The previews keep their styles inside each page, so
// this holds them to the home page's header and to each other.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, existsSync } from 'node:fs';

const web = new URL('../../web/', import.meta.url);
const read = (p) => readFileSync(new URL(p, web), 'utf8');
const ids = readdirSync(new URL('demo/', web), { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
const header = (html) => html.match(/<header class="site-head">.*?<\/header>/s)?.[0];
const home = header(read('index.html')).replace(/href="(?:\.\/)?([^"]*)"/g, 'href="../../$1"').replace('href="../../areas/"', 'href="../../areas/" aria-current="true"');
const css = (html) => html.match(/\/\* Header, link back and badge: .*?\n(?:.*\n)*?@media \(max-width: 720px\) \{ \.site-head .*\n/)?.[0];

test('every preview has the public site\'s header, in the same style', () => {
  assert.ok(ids.length >= 28);
  const first = css(read(`demo/${ids[0]}/index.html`));
  assert.ok(first);
  for (const id of ids) {
    const html = read(`demo/${id}/index.html`);
    assert.equal(header(html), home, `${id}: header`);
    assert.equal(css(html), first, `${id}: header style`);
  }
});

// Built in the app: their previews are pictures of something that works, not of a plan.
const IN_APP = ['bed-board', 'process-map'];
test('every preview says it is one, in its badge and its title, and links back to its module\'s page', () => {
  for (const id of ids) {
    const html = read(`demo/${id}/index.html`), main = html.split('<main class="wrap" id="content">')[1].slice(0, 600);
    const [, slug] = main.match(/<a class="crumb" href="\.\.\/\.\.\/areas\/([a-z-]+)\/">Back to [^<]+<\/a>/) || [];
    assert.ok(slug && existsSync(new URL(`areas/${slug}/index.html`, web)), `${id}: link back`);
    const built = IN_APP.includes(id);
    assert.ok(main.includes(`<span class="badge">${built ? 'Preview' : 'Preview of the full plan, not built yet'} · Made-up data</span>`), `${id}: badge`);
    assert.match(html, built ? /<title>[^<]*\bdemo\b[^<]*<\/title>/ : /<title>[^<]+: preview of the full plan · Ospeli<\/title>/, `${id}: title`);
  }
});

test('a rounded switch draws the keyboard focus ring inside itself, where it is not cut off', () => {
  for (const id of ids) {
    const html = read(`demo/${id}/index.html`);
    for (const [, sw] of html.matchAll(/^\.(roles|seg|shelves) \{[^}]*overflow: hidden/gm)) {
      assert.match(html, new RegExp(`\\.${sw} button:focus-visible[^{]*\\{ outline-offset: -5px; border-radius: inherit; \\}`), `${id}: .${sw}`);
    }
  }
});

test('every preview starts with a "Skip to content" link, as the public pages do', () => {
  for (const id of ids) {
    const html = read(`demo/${id}/index.html`);
    assert.match(html, /<body>\n<a class="skip" href="#content">Skip to content<\/a>\n/, `${id}: first on the page`);
    assert.equal(html.split('id="content"').length, 2, `${id}: one place it goes to`);
    assert.match(html, /^a\.skip:focus \{ left: 12px; \}$/m, `${id}: shown when it has the focus`);
  }
});

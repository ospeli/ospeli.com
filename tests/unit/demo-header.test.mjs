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

test('every preview says it is one, and links back to its module\'s page', () => {
  for (const id of ids) {
    const main = read(`demo/${id}/index.html`).split('<main class="wrap">')[1].slice(0, 600);
    const [, slug] = main.match(/<a class="crumb" href="\.\.\/\.\.\/areas\/([a-z-]+)\/">Back to [^<]+<\/a>/) || [];
    assert.ok(slug && existsSync(new URL(`areas/${slug}/index.html`, web)), `${id}: link back`);
    assert.ok(main.includes('<span class="badge">Preview, not built yet · Made-up data</span>'), `${id}: badge`);
  }
});

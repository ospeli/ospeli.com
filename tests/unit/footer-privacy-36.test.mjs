// Issue #36 item 2 (site review, 10 Nov): the fonts are self-hosted, so the footer of the public
// site pages says in one line that the page loads nothing from other sites. The second test keeps
// that line true: no public page outside the app may load a script, style, font, image or frame
// from another site (links people click and the canonical address are not loads).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const WEB = fileURLToPath(new URL('../../web/', import.meta.url));
const read = (p) => readFileSync(path.join(WEB, p), 'utf8');
const NOTE = 'Privacy: this page loads nothing from other sites, not even fonts.';

function htmlUnder(dir, out = []) {
  for (const name of readdirSync(path.join(WEB, dir))) {
    const rel = path.posix.join(dir, name);
    if (rel === 'app') continue;
    if (statSync(path.join(WEB, rel)).isDirectory()) htmlUnder(rel, out);
    else if (rel.endsWith('.html')) out.push(rel);
  }
  return out;
}

const areaPages = htmlUnder('areas');
const sitePages = ['index.html', 'start/index.html', 'start/sheets/index.html', '404.html', 'privacy/index.html', ...areaPages];

test('#36: there are area pages to check', () => { assert.ok(areaPages.length >= 30, `${areaPages.length} area pages`); });

for (const page of sitePages) {
  test(`#36: ${page} has the one-line privacy note in its footer`, () => {
    const html = read(page);
    const foot = html.match(/<footer[\s\S]*?<\/footer>/);
    assert.ok(foot, 'footer found');
    assert.ok(foot[0].includes(`<span class="privacy">${NOTE}</span>`), 'privacy note in the footer');
  });
}

const OFFSITE = [
  /<(?:script|img|iframe|source|video|audio|embed)\b[^>]*\s(?:src|srcset|poster)=["'](?:https?:)?\/\//i,
  /<link\b(?![^>]*\brel=["'](?:canonical|alternate)["'])[^>]*\shref=["'](?:https?:)?\/\//i,
  /url\(\s*["']?(?:https?:)?\/\//i,
  /@import\s+(?:url\()?\s*["']?(?:https?:)?\/\//i,
];
test('#36: the shared stylesheet loads nothing from other sites', () => {
  for (const rx of OFFSITE) assert.doesNotMatch(read('site.css'), rx);
});
for (const page of htmlUnder('')) {
  test(`#36: ${page} loads nothing from other sites`, () => {
    const html = read(page);
    for (const rx of OFFSITE) assert.doesNotMatch(html, rx);
  });
}

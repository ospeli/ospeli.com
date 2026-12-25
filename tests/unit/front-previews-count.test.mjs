// Issue #70 item 2: what the site says about previews is true and countable. The overview's "18 more"
// lines are gone (25 Dec 2026); the Modules list is the only list. Every preview on it opens a real demo
// folder, every demo folder is either a preview or the earlier sketch of a module now in the app, and a
// sketch is only ever linked as "not built yet".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync, statSync } from 'node:fs';

const web = new URL('../../web/', import.meta.url);
const read = (p) => readFileSync(new URL(p, web), 'utf8');
const demos = readdirSync(new URL('demo/', web)).filter((d) => statSync(new URL(`demo/${d}`, web)).isDirectory());
const list = read('areas/index.html');
const slugs = (word) => [...list.match(new RegExp(`<section class="group[^"]*"[^>]*data-status="${word}"[\\s\\S]*?</section>`))[0].matchAll(/<li><a href="([a-z0-9-]+)\/">/g)].map((m) => m[1]);
// The old standalone pages of the modules that are in the app (issues #118, #315, #270).
const SKETCHES = ['bed-board', 'process-map', 'support-tasks', 'stores-stock', 'feedback', 'facilities', 'transport', 'clinics', 'diagnostics', 'pharmacy',
  'maternity', 'critical-care', 'community', 'public-health'];

test('#70: every module on the Preview list opens its own demo, and no demo is missing from the site', () => {
  const opened = slugs('Preview').map((s) => read(`areas/${s}/index.html`).match(/<a class="btn" href="\.\.\/\.\.\/demo\/([a-z-]+)\/"/)[1]);
  assert.equal(new Set(opened).size, opened.length, 'no two previews open the same demo');
  assert.deepEqual([...opened].sort(), demos.filter((d) => !SKETCHES.includes(d)).sort());
});

test('#70: all 30 modules are on the list once', () => {
  const all = [...slugs('In the app'), ...slugs('Early version'), ...slugs('Preview')];
  assert.equal(new Set(all).size, all.length);
  assert.equal(all.length, JSON.parse(read('areas/areas.json')).length);
});

test('#88: a sketch of a module in the app is linked only as "not built yet"', () => {
  for (const s of [...slugs('In the app'), ...slugs('Early version')]) {
    for (const m of read(`areas/${s}/index.html`).matchAll(/<a [^>]*href="\.\.\/\.\.\/demo\/([a-z-]+)\/"[^>]*>([^<]*)<\/a>/g)) {
      assert.ok(SKETCHES.includes(m[1]), m[1]);
      assert.equal(m[2], 'See the fuller preview (not built yet)');
    }
  }
});

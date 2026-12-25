// Issue ospeli/ospeli#22, points 4 and 5. They were rules for the overview page (now a redirect); the
// home page and the Modules list say these things now, so they are checked there.
// Point 5: no public list starts with beds; beds is one module among equals and process mapping leads.
// Point 4: no claim beyond what is built. Playbooks are not started (docs/MODULE-STATUS.md, X2), so they
// are a preview and never "built in". Hospital structure cannot be edited on screen, so nothing says it
// "is configured once". An uncited measure ("most of the effort") is not stated as a fact.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const web = (p) => readFileSync(new URL(`../../web/${p}`, import.meta.url), 'utf8');
const list = web('areas/index.html');
const home = web('index.html');
const group = (word) => list.match(new RegExp(`<section class="group[^"]*"[^>]*data-status="${word}"[\\s\\S]*?</section>`))[0];

test('#22 point 5: process mapping leads the Modules list, and no public list starts with beds', () => {
  for (const word of ['In the app', 'Early version', 'Preview']) {
    const first = group(word).match(/<li><a href="([^"]+)\/"><h3>([^<]+)/);
    assert.doesNotMatch(first[2], /\bbeds?\b/i, `${word}: ${first[2]}`);
    if (word === 'In the app') assert.equal(first[1], 'process-mapping');
  }
  assert.doesNotMatch(home.match(/<ul class="links">\s*<li><a[^>]*>([^<]+)/)[1], /\bbeds?\b/i, 'the home page\'s areas');
  assert.match(home.match(/<a class="btn" href="([^"]+)"/)[1], /^app\/#\/process\//, 'the one filled button opens process mapping');
});

test('#22 point 4: playbooks (not started) are a preview, never "built in"', () => {
  assert.match(group('Preview'), /<a href="playbooks\/">/);
  assert.match(web('areas/playbooks/index.html'), /Not built yet\./);
  for (const p of [home, list]) assert.doesNotMatch(p, /playbooks? (?:is |are )?built in/i);
});

test('#22 point 4: no uncited measure and no set-up claim beyond what is built', () => {
  for (const p of [home, list, web('privacy/index.html')]) {
    assert.doesNotMatch(p, /are configured once/);
    assert.doesNotMatch(p, /Most of the effort/);
    assert.doesNotMatch(p, /Ospeli already knows it/);
  }
});

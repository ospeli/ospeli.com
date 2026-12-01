// Issue ospeli/ospeli#22, points 4 and 5, on the overview page (web/overview.html, the old front page).
// Point 5: the sample card must not list beds first; beds is one module among equals.
// Point 4: no claim beyond what is built. Playbooks are not started (docs/MODULE-STATUS.md, X2;
// the roadmap plans them for January 2027), so the page must not call them "built in" or describe
// them in the present tense. Hospital structure cannot yet be edited on screen (departments.js: "a
// site cannot edit them on screen yet"), so its set-up is "designed to", not "is". "Most of the effort
// ... goes into explaining the hospital" is an uncited measure; it is framed as an observation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const page = readFileSync(new URL('../../web/overview.html', import.meta.url), 'utf8');
const section = (id) => page.slice(page.indexOf(`id="${id}"`), page.indexOf('</section>', page.indexOf(`id="${id}"`)));

test('#22 point 5: the overview sample card does not list beds first', () => {
  const board = page.slice(page.indexOf('class="board"'), page.indexOf('class="queue"'));
  const ops = [...board.matchAll(/<span class="op-k">([^<]+)<\/span>/g)].map((m) => m[1]);
  assert.equal(ops.length, 4);
  assert.notEqual(ops[0], 'Beds', `card order: ${ops.join(', ')}`);
  assert.equal(ops[0], 'Process maps', 'process mapping leads, as the home page does');
  const queue = page.slice(page.indexOf('class="queue"'), page.indexOf('</div>\n      </div>', page.indexOf('class="queue"')));
  const keys = [...queue.matchAll(/<span class="key">([^<]+)<\/span>/g)].map((m) => m[1]);
  assert.notEqual(keys[0], 'Beds', `"Needs a decision" order: ${keys.join(', ')}`);
});

test('#22 point 4: playbooks (not started) are described as planned, never "built in"', () => {
  const pb = section('playbooks');
  assert.doesNotMatch(pb, /built in/i);
  assert.match(pb, /<h2 id="pb-h">Planned: /);
  const step = page.match(/<li><h3>Playbooks<\/h3>(.*?)<\/li>/)[1];
  assert.match(step, /<p class="short">Planned: /);
  assert.match(step, /<p class="long">Planned: /);
  assert.doesNotMatch(page, /<b>Runs the same playbook/);
  assert.match(page, /<b>Designed to run the same playbook the same way,<\/b>/);
});

test('#22 point 4: hospital set-up is "designed to", and the AI-chat effort line is not an uncited measure', () => {
  const model = page.match(/<li><h3>Model<\/h3>(.*?)<\/li>/)[1];
  assert.doesNotMatch(model, /are configured once/);
  assert.match(model, /designed to be configured once per hospital, without code/);
  assert.doesNotMatch(page, /Most of the effort/);
  assert.doesNotMatch(page, /Ospeli already knows it/);
});

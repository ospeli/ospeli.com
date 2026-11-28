// Issue ospeli/ospeli#41 (point 1, still open after the 18 Nov recount): the public pilot section
// spoke only of wards and the flow team, which positions Ospeli as bed management. Ospeli is a
// healthcare operations platform and the bed board is one module, so a pilot is about areas and
// the teams that run them, in any department, and it starts with the timed walk (lane, 15 Nov).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../../web/${p}`, import.meta.url), 'utf8');
const plain = (html) => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();
const pilot = (html) => {
  const m = html.match(/<section id="pilot"[\s\S]*?<\/section>/);
  return m ? plain(m[0]) : null;
};

test('#41: the pilot section is about areas across departments, not wards and beds only', () => {
  const text = pilot(read('overview.html'));
  assert.ok(text, 'overview.html has a pilot section');
  const heading = read('overview.html').match(/<h2 id="pilot-h">([^<]*)<\/h2>/)[1];
  assert.doesNotMatch(heading, /\bwards?\b|\bbeds?\b/i, `heading: ${heading}`);
  assert.doesNotMatch(text, /\bOne ward\b|\bTwo more wards\b|\bward and bed names\b|the wards you have in mind/i, text);
  assert.match(text, /department/i, 'says a pilot can be in any department');
  assert.match(text, /walk/i, 'starts with the timed walk');
});

test('#41: the front page has no ward-only pilot wording', () => {
  const text = pilot(read('index.html')) ?? '';
  assert.doesNotMatch(text, /\bwards?\b/i, text);
  assert.doesNotMatch(plain(read('index.html')), /one to three wards|flow team/i);
});

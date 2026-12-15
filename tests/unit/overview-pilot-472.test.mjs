// ospeli/ospeli#472 item 2 (Critic, 11 Dec) and the founder's answer of 12 Dec (docs/briefs/answers/2026-12-12.md):
// the overview's pilot section described a ward pilot with a month ("one to three wards", "First pilots:
// planned for March 2027", "Install tablets"). It is replaced by one line, no date, no site:
// "Ospeli is being tested on made-up clinic weeks before any real site."
// ospeli/ospeli#491 item 5 (Expert panel, 13 Dec): the roadmap's December line follows the founder's 7 and
// 10 Dec decisions (each person on their own phone): "on the staff's own phones, or a small site server".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../web/overview.html', import.meta.url), 'utf8');
const text = (s) => s.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const pilot = (() => { const m = src.match(/<section id="pilot"[\s\S]*?<\/section>/); assert.ok(m, 'the #pilot section is still there (the header buttons link to it)'); return m[0]; })();

test('#472 item 2: the pilot section is the founder\'s one line, with no date, no site and no ward plan', () => {
  const t = text(pilot);
  assert.match(t, /Ospeli is being tested on made-up clinic weeks before any real site\./);
  assert.doesNotMatch(pilot, /class="timeline"/, 'no week-by-week pilot plan');
  for (const re of [/\bwards?\b/i, /tablets/i, /\b20\d\d\b/, /\b(January|February|March|April|May|June|July|August|September|October|November|December)\b/, /\bWeeks? \d/i, /baseline/i]) {
    assert.doesNotMatch(t, re, `pilot section: ${re}`);
  }
  // The contact stays: the header's "Start a pilot" buttons land here.
  assert.match(pilot, /href="mailto:hello@ospeli\.com/);
});

test('#491 item 5: the December roadmap line names the staff\'s own phones before the site server', () => {
  const t = text(src);
  assert.match(t, /Group practices and polyclinics first, on the staff's own phones, or a small site server/);
  assert.doesNotMatch(t, /polyclinics first, on a small site server/);
});

// ospeli/ospeli#500 item 3 (Fixer, 14 Dec): the roadmap above the pilot section gave a month for pilots
// ("Roadmap: first pilots planned for March 2027", "Pilot-ready by March 2027") while the pilot section
// gives none. No sentence of the roadmap's head or summary names a month or year with the word pilot.
test('#500 item 3: the roadmap gives no month or year for a pilot', () => {
  const road = (() => { const m = src.match(/<section id="roadmap"[\s\S]*?<ol class="timeline road">/); assert.ok(m, 'the roadmap section'); return text(m[0]); })();
  const month = /\b(January|February|March|April|May|June|July|August|September|October|November|December)?\s*20\d\d\b/;
  for (const sentence of road.split(/(?<=[.:])\s+/)) {
    if (/pilot/i.test(sentence)) assert.doesNotMatch(sentence, month, `"${sentence}"`);
  }
  assert.match(road, /\bRoadmap\b/);
});

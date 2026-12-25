// ospeli/ospeli#472 item 2 (Critic, 11 Dec) and the founder's answer of 12 Dec: what the site says about
// a pilot is one line with no date, no site and no ward plan: "Ospeli is being tested on made-up clinic
// weeks before any real site." #500 item 3: no month or year beside the word pilot, on any public page.
// The overview's pilot and roadmap sections moved to the home page's plain facts and to "What comes
// next" on the Modules list (25 Dec 2026).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = (p) => readFileSync(new URL(`../../web/${p}`, import.meta.url), 'utf8');
const text = (s) => s.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
const facts = src('index.html').match(/<section[^>]*id="facts"[\s\S]*?<\/section>/)[0];
const next = src('areas/index.html').match(/<section[^>]*id="next"[\s\S]*?<\/section>/)[0];

test('#472 item 2: the proof line is the founder\'s, with no date, no site and no ward plan', () => {
  const t = text(facts);
  assert.match(t, /None from a real site yet\. Ospeli is being tested on made-up clinic weeks before any real site\./);
  for (const re of [/\bwards?\b/i, /tablets/i, /\b20\d\d\b/, /\b(January|February|March|April|May|June|July|August|September|October|November|December)\b/, /\bWeeks? \d/i, /baseline/i]) {
    assert.doesNotMatch(t, re, `plain facts: ${re}`);
  }
  assert.match(facts, /id="pilot"[\s\S]*href="mailto:hello@ospeli\.com/, 'old #pilot links land on the contact line');
});

test('#472: the cost line promises no price and names no amount', () => {
  assert.match(text(facts), /Cost Free to try here\. No price is set yet\./);
  assert.doesNotMatch(text(src('index.html')), /[$€£]|\b(?:USD|EUR|GBP)\b/);
});

test('#491 item 5, #500 item 3: what comes next names the staff\'s own phones first and gives no month or year', () => {
  const t = text(next);
  assert.match(t, /on the staff’s own phones, or a small site server/);
  assert.match(t, /is in development/, 'live sharing through the server is not built yet');
  assert.doesNotMatch(t, /\b(January|February|March|April|June|July|August|September|October|November|December)\b|\b20\d\d\b/);
});

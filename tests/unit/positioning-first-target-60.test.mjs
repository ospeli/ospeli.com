// Issue ospeli/ospeli#60 (founder decision, 11 Nov 2026): the first target is group practices and
// polyclinics, not single-doctor practices. Public pages must not name "small clinics" (or a "GP
// clinic" setting) as the first users. "From a small clinic to a large hospital" stays as the range
// the product is designed for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const web = (p) => readFileSync(new URL(`../../web/${p}`, import.meta.url), 'utf8');
const text = (src) => src.replace(/<script[\s\S]*?<\/script>/g, '').replace(/<style[\s\S]*?<\/style>/g, '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
const PAGES = ['index.html', 'areas/index.html', 'privacy/index.html', 'llms.txt', 'agents.md'];
const OLD = [/\bfor small clinics\b/i, /\bclinics first\b/i, /\bGP clinic\b/i, /\bclinic pilots?\b/i, /\bsmall and multidisciplinary clinics\b/i];

test('#60: public pages do not name small or single-doctor clinics as the first users', () => {
  for (const p of PAGES) {
    const t = text(web(p));
    for (const re of OLD) assert.doesNotMatch(t, re, `${p}: ${re}`);
  }
});

test('#60: the home page and "What comes next" name group practices and polyclinics as the first target', () => {
  // #210 item 2: the first use on each page says what a polyclinic is, since the word means different things by country.
  assert.match(text(web('index.html')), /Group practices and polyclinics \(several services under one roof\) first\./);
  // #491 item 5 (13 Dec): the staff's own phones first, then a small site server (founder decisions of 7 and 10 Dec).
  assert.match(text(web('areas/index.html')), /Group practices and polyclinics \(several services under one roof\) come first, on the staff’s own phones, or a small site server\./);
});

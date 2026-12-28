// "Start today" (28 Dec 2026, third round of reviews): the pages tell a clinic manager which buttons to tap, so every
// button they name must be a word the app shows, and every promise in the ready message must be one the site makes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const web = new URL('../../web/', import.meta.url);
const read = (p) => readFileSync(new URL(p, web), 'utf8');
const start = read('start/index.html');
const sheets = read('start/sheets/index.html');
const main = (h) => h.match(/<main[\s\S]*<\/main>/)[0];
const app = ['modules', 'core'].flatMap((d) => readdirSync(new URL(`app/${d}/`, web)).filter((f) => f.endsWith('.js')).map((f) => read(`app/${d}/${f}`))).join('\n') + read('app/app.js');

test('every button the page names is in the app', () => {
  const said = [...main(start).matchAll(/<b>([^<]+)<\/b>/g)].map((m) => m[1]).filter((w) => !/^(Subject:|If you own|At the end|More than one|Hours:|Whose phone|Asked for)/.test(w));
  assert.ok(said.length >= 10, said.join(' | '));
  for (const w of new Set(said)) {
    if (w === 'Patient arrived') { assert.match(app, /Patient arrived/); continue; }
    assert.ok(app.includes(w), `"${w}" is not a word in the app`);
  }
});

test('its links open the walk, the own-clinic set-up, the three sheets and the limits', () => {
  const hrefs = [...main(start).matchAll(/href="([^"]+)"/g)].map((m) => m[1]);
  for (const h of ['../app/#/process/walk', '../app/#/welcome/own', 'sheets/#staff', 'sheets/#patient', 'sheets/#room', 'sheets/#paper', '../privacy/#it']) assert.ok(hrefs.includes(h), h);
  for (const id of ['staff', 'patient', 'room', 'paper']) assert.match(sheets, new RegExp(`id="${id}"`));
  for (const id of ['practise', 'approval', 'team', 'after', 'pilot']) assert.match(start, new RegExp(`id="${id}"`));
});

test('the email holds the same words as the message on the page', () => {
  const href = main(start).match(/href="mailto:\?subject=([^&]+)&amp;body=([^"]+)"/);
  const body = decodeURIComponent(href[2]).replace(/^- /gm, '');
  const shown = main(start).match(/<blockquote class="msg">([\s\S]*?)<\/blockquote>/)[1];
  assert.match(shown, new RegExp(decodeURIComponent(href[1])));
  for (const line of body.split(/[\r\n]+/).filter(Boolean)) assert.ok(shown.includes(line), line);
});

test('it asks first, claims nothing that is not true, and names no price or date', () => {
  const t = `${main(start)} ${main(sheets)}`.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const re of [/only if the patient agrees/, /needs your organisation’s approval in writing/, /about 15 hours/, /may clear what it saved/, /not legal advice/, /not yet used at a real site/, /No real site has used it yet/, /No price or start date is set/,
    /never your name/, /can point to one person/, /You can ask not to be followed/, /If the patient looks unwell, stop and tell the person in charge/, /Never change care just to shorten a wait/]) assert.match(t, re);
  assert.doesNotMatch(t, /guarantee|proven|certified|\bcut costs\b|headcount|\$\d/i);
});

test('a wrong address shows our own page, not listed for search, with links from the root', () => {
  const lost = read('404.html');
  assert.match(lost, /<meta name="robots" content="noindex">/);
  assert.doesNotMatch(lost, /(?:href|src)="(?!\/|https:\/\/ospeli\.com|mailto:|#)/);
  assert.doesNotMatch(read('sitemap.xml'), /404/);
});

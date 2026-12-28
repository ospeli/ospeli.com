// The public pages after the rebuild of 25 Dec 2026 (30 independent reviews): four places, one header,
// one footer, one stylesheet; the home page's picture is the example its button opens; old links work.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const web = new URL('../../web/', import.meta.url);
const read = (p) => readFileSync(new URL(p, web), 'utf8');
const areas = JSON.parse(read('areas/areas.json'));
const PAGES = ['index.html', 'start/index.html', 'start/sheets/index.html', 'privacy/index.html', 'areas/index.html', ...areas.map((a) => `areas/${a.slug}/index.html`)];
const part = (html, tag) => html.match(new RegExp(`<${tag} class="site-[\\s\\S]*?</${tag}>`))[0]
  .replace(/ aria-current="[a-z]+"/g, '').replace(/href="(?:\.\.\/)+/g, 'href="').replace('href="./"', 'href=""');

const firstWalk = (d) => d.maps.maps.find((m) => m.id === 'map-002').today.map((s) => ({ wait: s.waitSec, work: s.workSec }));

test('one header and one footer on every public page, and one stylesheet', () => {
  const home = read('index.html');
  for (const p of PAGES) {
    const html = read(p);
    assert.equal(part(html, 'header'), part(home, 'header'), `${p}: header`);
    assert.equal(part(html, 'footer'), part(home, 'footer'), `${p}: footer`);
    assert.match(html, /<link rel="stylesheet" href="(?:\.\.\/)*site\.css">/, p);
    assert.doesNotMatch(html, /<style/, `${p}: no style of its own`);
    assert.equal([...html.matchAll(/class="btn"/g)].length, p.startsWith('privacy') || p === 'areas/index.html' ? 0 : 1, `${p}: at most one filled button`);
    assert.equal([...html.matchAll(/<h1[ >]/g)].length, 1, `${p}: one h1`);
  }
});

test('the smallest text in the stylesheet is 15 px', () => {
  const css = read('site.css');
  const sizes = [...css.matchAll(/font(?:-size)?:[^;}]*?\b(\d+(?:\.\d+)?)px/g)].map((m) => Number(m[1]));
  assert.ok(sizes.length > 20);
  assert.ok(Math.min(...sizes) >= 15, String(Math.min(...sizes)));
  assert.match(css, /--small: 15px/);
});

test('the home page\'s visit is walk 1 of the example that its button opens, minute for minute', () => {
  const home = read('index.html');
  assert.match(home, /<a class="btn" href="app\/#\/process\/map-002">See an example<\/a>/);
  const label = home.match(/<div role="img" aria-label="([^"]+)"/)[1];
  const files = readdirSync(new URL('app/data/', web)).filter((f) => /^example-walks-.*\.json$/.test(f));
  assert.ok(files.length, 'the example\'s walks');
  const min = (sec) => Math.round(sec / 60);
  for (const f of files) {
    // The first walk of map-002: each step's wait and work, in seconds.
    const steps = firstWalk(JSON.parse(read(`app/data/${f}`)));
    const [arrive, reception, nurse, doctor, booking, left] = steps;
    assert.equal(arrive.wait + arrive.work, 0, f);
    assert.match(label, new RegExp(`Reception: waited ${min(reception.wait)} minutes, ${min(reception.work)} with staff`), f);
    assert.match(label, new RegExp(`Nurse: waited ${min(nurse.wait)} minutes, ${min(nurse.work)} with staff`), f);
    assert.match(label, new RegExp(`Doctor: waited ${min(doctor.wait)} minutes, the longest wait, ${min(doctor.work)} with staff`), f);
    assert.match(label, new RegExp(`leaving: waited ${min(booking.wait + left.wait)} minutes, ${min(booking.work + left.work)} with staff\\.`), f);
    const total = min(steps.reduce((n, s) => n + s.wait + s.work, 0));
    const staff = min(steps.reduce((n, s) => n + s.work, 0));
    assert.match(home, new RegExp(`<figcaption>${total} minutes in the clinic, about ${staff} of them with staff\\.`), f);
    assert.match(home, new RegExp(`Longest wait, ${min(Math.max(...steps.map((s) => s.wait)))} min\\.`), f);
  }
});

test('old addresses still work: the overview\'s parts and the demo hub', () => {
  const ov = read('overview.html');
  const to = Function(`${ov.match(/var to = \{[^}]*\};/)[0]} return to;`)();
  assert.deepEqual(to, { '#governance': 'privacy/', '#modules': 'areas/', '#playbooks': 'areas/', '#roadmap': 'areas/#next', '#pilot': './#pilot', '#how': './#how' });
  for (const id of ['pilot', 'how']) assert.match(read('index.html'), new RegExp(`id="${id}"`));
  assert.match(read('areas/index.html'), /id="next"/);
  for (const p of ['overview.html', 'demo/index.html']) {
    assert.match(read(p), /<meta name="robots" content="noindex">/);
    assert.match(read(p), /<meta http-equiv="refresh"/);
    assert.doesNotMatch(read('sitemap.xml'), new RegExp(`<loc>https://ospeli.com/${p.replace('index.html', '')}</loc>`));
  }
});

test('Data and privacy says today\'s limits plainly', () => {
  const t = read('privacy/index.html').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');
  for (const re of [/Staff ask you first\. You can say no, or stop it at any time/, /If someone cannot agree/, /a role can still point to one person/, /not for appraisal or staffing/,
    /Ospeli has no lock of its own yet/, /Anyone holding the phone can open Ospeli and pick any role/, /It cannot be undone/, /It cannot prove that nobody changed the record on purpose/,
    /Off until a person turns it on/, /get your organisation’s approval in writing/, /no real site uses Ospeli yet/, /Your own rules on privacy, consent and phones at work come first/]) assert.match(t, re);
});

test('the limit stands beside every "Works today": one device; only timed visits and clinic lists combine by file', () => {
  const list = read('areas/index.html');
  assert.match(list, /Works today\. [^<]*<br>Ready to try on one device, not to run a ward\. Phones combine timed visits and clinic lists by file; live sharing and sign-in are in development\.</);
  assert.match(list, /Works today and [^<]*<br>On one device for now: other phones do not see it\.</);
  for (const a of areas) {
    const html = read(`areas/${a.slug}/index.html`);
    const said = ['X1', 'A1'].includes(a.id) ? 'Saved on one device. Timed visits and clinic lists can be passed to another by file.' : 'On one device for now: other phones do not see it.';
    assert.equal(html.includes(`>Works today</h2><p class="meta limit">${said}</p>`), html.includes('>Works today</h2>'), a.slug);
  }
});

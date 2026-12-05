// ospeli/ospeli#161, test health: a unit test whose clock ticks on every reading must not store the
// example hospital under that clock, or "now" lands later each time a module adds synthetic history
// (the pattern that broke the meals test on 21 Nov). hospital-clock-133 catches the clock written
// inline in Core.open; this file also catches it written as a named clock (clockFrom, pinnedClock,
// const clock = ...) and checks the shared import helpers.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { pinnedClock as revClock, loaded as revLoaded, END as REV_END } from './rev-d-helper.mjs';
import { pinnedClock as secClock, loaded as secLoaded, END as SEC_END } from './sec-import-helper.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const SELF = new Set(['hospital-clock.mjs', 'hospital-clock-133.test.mjs', 'hospital-clock-161.test.mjs']);
// Any clock that moves on every reading: new Date(t += 1000), new Date((x.now += 1e3)) and the like.
const TICKS_EVERY_READING = /new Date\(\(?\s*[\w.]+\s*\+=/;

test('#161: no unit test stores the example hospital straight under a clock that ticks on every reading, however the clock is written', () => {
  const bad = [];
  for (const f of readdirSync(here).filter((n) => n.endsWith('.mjs') && !SELF.has(n))) {
    const src = readFileSync(join(here, f), 'utf8');
    if (TICKS_EVERY_READING.test(src) && /\bloadSyntheticHospital\(/.test(src)) bad.push(f);
  }
  assert.deepEqual(bad, [], 'use loadHospital from ./hospital-clock.mjs in these files');
});

for (const [name, clock, loaded, end] of [['rev-d-helper', revClock, revLoaded, REV_END], ['sec-import-helper', secClock, secLoaded, SEC_END]]) {
  test(`#161: ${name} gives the test its clock one tick after the hospital's end, however much history the hospital has`, async () => {
    const small = await loaded({ clock: clock(), modules: false });
    const large = await loaded({ clock: clock(), modules: true });
    assert.ok((await large.events()).length > (await small.events()).length + 1000, 'the modules add history');
    const next = new Date(Date.parse(end) + 2000).toISOString();
    assert.equal(small.now(), next);
    assert.equal(large.now(), next, 'more synthetic history does not move the test\'s clock');
  });
}

// A new phone reads Example Polyclinic pre-made (pilot-1 cold-start gate, docs/decisions/
// 2026-12-16-panel-pilot1-gate-calls.md item 3; core/example-premade.js): one file, moved by whole weeks
// to this week and cut at now, instead of the generator with every module's pack. What is checked in
// the browser: the phone opens on the clinic queue with no page error; the example is marked as the
// pre-made one, ending at this hour; a month of events, none after now; both sites' walked maps, with
// no walk after now; and the generator and the module packs were not read before "ready".
// Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

test('a new phone loads the pre-made Example Polyclinic: this hour\'s month, no event or walk after now', { timeout: 120000 }, async () => {
  const { context, page, errors } = await openPage(env, { example: null, generate: false, department: null, width: 390, height: 844, touch: true });
  try {
    const seen = await page.evaluate(async () => {
      const core = window.ospeli.core;
      const now = new Date(core.now()).toISOString();
      const gen = await core.getMeta('generator');
      const events = await core.events({});
      const maps = await core.getMeta('process-maps');
      const walks = await core.getMeta('process-walks');
      const files = performance.getEntriesByType('resource').map((r) => new URL(r.name).pathname);
      const readyAt = performance.getEntriesByName('ospeli:ready')[0]?.startTime ?? Infinity;
      const before = performance.getEntriesByType('resource').filter((r) => r.startTime < readyAt).map((r) => new URL(r.name).pathname);
      const times = JSON.stringify([maps, walks]).match(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g) || [];
      return {
        now, gen, count: events.length, last: events.reduce((m, e) => (e.at > m ? e.at : m), ''), first: events.reduce((m, e) => (e.at < m ? e.at : m), '9'),
        maps: maps?.maps?.length, lateWalk: times.filter((t) => t > now), route: document.documentElement.dataset.route,
        read: files.filter((f) => /data\/example-polyclinic\.json$/.test(f)).length,
        early: before.filter((f) => /core\/generator\.js$|core\/modules\.js$|modules\/(pharmacy|stores|support|maternity)\/commands\.js$/.test(f)),
      };
    });
    assert.deepEqual(errors, [], 'no page errors');
    assert.match(seen.route, /^#\/clinics/, 'opens on the clinic queue');
    assert.equal(seen.gen.example, 'polyclinic');
    assert.equal(seen.gen.premade, '2026-11-02T04:00:00.000Z', 'the pre-made example');
    assert.equal(seen.gen.end, `${seen.now.slice(0, 13)}:00:00.000Z`, 'ending at this hour');
    assert.equal(seen.read, 1, 'the file read once');
    assert.ok(seen.count > 5000, `a month of events (${seen.count})`);
    assert.ok(seen.last <= seen.now, `no event after now (last ${seen.last}, now ${seen.now})`);
    assert.ok(Date.parse(seen.now) - Date.parse(seen.first) <= 30 * 24 * 3600e3 + 3600e3, 'nothing older than the month');
    assert.equal(seen.maps, 2, 'both sites\' walked maps');
    assert.deepEqual(seen.lateWalk, [], 'no walk after now');
    assert.deepEqual(seen.early, [], 'the generator and other modules\' packs not read before ready');
    await waitUntil(page, () => document.documentElement.dataset.commands === 'all', null, { timeout: 60000 });
  } finally { await context.close(); }
});

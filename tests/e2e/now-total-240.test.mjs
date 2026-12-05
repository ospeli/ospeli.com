// Issue ospeli/ospeli#240 (split from #192 item 4, and #213 for Pharmacy): the Now tiles counted the
// rows of a list read with limit 500, not the read's own total. This seeds 501 or more current
// laboratory requests and 501 or more open pharmacy requests through the app's own commands, opens
// Now for Laboratory, Whole hospital and Pharmacy, and finds each tile showing the full number:
// for the laboratory, the requests list's own counts (by state, before the limit); for the pharmacy,
// every open request at that stage, read from the stored events with the pharmacy's own logic.
// Fixed clock; fictional data only (made-up wards and request picks, no patients).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, chooseDepartment } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-20T18:00:00Z';
const SEED = 510;

const run = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('./core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);

const tileN = (page, stage) => page.evaluate((s) => document.querySelector(`#main .flow-tile[data-stage="${s}"] .flow-n`)?.textContent ?? null, stage);
const tileAlso = (page, stage) => page.evaluate((s) => document.querySelector(`#main .flow-tile[data-stage="${s}"] [data-test="flow-also"]`)?.textContent ?? null, stage);

async function openNow(page, dept) {
  // On Now's address first, and that draw finished, before the department changes: a draw started by
  // the change of address and still under way must not be taken for the new department's (#303).
  const was = await page.evaluate(() => (location.hash === '#/home' ? null : Number(document.documentElement.dataset.drawn || 0)));
  if (was !== null) {
    await page.evaluate(() => { location.hash = '#/home'; });
    await page.waitForFunction((n) => Number(document.documentElement.dataset.drawn || 0) > n && document.documentElement.dataset.route === '#/home', was);
  }
  await chooseDepartment(page, dept);
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/home');
  await page.waitForSelector('#main .flow-tile[data-stage] .flow-n');
}

test(`with ${SEED} more laboratory requests and ${SEED} more pharmacy requests, the Now tiles show the reads' full totals, not the first 500 rows`, { timeout: 600000 }, async () => {
  const { page, context, errors } = await openPage(env, { width: 1280, height: 900, clock: CLOCK });

  // Laboratory: SEED requests, not collected yet, through the request command (again: the same picks on purpose).
  await page.evaluate(async ([n]) => {
    const { runCommand } = await import('./core/commands.js');
    const groups = ['blood-count', 'chemistry'];
    for (let i = 0; i < n; i += 1) {
      const out = await runCommand(window.ospeli.core, 'ospeli_diagnostics_request_record',
        { sourceId: i % 2 ? 'ward-a2' : 'ward-b1', testGroup: groups[i % 2], urgency: i % 3 ? 'routine' : 'urgent', again: true }, { type: 'human', role: 'ward-nurse' });
      if (out.status !== 'done') throw new Error(`request ${i}: ${JSON.stringify(out)}`);
    }
  }, [SEED]);
  // Pharmacy: SEED requests raised by a ward, through the raise command. The same picks twice within
  // two minutes are refused as already saved, so the clock moves on 3 minutes after every 60.
  for (let done = 0; done < SEED; done += 60) {
    await page.evaluate(async ([from, to]) => {
      const { runCommand } = await import('./core/commands.js');
      for (let i = from; i < to; i += 1) {
        const out = await runCommand(window.ospeli.core, 'ospeli_pharmacy_request_raise',
          { wardId: 'ward-a1', kind: i % 2 ? 'ward-request' : 'other', priority: 'routine', items: 1 + Math.floor((i % 60) / 2) }, { type: 'human', role: 'ward-nurse' });
        if (out.status !== 'done') throw new Error(`raise ${i}: ${JSON.stringify(out)}`);
      }
    }, [done, Math.min(done + 60, SEED)]);
    await page.clock.fastForward(3 * 60 * 1000);
  }

  // Laboratory: the list's own counts, before its limit.
  const lab = await run(page, 'ospeli_diagnostics_requests_list', { stage: 'current', format: 'short', limit: 500 }, 'lab-scientist');
  assert.ok(lab.total > 500 && lab.truncated, `the read is cut at 500 (total ${lab.total})`);
  assert.ok(lab.counts.requested > 500, `more than 500 not collected (${lab.counts.requested})`);
  await openNow(page, 'laboratory');
  assert.equal(await tileN(page, 'asked'), String(lab.counts.requested), 'Not collected: every request not collected, not the rows read');
  assert.equal(await tileN(page, 'collected'), String(lab.counts.collected || 0));
  assert.equal(await tileN(page, 'received'), String(lab.counts.received || 0));
  assert.equal(await tileN(page, 'done'), String(lab.counts.released || 0));

  // Whole hospital: the laboratory tile is every open laboratory request.
  await openNow(page, 'whole-hospital');
  const open = (lab.counts.requested || 0) + (lab.counts.collected || 0) + (lab.counts.received || 0);
  assert.equal(await tileN(page, 'test'), String(open), 'Whole hospital: every open laboratory request');

  // Pharmacy: every open request at each stage (a held one at the stage it is held at), read from the
  // stored events with the pharmacy's own logic, and the queue read is cut at 500.
  const q = await run(page, 'ospeli_pharmacy_queue_list', { format: 'short', limit: 500 }, 'pharmacy-technician');
  assert.ok(q.total > 500 && q.truncated, `the queue read is cut at 500 (total ${q.total})`);
  const truth = await page.evaluate(async () => {
    const { deriveRequests, isOpen } = await import('./modules/pharmacy/logic.js');
    const all = [...deriveRequests(await window.ospeli.core.events()).values()].filter(isOpen);
    const at = (s) => all.filter((r) => r.stage === s);
    return Object.fromEntries(['raised', 'started', 'checked', 'ready'].map((s) => [s, { n: at(s).length, held: at(s).filter((r) => r.held).length }]));
  });
  assert.equal(truth.raised.n + truth.started.n + truth.checked.n + truth.ready.n, q.total, 'the events and the read agree on the total');
  await openNow(page, 'pharmacy');
  const shown = {};
  for (const [stage, tile] of [['raised', 'received'], ['started', 'prepared'], ['checked', 'checked'], ['ready', 'collected']]) {
    shown[stage] = { n: Number(await tileN(page, tile)), also: await tileAlso(page, tile) };
  }
  const heldAll = q.counts['on-hold'] || 0;
  const tilesSum = Object.values(shown).reduce((n, x) => n + x.n, 0);
  if (heldAll && Object.values(shown).some((x) => /more on hold/.test(x.also || ''))) {
    // The held requests' stages are past the 500 rows: each tile shows the read's count for its stage,
    // not held, and the first tile says how many more are on hold, so the strip still adds up.
    for (const s of ['raised', 'started', 'checked', 'ready']) assert.equal(shown[s].n, q.counts[s] || 0, `${s}: the read's count`);
    assert.equal(shown.raised.also, `${heldAll} more on hold`);
    assert.equal(tilesSum + heldAll, q.total, 'the tiles and the held ones add up to every open request');
  } else {
    for (const s of ['raised', 'started', 'checked', 'ready']) assert.equal(shown[s].n, truth[s].n, `${s}: every open request at this stage`);
    assert.equal(tilesSum, q.total, 'the tiles add up to every open request');
  }
  assert.ok(shown.raised.n > 500, `Not started shows more than 500 (${shown.raised.n})`);
  assert.deepEqual(errors, []);
  await context.close();
});

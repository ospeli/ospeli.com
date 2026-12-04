// Issue ospeli/ospeli#240, the gap left by be19027: the pharmacy queue read counted the held requests
// in one number, not by stage, so when a held request fell past row 500 of the read its stage tile on
// Now left it out (and the first tile said "n more on hold"). This seeds more than 500 open requests
// that are not held, then holds requests at Raised, Started and Checked, so every held one is past row
// 500 (the read lists the working queue first, then those on hold). It finds the read's own counts of
// held requests by stage, and each Pharmacy tile on Now showing every open request at its stage, held
// ones included, with "k on hold" for the held ones at that stage.
// Fixed clock; fictional data only (made-up wards and request picks, no patients).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, chooseDepartment } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-20T18:00:00Z';
const SEED = 505;
const STAGES = [['raised', 'received'], ['started', 'prepared'], ['checked', 'checked'], ['ready', 'collected']];

const run = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('./core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);
const done = async (page, name, input, role) => {
  const out = await run(page, name, input, role);
  assert.equal(out.status, 'done', `${name} ${JSON.stringify(input)}: ${JSON.stringify(out)}`);
  return out;
};

const tileN = (page, stage) => page.evaluate((s) => document.querySelector(`#main .flow-tile[data-stage="${s}"] .flow-n`)?.textContent ?? null, stage);
const tileAlso = (page, stage) => page.evaluate((s) => document.querySelector(`#main .flow-tile[data-stage="${s}"] [data-test="flow-also"]`)?.textContent ?? null, stage);

test(`with ${SEED} more pharmacy requests and held ones past row 500, each Now tile counts its held requests by stage`, { timeout: 600000 }, async () => {
  const { page, context, errors } = await openPage(env, { width: 1280, height: 900, clock: CLOCK });

  // SEED requests raised by a ward. The same picks twice within two minutes are refused as already
  // saved, so the clock moves on 3 minutes after every 60.
  const ids = [];
  for (let from = 0; from < SEED; from += 60) {
    ids.push(...await page.evaluate(async ([a, b]) => {
      const { runCommand } = await import('./core/commands.js');
      const out = [];
      for (let i = a; i < b; i += 1) {
        const r = await runCommand(window.ospeli.core, 'ospeli_pharmacy_request_raise',
          { wardId: 'ward-a1', kind: i % 2 ? 'ward-request' : 'other', priority: 'routine', items: 1 + Math.floor((i % 60) / 2) }, { type: 'human', role: 'ward-nurse' });
        if (r.status !== 'done') throw new Error(`raise ${i}: ${JSON.stringify(r)}`);
        out.push(r.requestId);
      }
      return out;
    }, [from, Math.min(from + 60, SEED)]));
    await page.clock.fastForward(3 * 60 * 1000);
  }

  // Held at Raised: 3. Held at Started: 2. Held at Checked: 4 (waiting for the ward keeps Checked).
  const [atRaised, atStarted, atChecked] = [ids.slice(0, 3), ids.slice(3, 5), ids.slice(5, 9)];
  for (const id of [...atStarted, ...atChecked]) await done(page, 'ospeli_pharmacy_request_step', { requestId: id, step: 'start', expectedState: 'raised' }, 'pharmacy-technician');
  for (const id of atChecked) await done(page, 'ospeli_pharmacy_request_check', { requestId: id, expectedState: 'started' }, 'pharmacist');
  for (const id of [...atRaised, ...atStarted, ...atChecked]) {
    await done(page, 'ospeli_pharmacy_request_step', { requestId: id, step: 'hold', reason: 'waiting-for-ward' }, 'pharmacy-technician');
  }

  // The truth, from the stored events with the pharmacy's own logic: every open request by stage,
  // and how many of them are held.
  const truth = await page.evaluate(async () => {
    const { deriveRequests, isOpen } = await import('./modules/pharmacy/logic.js');
    const all = [...deriveRequests(await window.ospeli.core.events()).values()].filter(isOpen);
    const at = (s) => all.filter((r) => r.stage === s);
    return Object.fromEntries(['raised', 'started', 'checked', 'ready'].map((s) => [s, { n: at(s).length, held: at(s).filter((r) => r.held).length }]));
  });
  assert.ok(truth.raised.held >= 3 && truth.started.held >= 2 && truth.checked.held >= 4, `held at each stage: ${JSON.stringify(truth)}`);

  // The read is cut at 500, before every held request, and counts the held ones by stage.
  const q = await run(page, 'ospeli_pharmacy_queue_list', { format: 'short', limit: 500 }, 'pharmacy-technician');
  assert.ok(q.total > 500 && q.truncated, `the queue read is cut at 500 (total ${q.total})`);
  assert.equal(q.requests.filter((r) => r.held).length, 0, 'every held request is past row 500');
  assert.ok(q.counts['on-hold'] >= 9, `the read still counts every held request in one number (${q.counts['on-hold']})`);
  assert.ok(q.heldByStage, 'the read counts the held requests by stage (heldByStage)');
  for (const s of ['raised', 'started', 'checked']) assert.equal(q.heldByStage[s] || 0, truth[s].held, `heldByStage.${s}`);
  assert.equal(Object.values(q.heldByStage).reduce((n, x) => n + x, 0), q.counts['on-hold'], 'heldByStage adds up to counts["on-hold"]');

  // Now for Pharmacy: each tile is every open request at its stage, held ones included, and says how
  // many of them are on hold. No tile says "more on hold": none is left out.
  await chooseDepartment(page, 'pharmacy');
  await page.evaluate(() => { location.hash = '#/home'; });
  await page.waitForFunction(() => document.documentElement.dataset.route === '#/home');
  await page.waitForSelector('#main .flow-tile[data-stage] .flow-n');
  let sum = 0;
  for (const [stage, tile] of STAGES) {
    const n = Number(await tileN(page, tile)); const also = await tileAlso(page, tile);
    sum += n;
    assert.equal(n, truth[stage].n, `${tile}: every open request at ${stage}, held ones included`);
    assert.doesNotMatch(also || '', /more on hold/, `${tile}: no held request left off the strip`);
    if (truth[stage].held) assert.equal(also, `${truth[stage].held} on hold`, `${tile}: the held ones at ${stage}`);
  }
  assert.equal(sum, q.total, 'the tiles add up to every open request');
  assert.deepEqual(errors, []);
  await context.close();
});

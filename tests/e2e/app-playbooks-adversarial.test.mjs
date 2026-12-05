// Playbooks (X2), slice 1, adversarial browser tests (ospeli/ospeli#289): HTML typed into the action
// is shown as text on the screen and on paper, never run; and the fullest report the app can draw (a
// walk title of 80 characters, a step name of 140, a wait "at least", three actions of 80
// characters) still prints on one page of A4 and of Letter. Fixed clock; fictional data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-12-04T18:00:00Z'; // 14:00 at the example site
const cmd = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);
// Open the report for November in outpatients, drawn afresh.
async function openNovember(page, role) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate(() => {
    const x = document.querySelector('.mod-playbooks');
    if (x) x.dataset.stale = 'true';
    const h = '#/playbooks/2026-11/dept-outpatients';
    if (location.hash === h) window.dispatchEvent(new HashChangeEvent('hashchange')); else location.hash = h;
  });
  await page.waitForFunction((r) => { const x = document.querySelector('.mod-playbooks'); return x && !x.dataset.stale && x.dataset.role === r && x.dataset.month === '2026-11' && x.querySelector('[data-test="guide"]'); }, role);
}
const pages = (pdf) => (pdf.toString('latin1').match(/\/Type\s*\/Page(?![s\w])/g) || []).length;

test('HTML typed into the action is shown as text on the screen and on paper, and never runs', async () => {
  const { context, page, errors } = await openPage(env, { width: 1280, clock: CLOCK, department: 'outpatients' });
  try {
    await openNovember(page, 'ops-manager');
    const title = '<img src=x onerror="window.__pwned=1"><b>Fix</b> the desk';
    const out = await cmd(page, 'ospeli_actions_create', { title, ownerRole: 'outpatient-manager', source: { kind: 'report', id: 'rep-202611' }, dueDate: '2026-12-31', placeId: 'dept-outpatients' }, 'ops-manager');
    assert.equal(out.status, 'done');
    await openNovember(page, 'ops-manager');
    await page.waitForSelector('[data-test="report-sheet"] [data-test="action"]');
    const li = page.locator('[data-test="report-sheet"] [data-test="action"]').first();
    assert.ok((await li.textContent()).includes(title), 'the words exactly as typed');
    assert.equal(await page.locator('[data-test="report-sheet"] [data-test="actions"] img, [data-test="report-sheet"] [data-test="actions"] li b b').count(), 0, 'no element made from the text');
    await page.evaluate(() => { window.print = () => {}; });
    await page.click('[data-test="print"]');
    assert.equal(await page.locator('.print-sheet-root img').count(), 0);
    assert.ok((await page.locator('.print-sheet-root').textContent()).includes(title));
    assert.equal(await page.evaluate(() => window.__pwned), undefined, 'nothing ran');
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

test('the fullest report still prints on one page of A4 and of Letter', async () => {
  const { context, page, errors } = await openPage(env, { width: 1280, clock: CLOCK, department: 'outpatients' });
  try {
    await openNovember(page, 'ops-manager');
    // A walk in outpatients on 20 Nov with the longest words a walk allows and a wait partly not seen:
    // 5 h seen before the step, beating every clinic wait of the example month.
    const longTitle = 'Morning clinic visit from the front door to the pharmacy hatch and back to the car'.slice(0, 80);
    const longStep = 'Seen in the treatment room after the dressing trolley was restocked and the room was cleaned and checked by the nurse in charge of the day shift'.slice(0, 140);
    assert.equal(longTitle.length, 80); assert.equal(longStep.length, 140);
    await page.evaluate(([t, st]) => (async () => {
      const store = (await window.ospeli.core.getMeta('process-maps')) || {};
      const maps = Array.isArray(store.maps) ? store.maps : [];
      const id = 'map-990';
      maps.push({ id, title: t, from: 'walk', today: [{ id: `${id}-s1`, name: 'Checked in', role: 'Reception' }, { id: `${id}-s2`, name: st, role: 'Nurse' }], proposed: [],
        walk: { id: 'walk-990', department: 'outpatients', startedAt: '2026-11-20T12:00:00.000Z', finishedAt: '2026-11-20T17:30:00.000Z' },
        walks: [{ id: 'walk-990', startedAt: '2026-11-20T12:00:00.000Z', finishedAt: '2026-11-20T17:30:00.000Z', steps: [{ stepId: `${id}-s1`, waitSec: 0, workSec: 180 }, { stepId: `${id}-s2`, waitSec: 18000, workSec: 600, waitNotSeenSec: 900 }] }] });
      await window.ospeli.core.setMeta('process-maps', { ...store, maps });
    })(), [longTitle, longStep]);
    const titles = [
      'Move the check-in queue away from the door and add a second desk on clinic days..',
      'Walk one clinic visit again in December and compare the wait before the treatment',
      'Check the dressing trolley is restocked before the first patient of each session',
    ].map((x) => x.slice(0, 80));
    for (const title of titles) {
      const out = await cmd(page, 'ospeli_actions_create', { title, ownerRole: 'outpatient-manager', source: { kind: 'report', id: 'rep-202611' }, dueDate: '2026-12-31', placeId: 'dept-outpatients', notAName: true }, 'ops-manager');
      assert.equal(out.status, 'done', title);
    }
    await openNovember(page, 'ops-manager');
    assert.equal(await page.locator('[data-test="report-sheet"] [data-test="action"]').count(), 3);
    const wait = await page.locator('[data-test="fig-longest-wait"]').textContent();
    assert.match(wait, /at least/);
    assert.ok(wait.includes(longStep) && wait.includes(longTitle), 'the long words are on the report');
    await page.evaluate(() => { window.print = () => {}; });
    for (const format of ['A4', 'Letter']) {
      await page.emulateMedia({ media: 'screen' });
      await page.click('[data-test="print"]');
      await page.emulateMedia({ media: 'print' });
      assert.equal(pages(await page.pdf({ format, printBackground: true })), 1, `one page of ${format}`);
    }
    assert.deepEqual(errors, []);
  } finally { await context.close(); }
});

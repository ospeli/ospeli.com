// Pilot pack P17 (B3) in the app, on a 390 x 844 touch screen: a ward nurse asks for a room clean
// and picks Spill. Urgent is chosen for them, with words saying why, and they could still choose
// Normal (people decide). Sent, the job is urgent and comes before every normal job in the
// cleaner's queue, with the words "Urgent: spill". Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, waitUntil } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z';
const SHOTS = process.env.P17_SHOTS || null; // a folder for the screenshots, when a person wants to look
const run = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  return runCommand(window.ospeli.core, n, i, { type: 'human', role: r });
}, [name, input, role]);

async function asRole(page, role, screen) {
  await setRole(page, role);
  await waitUntil(page, async (r) => (await window.ospeli.core.getMeta('role')) === r, role);
  await page.evaluate((target) => {
    const sup = document.querySelector('.sup');
    if (location.hash === target) return;
    if (sup) sup.dataset.stale = 'true';
    location.hash = target;
  }, `#/support/${screen}`);
  await page.waitForFunction(([r, s]) => { const x = document.querySelector('.sup'); return x && !x.dataset.stale && x.dataset.role === r && x.dataset.screen === s; }, [role, screen]);
}
const pressed = (page, sel) => page.locator(sel).getAttribute('aria-pressed');
const sizeOf = (loc) => loc.evaluate((n) => ({ h: n.getBoundingClientRect().height, font: parseFloat(getComputedStyle(n).fontSize) }));

test('done_when (P17) at 390 x 844: pick Spill, urgent is pre-selected, send, the job is urgent at the front of the cleaning queue', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, path: '#/support' });
  await asRole(page, 'ward-nurse', 'ask');
  await page.evaluate(() => { document.querySelector('.sup').dataset.stale = 'true'; location.hash = '#/support/ask/ward-a3'; });
  await page.waitForFunction(() => !document.querySelector('.sup').dataset.stale && document.querySelector('[data-test="ask-where"]')?.value === 'ward-a3');
  await page.tap('[data-kind="room-clean"]');
  assert.equal(await pressed(page, '[data-prio="routine"]'), 'true', 'a clean starts as normal');
  assert.equal(await page.locator('[data-test="prio-note"]').isVisible(), false);

  // A safety job is a plain pick on the list, and it starts as urgent too.
  await page.tap('[data-detail="Safety hazard, such as broken glass"]');
  assert.equal(await pressed(page, '[data-prio="urgent"]'), 'true');
  // People decide: Normal can be chosen, and a routine clean after the rule set urgent goes back to normal.
  await page.tap('[data-prio="routine"]');
  assert.equal(await pressed(page, '[data-prio="routine"]'), 'true');
  await page.tap('[data-prio="urgent"]');
  await page.tap('[data-detail="Routine clean"]');
  assert.equal(await pressed(page, '[data-prio="urgent"]'), 'true', 'a priority the person tapped is kept');
  await page.tap('[data-prio="routine"]');

  await page.tap('[data-detail="Spill"]');
  assert.equal(await pressed(page, '[data-prio="urgent"]'), 'true', 'Spill: urgent is pre-selected');
  assert.equal(await pressed(page, '[data-prio="routine"]'), 'false');
  const note = page.locator('[data-test="prio-note"]');
  assert.equal((await note.textContent()).trim(), 'Urgent is chosen: a spill or safety hazard goes first. You can choose Normal under How urgent.');
  for (const loc of [page.locator('[data-prio="urgent"]'), page.locator('[data-detail="Spill"]'), page.locator('[data-test="ask-send"]')]) {
    const s = await sizeOf(loc);
    assert.ok(s.h >= 44 && s.font >= 15, `tap target 44 px and text 15 px: ${JSON.stringify(s)}`);
  }
  assert.ok((await sizeOf(note)).font >= 15);
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/p17-form-spill-390.png`, fullPage: true });

  await page.tap('[data-test="ask-send"]');
  await page.waitForFunction(() => /^Asked: Room or area clean, Ward A3/.test(document.querySelector('[data-test="ask-status"]').textContent));
  const list = (await run(page, 'ospeli_tasks_list', { team: 'cleaning' }, 'cleaner')).tasks;
  const mine = list.filter((t) => t.kind === 'room-clean' && t.detail === 'Spill' && t.locationId === 'ward-a3');
  assert.equal(mine.length, 1);
  const job = mine[0];
  assert.equal(job.priority, 'urgent', 'a new spill job is urgent');
  const at = list.findIndex((t) => t.id === job.id);
  const firstNormal = list.findIndex((t) => t.priority !== 'urgent');
  assert.ok(firstNormal === -1 || at < firstNormal, `before every normal job (at ${at}, first normal ${firstNormal})`);

  await asRole(page, 'cleaner', 'jobs');
  await page.waitForSelector('.sup-jobs [data-test="queue-counts"]');
  const shown = page.locator(`[data-task="${job.id}"]`).first();
  await shown.waitFor();
  const chip = shown.locator('[data-mark="asked-urgent"]');
  assert.equal((await chip.textContent()).trim(), 'Urgent: spill', 'words with the colour, and the reason');
  assert.ok((await sizeOf(chip)).font >= 15);
  // On screen it is ahead of every job without an urgent mark (the next-job card, then the rows).
  const order = await page.evaluate(() => [...document.querySelectorAll('.sup-jobs [data-test="next-job"][data-task], .sup-jobs li[data-task]')].map((n) => [n.dataset.task, !!n.querySelector('[data-mark="asked-urgent"], [data-mark="do-next"]')]));
  const onScreen = order.findIndex(([id]) => id === job.id);
  const plain = order.findIndex(([, marked]) => !marked);
  assert.ok(onScreen >= 0 && (plain === -1 || onScreen < plain), JSON.stringify(order));
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/p17-queue-390.png`, fullPage: true });
  assert.deepEqual(errors, []);
  await context.close();
});

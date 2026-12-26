// Reviewers, 26 Dec 2026 (round 3b), on a 390 by 844 phone: Edit map never gives one range across a marked
// change; a job marked "Do this next" is seen to move to the top and the count says the same words; a
// cleaning audit is dated on the site's day, not the device's. Made-up data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole, assertShownInView } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });
const flat = (s) => (s || '').replace(/\s+/g, ' ').trim();
const phone = (o) => openPage(env, { width: 390, height: 844, touch: true, locale: 'en-GB', timezoneId: 'UTC', ...o });

test('Edit map with a marked change: the guide says after and before apart, as the Result does, and the step ranges are the walks after it', async () => {
  const { context, page, errors } = await phone({ path: '#/process', clock: '2026-12-25T14:00:00Z', example: 'polyclinic', department: null });
  const marked = await page.evaluate(async () => {
    const { runCommand } = await import('/app/core/commands.js');
    const me = { type: 'human', role: 'ops-manager' }; const out = [];
    for (const x of (await runCommand(window.ospeli.core, 'ospeli_maps_list', {}, me)).maps) {
      const m = await runCommand(window.ospeli.core, 'ospeli_maps_get', { mapId: x.id }, me);
      if (m.changeAfterWalk && m.changeAfterWalk < m.range.count) out.push({ id: m.id, after: m.range.count - m.changeAfterWalk, mark: m.changeAfterWalk });
    }
    return out;
  });
  assert.ok(marked.length, 'the example has a map with a marked change');
  for (const m of marked) {
    await page.goto(`${env.appUrl}#/process/${m.id}`);
    await page.waitForSelector('[data-test="walk-longest"]');
    const head = flat(await page.textContent('[data-test="walk-longest"]')); 
    // One line for both sides when the same wait is the longest on every walk; otherwise the before side has its own line.
    const own = page.locator('[data-test="walk-before-change"]'); const before = (await own.count()) ? flat(await own.textContent()) : '';
    assert.ok(before || / before the change, .* after it$/.test(head), head);
    await page.goto(`${env.appUrl}#/process/${m.id}/edit`);
    await page.waitForSelector('[data-suggestion="walks-longest"]');
    const note = flat(await page.textContent('[data-suggestion="walks-longest"]'));
    assert.ok(note.startsWith(head), `${m.id}: ${note} / ${head}`);
    assert.ok(note.includes(before), `${m.id}: ${note} / ${before}`);
    assert.equal(flat(await page.textContent('[data-test="steps-after-change"]')), `Each range here is from the walks after the change (after walk ${m.mark}). The Result tab has both sides.`);
    const list = flat(await page.textContent('[data-test="step-list"]'));
    assert.ok(list.includes(`(the same on all ${m.after} walks)`), `counts the walks after the change only: ${list}`);
  }
  assert.deepEqual(errors, []);
  await context.close();
});

test('Task board: "Do this next" moves the job to the top group, on the screen; the team count says "marked do next" and "urgent"', async () => {
  const { context, page, errors } = await phone({ path: '#/support', clock: '2026-11-10T14:00:00Z' });
  await setRole(page, 'support-supervisor');
  await page.waitForSelector('.sup[data-role="support-supervisor"] [data-test="board"]');
  const firstIds = () => page.locator('[data-test="board-first"] li[data-task]').evaluateAll((e) => e.map((x) => x.dataset.task));
  const others = page.locator('[data-area]:not([data-area="first"]) li[data-task]').filter({ has: page.locator('[data-test="to-front"]') });
  assert.equal(await page.locator('[data-area]:not([data-area="first"]) [data-mark]').count(), 0, 'no urgent job is left under an area');
  const id = await others.last().getAttribute('data-task'); const team = await others.last().getAttribute('data-team');
  await others.last().locator('[data-test="to-front"]').tap();
  await page.waitForSelector(`[data-test="board-first"] li[data-task="${id}"] [data-mark="do-next"]`);
  assert.equal(await page.locator('[data-test="board"] > section').first().getAttribute('data-area'), 'first');
  await page.waitForTimeout(600); // the page follows the tapped job
  await assertShownInView(page.locator(`li[data-task="${id}"]`), 'the tapped job');
  const counts = flat(await page.textContent('[data-test="team-counts"]'));
  assert.match(flat(await page.textContent(`[data-test="team-counts"] [data-team="${team}"]`)), /· 1 marked do next/);
  assert.doesNotMatch(flat(await page.textContent('.sup')), /first in line/);
  const said = [...counts.matchAll(/(\d+) (?:urgent|marked do next)/g)].reduce((n, x) => n + Number(x[1]), 0);
  assert.equal(said, (await firstIds()).length, 'the counts are the jobs in the top group');
  await page.locator(`li[data-task="${id}"] [data-test="to-front"]`).tap({ timeout: 8000 });
  await page.waitForSelector(`[data-area]:not([data-area="first"]) li[data-task="${id}"]`);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth) <= 0, 'no sideways scroll');
  assert.deepEqual(errors, []);
  await context.close();
});

test('a cleaning audit saved at 22:30 at the site (02:30 UTC the next day, a device in UTC) is dated on the site\'s day', async () => {
  const { context, page, errors } = await phone({ path: '#/support', clock: '2026-11-11T02:30:00Z' });
  await setRole(page, 'support-supervisor');
  await page.waitForSelector('.sup[data-role="support-supervisor"]');
  const off = await page.evaluate(async () => {
    const { runCommand } = await import('/app/core/commands.js');
    await runCommand(window.ospeli.core, 'ospeli_support_audit_record', { locationId: 'ward-c1', riskCategory: 'high', passed: ['floor'], failed: ['bins'] }, { type: 'human', role: 'support-supervisor' });
    return (await window.ospeli.core.listEntities('site')).find((s) => s.utcOffsetMinutes != null)?.utcOffsetMinutes;
  });
  assert.equal(off, -240, 'the example site is at UTC-4');
  await page.evaluate(() => { location.hash = '#/support/audit'; });
  const area = page.locator('[data-test="aud-areas"] [data-area="ward-c1"]');
  await area.waitFor();
  assert.match(flat(await area.locator('summary').textContent()), /last 10 Nov$/);
  assert.match(flat(await area.locator('.sup-audit-list li').first().textContent()), /^10 Nov: 50%/);
  assert.deepEqual(errors, []);
  await context.close();
});

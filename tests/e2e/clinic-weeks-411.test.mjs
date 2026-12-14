// ospeli/ospeli#411 on screen: Clinic day shows the four clinic measures (wait to be seen, missed
// appointments, left before being seen, late clinic starts) for each of the last 4 weeks, per site and
// for both sites, with the week of the change marked. On a fresh Example Polyclinic install (the P21
// month seed) with the clock at Fri 29 Jan 2027 15:00 at the site, both sites' wait to be seen reads
// 24, 26, 16, 25 min (#378: today runs a little behind; was 22) in week order (clinic weeks from Monday, #486; 7 days back from now gave 30, 33, 17, 18). A small table per site, no sideways scroll at 360, 390 or 1280 px.
// Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { startApp, openPage, setRole } from './helpers.mjs';

const SHOTS = process.env.OSPELI_SHOTS || null;
const CLOCK = '2027-01-29T19:00:00Z'; // Friday 15:00 at the example site (UTC-4)

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

for (const [width, height] of [[390, 844], [360, 800], [1280, 860]]) {
  test(`done_when (#411) at ${width} px: Clinic day shows the four measures for each of the last 4 weeks, per site and both, change week marked`, async () => {
    const { context, page, errors } = await openPage(env, { width, height, touch: width < 1000, clock: CLOCK, example: 'polyclinic', department: null, locale: 'en-GB', timezoneId: 'UTC' });
    await setRole(page, 'outpatient-manager');
    // #371: late starts are off by default at Example Polyclinic; this test checks the figure, so the manager switches it on first.
    await page.evaluate(async () => { const { runCommand } = await import('/app/core/commands.js'); await runCommand(window.ospeli.core, 'ospeli_clinics_late_starts_set', { on: true }, { type: 'human', role: 'outpatient-manager' }); });
    await page.evaluate(() => { location.hash = '#/clinics/summary'; });
    await page.waitForSelector('[data-test="site-weeks"]');
    // What the one calculation says for the same weeks, read in the page.
    const want = await page.evaluate(async () => {
      const { runCommand } = await import('/app/core/commands.js');
      const { measureWords } = await import('/app/core/clinic-measures.js');
      const out = await runCommand(window.ospeli.core, 'ospeli_clinics_day_summary', {}, { type: 'human', role: 'outpatient-manager' });
      const sw = out.siteWeeks;
      const mins = (s) => (s == null ? '–' : String(Math.round(s / 60)));
      const cols = [...sw.sites.map((s) => s.id), 'both'];
      return Object.fromEntries(cols.map((id) => [id, sw.weeks.map((w) => {
        const m = id === 'both' ? w.both : w.bySite[id];
        return { wait: mins(m.waitToBeSeenMedianSec), missed: measureWords(m).missed, left: measureWords(m).leftUnseen, late: measureWords(m).lateStarts, change: w.changes.length > 0 };
      })]));
    });
    assert.deepEqual(Object.keys(want), ['site-central', 'site-riverside', 'both']);
    const box = page.locator('[data-test="site-weeks"]');
    for (const [id, weeks] of Object.entries(want)) {
      const table = box.locator(`table[data-site="${id}"]`);
      assert.equal(await table.count(), 1, `a table for ${id}`);
      assert.equal(await table.locator('tbody tr').count(), 4, `${id}: four weeks, not a month total`);
      for (const [i, w] of weeks.entries()) {
        const row = table.locator(`tbody tr[data-week="${i + 1}"]`);
        const cell = async (k) => (await row.locator(`[data-measure="${k}"]`).innerText()).trim();
        assert.equal(await cell('wait'), w.wait, `${id} week ${i + 1}: wait`);
        assert.equal(await cell('missed'), w.missed, `${id} week ${i + 1}: missed`);
        assert.equal(await cell('left'), w.left, `${id} week ${i + 1}: left`);
        assert.equal(await cell('late'), w.late, `${id} week ${i + 1}: late`);
        assert.equal(await row.getAttribute('data-change'), String(w.change), `${id} week ${i + 1}: change mark`);
        if (w.change) assert.match(await row.locator('th').innerText(), /change/i, 'the change week says so in words');
      }
    }
    // The issue's figures, both sites, in week order.
    const both = await box.locator('table[data-site="both"] tbody [data-measure="wait"]').allInnerTexts();
    assert.deepEqual(both.map((x) => x.trim()), ['24', '26', '16', '25']); // #486: clinic weeks from Monday; #378: week 4 is 25 (was 22)
    assert.deepEqual(want.both.map((w) => w.change), [false, true, false, false], 'the change (Sat 16 Jan) is in week 2, from Mon 11 (#486)');
    assert.match(await box.locator('caption').first().innerText(), /Central site/);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth) <= 0, 'no sideways scroll');
    if (SHOTS) {
      mkdirSync(SHOTS, { recursive: true });
      await box.scrollIntoViewIfNeeded();
      await box.screenshot({ path: `${SHOTS}/clinic-weeks-${width}.png` });
    }
    assert.deepEqual(errors, []);
    await context.close();
  });
}

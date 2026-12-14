// ospeli/ospeli#368, desk side (hospitality re-review r9), at 390x844: the clinic receptionist logs a
// concern, then opens Shift handover on the same phone. It shows "Concerns logged on this phone today: 1"
// with the record number and the reply-due date, no note, says this phone only, and no longer says
// "Not shown for your role" in the first part. Example Polyclinic, fixed clock; synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const CLOCK = '2026-11-10T14:00:00Z';
const run = (page, name, input, role) => page.evaluate(async ([n, i, r]) => {
  const { runCommand } = await import('/app/core/commands.js');
  try { return await runCommand(window.ospeli.core, n, i, { type: 'human', role: r }); } catch (err) { return { error: err.code, message: err.message }; }
}, [name, input, role]);

test('done_when (#368 desk) at 390x844: the receptionist\'s handover lists the concern logged on this phone today', { timeout: 180000 }, async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, clock: CLOCK, example: 'polyclinic', department: 'outpatients' });
  await setRole(page, 'clinic-receptionist');
  const { options } = await run(page, 'ospeli_experience_themes_get', {}, 'clinic-receptionist');
  const out = await run(page, 'ospeli_experience_complaint_log', { kind: 'concern', channel: 'in-person', serviceId: options.services[0].id, theme: 'waiting', note: 'Waited past the booked time' }, 'clinic-receptionist');
  assert.equal(out.stage, 'received', JSON.stringify(out));
  await page.evaluate(() => { location.hash = '#/home/handover'; });
  const box = page.locator('#main [data-test="handover"] [data-test="handover-complaints"]');
  await box.locator('[data-test="handover-logged-today"]').waitFor({ timeout: 60000 });
  const words = (await box.innerText()).replace(/\s+/g, ' ');
  assert.match(words, /Concerns logged on this phone today: 1\b/, words);
  assert.match(words, new RegExp(`${out.recordId.toUpperCase()} concern, .*reply due `), words);
  assert.match(words, /This phone only: concerns logged on other phones are not shown/, words);
  assert.doesNotMatch(words, /Not shown for your role|Waited past/, words);
  assert.deepEqual(errors, []);
  await context.close();
});

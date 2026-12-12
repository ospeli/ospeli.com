// ospeli/ospeli#429 (last point): the action form made from a Result's longest wait offers the walk's
// department's own roles as owners. A day-surgery walk at Example Polyclinic (whose site roles are
// clinic roles) offers Day surgery's roles first: its usual role and role group (departments.js) and
// the roles of its walk words that are on the role list ("Transport assistant"). Owners are roles on
// the role list, never a person. 390x844 touch phone, clock pinned. Synthetic walks only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';
import { walkIt } from './result-seed.mjs';
import { departmentById, ROLE_GROUPS } from '../../web/app/modules/departments.js';
import { roleById } from '../../web/app/core/model.js';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const STEPS = [['Arrived at reception', 'Patient'], ['Admission checks', 'Day-ward nurse'], ['Walked to the operating room', 'Transport assistant'], ['In the operating room', 'Operating-room team'], ['Recovery', 'Recovery nurse']];
const WALK = STEPS.map(([name, role], i) => ({ name, role, wait: [60, 120, 600, 180, 90][i], work: [10, 300, 240, 1800, 900][i] }));

test('390x844, Day surgery chosen: the action owner list offers the day-surgery roles first', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, touch: true, example: 'polyclinic', department: 'day-surgery', path: '#/process', locale: 'en-GB', timezoneId: 'UTC', clock: '2026-11-17T09:00:00Z' });
  await walkIt(page, WALK, { title: 'Day-case visit', department: 'day-surgery' });
  // The polyclinic has example maps of its own: this walk's map is the one with its title.
  const mapId = await page.evaluate(async () => (await window.ospeli.core.getMeta('process-maps'))?.maps?.find((x) => x.title === 'Day-case visit')?.id);
  assert.ok(mapId, 'the day-case map is made');
  await page.goto(`${env.appUrl}#/process`);
  await page.waitForFunction(() => !document.querySelector('[data-test="result-panel"]'));
  await page.goto(`${env.appUrl}#/process/${mapId}`);
  await page.waitForSelector('[data-test="result-action-open"]');
  await page.locator('[data-test="result-action-open"]').first().tap();
  await page.waitForSelector('[data-test="result-action-form"]');
  const owners = await page.locator('[data-test="ra-owner"] option').evaluateAll((os) => os.map((o) => o.value));
  const want = [...new Set([departmentById('day-surgery').role, ...ROLE_GROUPS['day-surgery'], 'porter'])];
  for (const id of want) assert.ok(owners.includes(id), `${roleById(id).name} is offered (${owners.join(', ')})`);
  assert.deepEqual(owners.slice(0, want.length).sort(), [...want].sort(), 'the department\'s roles come first');
  const group = page.locator('[data-test="ra-owner"] optgroup').first();
  assert.equal(await group.getAttribute('label'), 'Day surgery');
  assert.equal(new Set(owners).size, owners.length, 'each role once');
  assert.ok(owners.every((id) => roleById(id)), 'every owner is a role on the role list');
  const sel = await page.locator('[data-test="ra-owner"]').boundingBox();
  assert.ok(sel.height >= 44, `owner picker ${sel.height}px tall`);
  assert.deepEqual(errors, []);
  await context.close();
});

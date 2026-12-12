// ospeli/ospeli#479 (critic 12 Dec, major, pilot pack): one site, one long-wait limit. The lead sets
// "Check in after: 30 min" at its own set-up; a phone that takes its set-up from the lead's weekly file
// starts with 30 min picked on its last step (the person may still change it). The limit travels in the
// set-up part of the file (clinic.waitLimit: minutes, or null for Off); older files without it read as
// before (Off). Synthetic phones; made-up site and clinic names.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { weekFileFrom, addWeekFile } from '../../web/app/core/week-pool.js';
import { setupFromFile } from '../../web/app/core/setup-file.js';
import { readClinicFile } from '../../web/app/core/clinic-pool.js';

const lead = { type: 'human', role: 'outpatient-manager' };
const run = (core) => (name, input = {}) => runCommand(core, name, input, lead);
async function phone(answers) {
  const t = Date.parse('2026-11-10T07:00:00.000Z');
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  if (answers) await writeOwnSetup(core, answers, { offsetMinutes: -240, run: run(core) });
  return core;
}
const OWN = { ...ownDefaults(), sites: ['Hilltop', 'Lakeside'], clinics: ['General medicine', 'Foot care'] };

test('#479 done_when 1 (unit): the lead\'s 30 min is in its weekly file and comes back as the taker\'s pick', async () => {
  const one = await phone({ ...OWN, waitLimit: 30 });
  const { file } = await weekFileFrom(one, lead);
  assert.equal(file.clinic.waitLimit, 30, 'the set-up part carries the limit');
  const got = setupFromFile(JSON.stringify(file));
  assert.equal(got.error, undefined, got.error);
  assert.equal(got.waitLimit, 30);
});

test('#479: Off travels as Off, and a limit changed later on Clinic day travels as changed', async () => {
  const off = await phone({ ...OWN, waitLimit: null });
  const f1 = (await weekFileFrom(off, lead)).file;
  assert.ok(Object.hasOwn(f1.clinic, 'waitLimit'));
  assert.equal(f1.clinic.waitLimit, null);
  assert.equal(setupFromFile(JSON.stringify(f1)).waitLimit, null);
  await run(off)('ospeli_clinics_wait_limit_set', { minutes: 45 });
  assert.equal(setupFromFile(JSON.stringify((await weekFileFrom(off, lead)).file)).waitLimit, 45);
});

test('#479: an older file with no limit reads as Off; a damaged limit is refused; an example phone\'s file carries none', async () => {
  const one = await phone({ ...OWN, waitLimit: 30 });
  const { file } = await weekFileFrom(one, lead);
  const old = JSON.parse(JSON.stringify(file)); delete old.clinic.waitLimit;
  const r = setupFromFile(JSON.stringify(old));
  assert.equal(r.error, undefined, r.error);
  assert.equal(r.waitLimit, null);
  for (const bad of [0, -5, 2.5, '30', 9999, { minutes: 30 }]) {
    const f = JSON.parse(JSON.stringify(file)); f.clinic.waitLimit = bad;
    assert.match(readClinicFile(JSON.stringify(f.clinic)).error || '', /damaged \(its long-wait limit\)/, String(bad));
  }
  const ex = await phone(null);
  const exFile = (await weekFileFrom(ex, lead)).file;
  assert.ok(!exFile.clinic || !Object.hasOwn(exFile.clinic, 'waitLimit'), 'no own set-up, no limit in the file');
});

test('#479: a weekly file carrying a limit is still accepted at the combine, and nothing is changed by the limit', async () => {
  const one = await phone({ ...OWN, waitLimit: 30 });
  const got = setupFromFile(JSON.stringify((await weekFileFrom(one, lead)).file));
  const two = await phone({ ...got.answers, waitLimit: got.waitLimit });
  const before = (await one.events()).filter((e) => e.type === 'clinics.wait-limit-set').length;
  const r = await addWeekFile(one, JSON.stringify((await weekFileFrom(two, lead)).file), lead);
  assert.equal(r.ok, true, r.words);
  assert.equal((await one.events()).filter((e) => e.type === 'clinics.wait-limit-set').length, before, 'a combine never sets this phone\'s limit');
});

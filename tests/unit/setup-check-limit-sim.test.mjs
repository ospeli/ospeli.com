// SIM-1 layer 2 week 1, item 2 (docs/pilot/sim/layer2-week-1.md in ospeli/ospeli): a desk phone set
// to a 30-minute long-wait check-in was never caught at week 0. The set-up check (a set-up-only weekly
// file added on the lead's phone) said "Its set-up matches this phone's set-up." because it compares
// sites, hours and clinics only. done_when: the same check, with the long-wait setting different, does
// not say the set-up matches; it names both settings and who puts them right; nothing is changed.
// Same settings: the words are as before. Synthetic phones; made-up site and clinic names.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { weekFileFrom, addWeekFile } from '../../web/app/core/week-pool.js';

const lead = { type: 'human', role: 'outpatient-manager' };
const run = (core) => (name, input = {}) => runCommand(core, name, input, lead);
async function phone(answers) {
  const t = Date.parse('2026-12-28T12:00:00.000Z');
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  await writeOwnSetup(core, answers, { offsetMinutes: -240, run: run(core) });
  return core;
}
const OWN = { ...ownDefaults(), sites: ['Hilltop', 'Lakeside'], clinics: ['General medicine', 'Foot care'] };
const limitSets = async (core) => (await core.events()).filter((e) => e.type === 'clinics.wait-limit-set').length;

test('SIM-1 L2 item 2: a desk phone set to 30 min is caught by the week 0 set-up check', async () => {
  const leadPhone = await phone({ ...OWN, waitLimit: null });
  const desk = await phone({ ...OWN, waitLimit: 30 });
  const before = await limitSets(leadPhone);
  const r = await addWeekFile(leadPhone, JSON.stringify((await weekFileFrom(desk, lead)).file), lead);
  assert.doesNotMatch(r.words, /set-up matches this phone/, r.words);
  assert.equal(r.setupMatches, false);
  assert.match(r.words, /long-wait check-in/);
  assert.match(r.words, /Off/);
  assert.match(r.words, /30 min/);
  assert.match(r.words, /site lead/);
  assert.match(r.words, /Nothing was changed\.$/);
  // #483 point 2: the words send the lead to set the phone up again, not to a card a desk phone cannot use.
  assert.match(r.words, /Set that phone up again from the site lead's file, with the long-wait step on Off/);
  assert.doesNotMatch(r.words, /on each phone/);
  assert.equal((r.words.match(/Nothing was changed\./g) || []).length, 1, r.words);
  assert.equal(await limitSets(leadPhone), before, 'the check never sets a limit');
});

test('SIM-1 L2 item 2: the other way round (lead 30 min, desk Off) is caught too', async () => {
  const leadPhone = await phone({ ...OWN, waitLimit: 30 });
  const desk = await phone({ ...OWN, waitLimit: null });
  const r = await addWeekFile(leadPhone, JSON.stringify((await weekFileFrom(desk, lead)).file), lead);
  assert.equal(r.setupMatches, false);
  assert.match(r.words, /30 min/);
  assert.match(r.words, /Off/);
});

test('SIM-1 L2 item 2: the same long-wait setting on both phones still says the set-up matches', async () => {
  for (const w of [null, 30]) {
    const leadPhone = await phone({ ...OWN, waitLimit: w });
    const desk = await phone({ ...OWN, waitLimit: w });
    const r = await addWeekFile(leadPhone, JSON.stringify((await weekFileFrom(desk, lead)).file), lead);
    assert.equal(r.setupMatches, true, String(w));
    assert.equal(r.words, 'No walks and no clinic taps in this file. Its set-up matches this phone\'s set-up. Nothing was changed.');
  }
});

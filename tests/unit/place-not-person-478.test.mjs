// ospeli/ospeli#478 (critic 12 Dec): "Set up your own clinic" refused ordinary site names as a person's
// name with no way through. Where the typed-text check is only unsure, the person answers once that the
// name is a place, not a person; the answer is kept with the set-up. Titled names, numbers and dates are
// still refused with no such answer. Made-up names only: synthetic data.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, ownProblem, ownUnsureName, ownSayPlace, ownAnswers, writeOwnSetup, OWN_SITE_KEY } from '../../web/app/core/own-setup.js';
import { setupFromFile } from '../../web/app/core/setup-file.js';

// Four of the critic's six pass with one answer each. "Blue Kite Clinic" and "Green Kite Annex" are left with no
// answer: the files' own place-name rule (processmap.js thingNameReadsAsPerson) reads "Blue Kite" as a person,
// so the set-up would pass and its weekly file and backup be refused. Changing that rule is a lead decision.
const SIX = ['Central Polyclinic', 'Market Street Clinic', 'Old Mill Health Post', 'St Mary Clinic'];
const STILL_HELD = ['Blue Kite Clinic', 'Green Kite Annex'];
const NOW = '2026-11-10T14:00:00.000Z';
const open = () => Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(NOW) });

test('#478: four of the critic\'s six site names pass ownProblem once each is answered "a place, not a person"', () => {
  for (const name of SIX) {
    let d = { ...ownDefaults(), sites: [name] };
    // Without the answer the step is still held, and the name to answer is offered.
    const before = ownProblem(d, 'sites');
    if (before) {
      assert.match(before, /may hold a person's name/, `${name}: only the unsure kind`);
      assert.equal(ownUnsureName(d, 'sites'), name, `${name}: offered as the name to answer`);
      d = ownSayPlace(d, name);
    }
    assert.equal(ownProblem(d, 'sites'), null, `${name}: passes`);
    assert.equal(ownProblem(d), null, `${name}: the whole set-up passes`);
    assert.equal(ownUnsureName(d, 'sites'), null);
  }
});

test('done_when (#478): "Dr Smith clinic" and "Mary Jones" are still refused; the titled name has no "place" answer', () => {
  const titled = { ...ownDefaults(), sites: ['Dr Smith clinic'] };
  assert.match(ownProblem(titled, 'sites'), /looks like it names a person/);
  assert.equal(ownUnsureName(titled, 'sites'), null, 'no place answer for a titled name');
  assert.match(ownProblem(ownSayPlace(titled, 'Dr Smith clinic'), 'sites'), /looks like it names a person/, 'answering does not let it through');
  const plain = { ...ownDefaults(), sites: ['Mary Jones'] };
  assert.match(ownProblem(plain, 'sites'), /^Site 1 may hold a person's name \("Mary Jones"\)/, 'refused until the person answers');
  const phone = { ...ownDefaults(), sites: ['Hilltop 0868 123 4567'] };
  assert.equal(ownUnsureName(phone, 'sites'), null);
  assert.match(ownProblem(ownSayPlace(phone, 'Hilltop 0868 123 4567'), 'sites'), /phone or ID number/);
});

test('#478 not met for two names: "Blue Kite Clinic" and "Green Kite Annex" get no place answer and stay refused', () => {
  for (const name of STILL_HELD) {
    const d = { ...ownDefaults(), sites: [name] };
    assert.match(ownProblem(d, 'sites'), /may hold a person's name/);
    assert.equal(ownUnsureName(d, 'sites'), null, `${name}: no answer offered`);
    assert.match(ownProblem(ownSayPlace(d, name), 'sites'), /may hold a person's name/, `${name}: an answer typed in does not let it through`);
  }
});

test('the answer is per name: a second unsure name is asked about on its own; clinics the same', () => {
  let d = ownSayPlace({ ...ownDefaults(), sites: ['Central Polyclinic', 'Market Street Clinic'] }, 'Central Polyclinic');
  assert.equal(ownUnsureName(d, 'sites'), 'Market Street Clinic');
  d = ownSayPlace(d, 'market street clinic');
  assert.equal(ownProblem(d, 'sites'), null);
  const c = { ...ownDefaults(), clinics: ['Diabetes', 'Old Mill Eye'] };
  assert.equal(ownUnsureName(c, 'clinics'), 'Old Mill Eye');
  assert.equal(ownProblem(ownSayPlace(c, 'Old Mill Eye'), 'clinics'), null);
});

test('kept with the set-up (the trail): ownAnswers keeps only answered names still in it; the write saves them', async () => {
  const d = ownSayPlace(ownSayPlace({ ...ownDefaults(), sites: ['Central Polyclinic', 'Hilltop'] }, 'Central Polyclinic'), 'Gone Name');
  const a = ownAnswers(d);
  assert.deepEqual(a.places, ['Central Polyclinic']);
  assert.equal(ownAnswers(ownDefaults()).places, undefined, 'nothing added when nothing was answered');
  const core = await open();
  await writeOwnSetup(core, d, { run: (name, input) => runCommand(core, name, input, { type: 'human', role: 'outpatient-manager' }) });
  const meta = await core.getMeta(OWN_SITE_KEY, null);
  assert.deepEqual(meta.places, ['Central Polyclinic']);
  assert.deepEqual((await core.listEntities('site')).map((s) => s.name).sort(), ['Central Polyclinic', 'Hilltop']);
});

test('without the answer, the write still refuses (the #407 rule is unchanged)', async () => {
  const core = await open();
  await assert.rejects(writeOwnSetup(core, { ...ownDefaults(), sites: ['Central Polyclinic'] }, { run: () => {} }), /may hold a person's name/);
});

// A desk phone takes its set-up from the lead's weekly file (#439): the lead's answer comes with the names,
// so "Central Polyclinic" is not refused there ("could not be read") and both phones combine.
import { weekFileFrom } from '../../web/app/core/week-pool.js';
import { setupProblem } from '../../web/app/core/clinic-pool.js';
test('#478 with #439: a set-up taken from a weekly file keeps the "place" answer and builds the same places', async () => {
  const lead = { type: 'human', role: 'outpatient-manager' };
  const phone = async (answers) => {
    const core = await open();
    if (answers) await writeOwnSetup(core, answers, { run: (name, input = {}) => runCommand(core, name, input, lead) });
    return core;
  };
  const lead2 = await phone(ownSayPlace(ownSayPlace({ ...ownDefaults(), sites: ['Central Polyclinic', 'Hilltop'], clinics: ['Diabetes', 'Old Mill Eye'] }, 'Central Polyclinic'), 'Old Mill Eye'));
  const { file } = await weekFileFrom(lead2, lead);
  const got = setupFromFile(JSON.stringify(file));
  assert.equal(got.error, undefined, got.error);
  assert.deepEqual(got.answers.sites, ['Central Polyclinic', 'Hilltop']);
  assert.deepEqual(got.answers.places, ['Central Polyclinic', 'Old Mill Eye']);
  const desk = await phone(got.answers);
  assert.equal(setupProblem(file.clinic.setup, await desk.listEntities()), null);
});

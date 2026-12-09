// ospeli/ospeli#407: the own set-up's site and clinic names (P23, core/own-setup.js) go through the
// same typed-text check as every other free text (kit.checkTypedText): a titled name, a phone, record
// or ID number, an email address or a date is refused, and so is text that may be a person's name.
// Refused at that step (ownProblem) and in the write itself (writeOwnSetup), so no path saves it.
// The names here are made up: synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { checkTypedText } from '../../web/app/core/kit.js';
import { ownDefaults, ownProblem, writeOwnSetup, OWN_CLINICS, OWN_NAME_ADVICE } from '../../web/app/core/own-setup.js';

const NOW = '2026-11-10T14:00:00.000Z';
const open = () => Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(NOW) });
const asManager = (core) => (name, input) => runCommand(core, name, input, { type: 'human', role: 'outpatient-manager' });
// What the typed-text check says of a text (as in a walk note: no notAName sent); null when it passes.
const typedRefusal = (label, text, advice) => {
  try { checkTypedText({ [label]: text }, [label], advice ? { advice } : undefined); return null; } catch (err) { return err; }
};

test('done_when (#407): a clinic named "Dr Smith clinic" is refused at the clinics step with the typed-text check\'s own words', () => {
  const d = { ...ownDefaults(), clinics: ['Diabetes', 'Dr Smith clinic'] };
  const said = ownProblem(d, 'clinics');
  assert.equal(said, typedRefusal('Clinic 2', 'Dr Smith clinic', OWN_NAME_ADVICE).message);
  assert.match(said, /^Clinic 2 looks like it names a person\. .*never who\. Ospeli holds no personal details\.$/);
  assert.equal(ownProblem(d, 'sites'), null, 'an earlier step is not held back by a later one');
});

test('done_when (#407): "Diabetes" and "Eye clinic" pass; the example clinic names and default sites pass', () => {
  assert.equal(ownProblem({ ...ownDefaults(), clinics: ['Diabetes', 'Eye clinic'] }), null);
  assert.equal(ownProblem({ ...ownDefaults(), clinics: OWN_CLINICS.slice(0, 8).map((c) => c.name) }), null);
  assert.equal(ownProblem(ownDefaults()), null);
});

test('done_when (#407): a site name with a phone number is refused at the sites step', () => {
  const d = { ...ownDefaults(), sites: ['Main site', 'Hilltop 0868 123 4567'] };
  const said = ownProblem(d, 'sites');
  assert.equal(said, typedRefusal('Site 2', 'Hilltop 0868 123 4567', OWN_NAME_ADVICE).message);
  assert.match(said, /^Site 2 looks like it holds a phone or ID number\./);
});

test('a name that may be a person\'s (no title) is refused too, in plain words with no "send again" instruction', () => {
  const said = ownProblem({ ...ownDefaults(), clinics: ['Ana Lopez clinic'] }, 'clinics');
  assert.ok(said, 'refused');
  assert.match(said, /^Clinic 1 may hold a person's name \("Ana Lopez"\)\. /);
  assert.doesNotMatch(said, /notAName|send the same input/);
});

// The rule itself: own set-up never saves a site or clinic name that the typed-text check refuses.
const NAMES = ['Dr Smith clinic', 'Mr Patel eye clinic', 'Ana Lopez clinic', 'Hilltop 0868 123 4567', 'Clinic desk@example.org',
  'Nurse Jones clinic', 'Prof. Okafor clinic', 'Diabetes', 'Eye clinic', 'Main site', 'Second site', 'Hilltop', 'Lakeside', 'Skin clinic', 'Bridge Street'];
test('the write itself (#407): writeOwnSetup saves a site or clinic name exactly when the typed-text check lets it through', async () => {
  for (const name of NAMES) {
    const refused = !!typedRefusal('name', name);
    for (const where of ['sites', 'clinics']) {
      const d = { ...ownDefaults(), [where]: where === 'sites' ? ['Main site', name] : ['Diabetes', name] };
      if (name === 'Main site' && where === 'sites') d.sites = ['Second site', name];
      if (name === 'Diabetes' && where === 'clinics') d.clinics = ['Eye clinic', name];
      const core = await open();
      let saved = true;
      try { await writeOwnSetup(core, d, { run: asManager(core) }); } catch { saved = false; }
      assert.equal(saved, !refused, `${where}: "${name}" ${refused ? 'is refused in a walk note, so must not be saved' : 'passes the check, so is saved'}`);
      if (!saved) {
        assert.equal((await core.listEntities('site')).length, 0, `${where}: "${name}": nothing written`);
        assert.equal(await core.getMeta('own-site', null), null);
      }
    }
  }
});

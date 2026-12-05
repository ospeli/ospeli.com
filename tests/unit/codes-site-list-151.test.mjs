// Issue #151 (decision record 2026-11-20, patient codes without names): Ospeli holds no name, and
// the site keeps the list that links a code to a person. The words must say so honestly (no direct
// identifiers; code plus the site's list is personal data; never "non-identifying"), and two
// unconnected devices that both made "Patient P1" for different people must not merge silently
// into one patient when their logs meet. Synthetic data only; no name or record number anywhere.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand, listCommands } from '../../web/app/core/commands.js';
import * as codes from '../../web/app/core/codes.js';

const NOW = '2026-11-06T18:00:00.000Z';
const EARLIER = '2026-11-06T15:00:00.000Z';
const person = { type: 'human', role: 'booking-clerk' };
const src = (p) => readFileSync(new URL(`../../web/app/${p}`, import.meta.url), 'utf8');

test('the words say the site holds the list, and code plus list is personal data', () => {
  assert.match(codes.SITE_LIST_WORDS, /Ospeli does not identify patients\. Your site holds the list that links a code to a person/);
  assert.match(codes.SITE_LIST_WORDS, /personal data/);
  const cmds = Object.fromEntries(listCommands().map((c) => [c.name, c]));
  for (const name of ['ospeli_codes_list', 'ospeli_codes_open', 'ospeli_slots_appointments']) {
    const s = cmds[name].summary;
    assert.doesNotMatch(s, /no name or other personal detail is held/i, `${name} overstates`);
    assert.match(s, /no direct identifiers/i, `${name} says what it holds`);
    assert.match(s, /site holds the list that links a code to a person/i, `${name} says who holds the link`);
  }
  for (const f of ['core/codes.js', 'core/beds.js', 'core/code-commands.js', 'core/slot-commands.js', 'api/commands.json', 'api/README.md']) {
    assert.doesNotMatch(src(f), /non-identifying|no name or other personal detail is held/i, `${f} still overstates`);
  }
});

test('a second, different opening of the same code (two unconnected devices) is flagged, not merged silently', () => {
  const ev = (subject, at, data, actorRole = 'booking-clerk') => ({ type: 'code.opened', subject, actorRole, at, data });
  const a = { kind: 'outpatient-referral', service: 'eye', source: 'referral' };
  const d = codes.deriveCodes([
    ev('pc-00001', EARLIER, a),
    ev('pc-00001', NOW, { ...a, service: 'diabetes' }), // the other device's P1: another person
    ev('pc-00002', EARLIER, a),
    ev('pc-00002', EARLIER, a), // the very same event read twice: one opening, no clash
  ]);
  assert.equal(d.codes.get('pc-00001').clash, true);
  assert.equal(d.codes.get('pc-00001').service, 'eye', 'the first opening is still the one kept');
  assert.equal(d.codes.get('pc-00002').clash, false);
});

test('the list and one code say when a code was opened twice, and the list carries the site-list words', async () => {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(NOW) });
  await loadSyntheticHospital(core, { end: NOW, modules: false });
  const kinds = await runCommand(core, 'ospeli_codes_kinds', {}, person);
  const k = kinds.kinds.find((x) => x.openRoles.includes('booking-clerk'));
  const made = await runCommand(core, 'ospeli_codes_open', { kind: k.id, service: k.services[0].id, source: k.sources[0] }, person);
  const quiet = await runCommand(core, 'ospeli_codes_list', {}, person);
  assert.equal(quiet.codes.find((x) => x.code === made.code).clash, false);
  assert.match(quiet.note, /Your site holds the list that links a code to a person/);
  // The same number made on another device for another patient arrives in the log.
  await core.appendEvents([{ type: 'code.opened', subject: made.code, actorRole: 'booking-clerk', at: '2026-11-06T17:30:00.000Z',
    data: { kind: k.id, service: k.services.at(-1).id, source: k.sources[0] } }], 'system', 'test: the other device');
  const list = await runCommand(core, 'ospeli_codes_list', {}, person);
  const c = list.codes.find((x) => x.code === made.code);
  assert.equal(c.clash, true);
  const one = await runCommand(core, 'ospeli_codes_get', { code: made.code }, person);
  assert.equal(one.code.clash, true);
  assert.match(one.note, /opened twice/);
});

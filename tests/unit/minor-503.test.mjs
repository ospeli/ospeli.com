// ospeli/ospeli#503 (Critic, 15 Dec 2026), items 2 and 4. Made-up names and example data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand, listCommands } from '../../web/app/core/commands.js';
import { ownDefaults, ownProblem, ownSayPlace } from '../../web/app/core/own-setup.js';

test('#503 item 2: a clinic named after its doctor is still refused, and the message says what to type instead', () => {
  const said = ownProblem({ ...ownDefaults(), sites: ['Dr John Smith Clinic'] }, 'sites');
  assert.match(said, /^Site 1 looks like it names a person\./);
  assert.match(said, /street or area/i);
  // What the advice leads to goes on: at once, or after the one "a place, not a person" tap (#478).
  for (const name of ['Mill Street clinic', 'Riverside clinic']) assert.equal(ownProblem(ownSayPlace({ ...ownDefaults(), sites: [name] }, name), 'sites'), null, `${name}: the advice works`);
});

test('#503 item 4: at a site with no hospital an agent is not told about "this hospital": the refusal, the trail and the command list say "site"', async () => {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date('2026-12-15T14:20:00.000Z') });
  await loadSyntheticHospital(core, { end: '2026-12-15T14:20:00.000Z', example: 'polyclinic' });
  for (const name of ['ospeli_clinics_queue', 'ospeli_agents_set_access']) {
    const input = name === 'ospeli_agents_set_access' ? { allowed: true } : {};
    const err = await runCommand(core, name, input, { type: 'agent', agent: 'desk-helper', role: 'clinic-receptionist' }).then(() => null, (e) => e);
    assert.equal(err?.code, 'agents-off', name);
    assert.match(err.message, /^Agent access is off for this site\b/, name);
  }
  const refused = (await core.auditLog()).filter((e) => e.action === 'agent.refused');
  assert.ok(refused.length >= 2);
  assert.equal(refused.some((e) => /hospital/i.test(e.detail.why)), false, 'the trail says site too');
  assert.deepEqual(listCommands().filter((c) => /\bthis hospital\b/i.test(c.summary)).map((c) => c.name), []);
});

// #503 item 3: the app only knows taps, so when none were made it says so, and never "0 were spoken to",
// which reads as a desk that spoke to nobody (the example month has no check-in taps at all).
test('#503 item 3: no check-in taps reads "none recorded as spoken to", not "0 were spoken to"', async () => {
  const { longWaitWords } = await import('../../web/app/core/clinic-measures.js');
  assert.equal(longWaitWords({ pastLimit: 117, spokenTo: 0 }), '117 waited past the limit; none recorded as spoken to');
  assert.doesNotMatch(longWaitWords({ pastLimit: 0, spokenTo: 0 }), /\b0 were spoken to/);
  assert.equal(longWaitWords({ pastLimit: 9, spokenTo: 6 }), '9 waited past the limit; 6 were spoken to', 'a count above none is unchanged');
});

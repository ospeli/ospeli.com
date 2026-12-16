// Backup reminder on a phone with no site server (panel call 16 Dec 2026, pilot-1 gate,
// docs/decisions/2026-12-16-panel-pilot1-gate-calls.md item 1): on by default once the site's own
// set-up has finished (none on the example or before set-up); switched off or on on the Data page, each
// switch kept in the audit trail with the role and the time; the last switch is the setting. A reminder,
// never "automatic". Works with AI off (agents are off on a new phone). Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { reminderOf, readReminder, setReminder, reminderChangeWords, REMINDER_ACTION } from '../../web/app/core/backup-age.js';

const NOW = '2026-11-10T10:00:00.000Z'; // a Tuesday, in opening hours (08:00 to 16:00, UTC)
const human = (role) => ({ type: 'human', role });
async function phone({ own = true } = {}) {
  let t = Date.parse(NOW);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  if (own) await writeOwnSetup(core, ownDefaults(), { run: (name, input) => runCommand(core, name, input, human('outpatient-manager')) });
  return { core, advance: (min) => { t += min * 60e3; } };
}

test('default: no own set-up, no reminder; own set-up finished, the reminder is on with no switch yet', async () => {
  assert.deepEqual(reminderOf([], null), { own: false, on: false, changed: null });
  assert.deepEqual(reminderOf([], { sites: ['Main site'] }), { own: true, on: true, changed: null });
  const before = await phone({ own: false });
  assert.equal((await readReminder(before.core)).on, false, 'nothing set up: nothing to remind about');
  const { core } = await phone();
  assert.ok(!(await core.agentAccessInUse()), 'AI helpers are off: the reminder needs none');
  assert.deepEqual(await readReminder(core), { own: true, on: true, changed: null }, 'on from the end of own set-up');
});

test('an example phone (synthetic) gets no reminder, even with an own-site entry', async () => {
  const { core } = await phone();
  await core.setMeta('synthetic', true);
  assert.equal((await readReminder(core)).on, false);
});

test('the switch: off then on, each logged with role and time; the last one is the setting', async () => {
  const { core, advance } = await phone();
  advance(370); // 16:10
  await setReminder(core, 'outpatient-manager', false);
  let r = await readReminder(core);
  assert.equal(r.on, false);
  assert.deepEqual(r.changed, { on: false, at: '2026-11-10T16:10:00.000Z', byRole: 'outpatient-manager' });
  const entry = (await core.auditLog()).filter((e) => e.action === REMINDER_ACTION).at(-1);
  assert.equal(entry.actorRole, 'outpatient-manager');
  assert.deepEqual(entry.detail, { on: false });
  assert.equal(reminderChangeWords(r.changed, 'Outpatient manager', Date.parse('2026-11-10T17:00:00Z')).replace(/\d\d:\d\d/, 'HH:MM'),
    'Backup reminder turned off by Outpatient manager at HH:MM.');
  advance(5);
  await setReminder(core, 'clinic-nurse', true);
  r = await readReminder(core);
  assert.equal(r.on, true);
  assert.equal(r.changed.byRole, 'clinic-nurse');
  assert.equal((await core.verifyAudit()).ok, true, 'the trail still checks');
});

test('the words say reminder, never automatic', () => {
  const words = reminderChangeWords({ on: true, at: NOW }, 'Outpatient manager', Date.parse(NOW));
  assert.match(words, /reminder/);
  assert.doesNotMatch(words, /automatic/i);
  assert.equal(reminderOf([{ action: REMINDER_ACTION, at: NOW, actorRole: 'x', detail: { on: 'no' } }], { sites: ['A'] }).on, true, 'a malformed entry is not a switch');
});

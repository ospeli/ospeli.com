// Security read, 7 Dec (h1). The critical care unit is outside every ward: its writes say so
// (wardOf: everyWardOrOutside, only an agent allowed on every ward may propose them, #126), and the
// maternity, community and public health reads added in the same period are gated the same way.
// ospeli_critcare_board and ospeli_critcare_measures have no wardOf and no siteWide flag and do not
// filter by the agent's wards, so an agent given ONE ward, or NO ward at all, is shown every
// critical care bed with its patient code, every referral and every patient waiting to step down
// (with the ward asked for). Synthetic data only (the fictional example hospital).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand } from '../../web/app/core/commands.js';

const END = '2026-11-08T12:00:00.000Z';
const coo = { type: 'human', role: 'coo' };

async function setup(wards) {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  const every = (await core.listEntities('ward')).map((w) => w.id);
  await runCommand(core, 'ospeli_agents_add', { name: 'site-helper', role: 'bed-manager', wards, days: 30 }, coo);
  await runCommand(core, 'ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(every.map((w) => [w, true])) }, coo);
  return { core, bot: { type: 'agent', role: 'bed-manager', agent: 'site-helper' } };
}
const attempt = async (core, name, input, bot) => { try { return { out: await runCommand(core, name, input, bot) }; } catch (err) { return { err }; } };

for (const [label, wards] of [['no ward', []], ['one ward', ['ward-a1']]]) {
  test(`ospeli_critcare_board: an agent given ${label} is not shown the unit's patient codes`, async () => {
    const { core, bot } = await setup(wards);
    // The unit's writes already refuse this agent: the read must not show what the writes guard.
    const w = await attempt(core, 'ospeli_critcare_set_staffed', { bedId: 'ccu-bed-01', staffed: false }, bot);
    assert.ok(['agents-off', 'forbidden'].includes(w.err?.code), 'the write is refused: the unit needs an agent allowed on every ward');
    const { out, err } = await attempt(core, 'ospeli_critcare_board', { limit: 50 }, bot);
    const codes = out ? [...out.beds.map((b) => b.code), ...out.referrals.map((r) => r.code), ...out.ready.map((r) => r.code)].filter(Boolean) : [];
    assert.deepEqual(codes, [], `an agent given ${label} read ${codes.length} critical care patient codes (refused: ${err?.code ?? 'no'}), e.g. ${codes.slice(0, 3).join(', ')}`);
  });
  test(`ospeli_critcare_measures: an agent given ${label} does not read the whole unit's measures`, async () => {
    const { core, bot } = await setup(wards);
    const { out } = await attempt(core, 'ospeli_critcare_measures', { days: 7 }, bot);
    assert.equal(out, undefined, 'the unit\'s measures were given to an agent not allowed on every ward');
  });
}

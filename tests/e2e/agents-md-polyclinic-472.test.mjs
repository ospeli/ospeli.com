// ospeli/ospeli#472 item 5 (Critic re-test 12 Dec, and #117 comment of 12 Dec): agents.md gave
// `ospeli_clinics_day_summary` as the call for Example Polyclinic, but a listed agent for the outpatient
// manager gets `agents-off` on exactly that call (clinic pages sit outside a ward, and the polyclinic has
// no wards). The guide's polyclinic call must run there for a listed agent, and the guide must say
// plainly that clinic reads are not open to agents yet. Synthetic data only.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const md = readFileSync(new URL('../../web/agents.md', import.meta.url), 'utf8');
const block = md.match(/```js\n([\s\S]*?)```/)[1];
const polyCalls = block.split('\n').filter((l) => /Example Polyclinic/.test(l))
  .map((l) => l.match(/window\.ospeli\.run\('([a-z_]+)', (\{[^}]*\}), \{ agent: '([a-z-]+)', role: '([a-z-]+)' \}\)/)).filter(Boolean)
  .map(([, name, input, agent, role]) => ({ name, input: JSON.parse(input.replace(/(\w+):/g, '"$1":').replace(/'/g, '"')), agent, role }));

test('#472 item 5: agents.md says clinic reads are not open to agents yet', () => {
  assert.match(md, /clinic (pages|reads)[^.]*not open to agents yet/i);
});

test('#472 item 5: every agents.md call marked Example Polyclinic runs there for a listed agent (390px)', async () => {
  assert.ok(polyCalls.length >= 1, `a polyclinic call in agents.md: ${block}`);
  const { context, page, errors } = await openPage(env, { width: 390, example: 'polyclinic', department: null, clock: '2026-11-10T10:00:00Z' });
  const out = await page.evaluate(async (calls) => {
    const { runCommand } = await import('./core/commands.js');
    const core = window.ospeli.core;
    const lead = { type: 'human', role: 'ops-manager' };
    await runCommand(core, 'ospeli_agents_set_access', { allowed: true }, lead);
    const res = [];
    for (const c of calls) {
      await runCommand(core, 'ospeli_agents_add', { name: c.agent, role: c.role, wards: [], days: 30 }, lead).catch(() => {});
      res.push(await window.ospeli.run(c.name, c.input, { agent: c.agent, role: c.role }).then(() => 'ok', (e) => `${e.code}: ${e.message}`));
    }
    // What the guide now says is closed is closed: the clinic day summary for the same agent.
    const c0 = calls[0];
    res.push(await window.ospeli.run('ospeli_clinics_day_summary', { format: 'short' }, { agent: c0.agent, role: c0.role }).then(() => 'ok', (e) => e.code));
    return res;
  }, polyCalls);
  assert.deepEqual(out.slice(0, -1), polyCalls.map(() => 'ok'), JSON.stringify(out));
  assert.equal(out.at(-1), 'agents-off', 'clinic reads are not open to agents yet, as the guide says');
  assert.deepEqual(errors, []);
  await context.close();
});

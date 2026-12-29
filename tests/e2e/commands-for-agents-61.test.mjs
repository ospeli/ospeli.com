// #61 point 5: an agent can list only the commands it may call. commands({ forAgents: true }) leaves
// out the people-only ones (agentsMayCall: false); commands() with no argument lists every command,
// as before; an option the page does not know is refused in plain words, never dropped.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

test('#61 point 5: commands({ forAgents: true }) lists only what an agent may call; anything else unknown is refused', async () => {
  const { context, page, errors } = await openPage(env, { width: 390, height: 844, path: '#/beds', testHook: false, clock: '2026-11-10T10:00:00Z' });
  await page.waitForSelector('html[data-ready="true"][data-commands="all"]', { timeout: 20000 });
  const out = await page.evaluate(() => {
    const o = window.ospeli;
    const names = (list) => list.map((c) => c.name);
    const refused = (arg) => { try { o.commands(arg); return 'listed'; } catch (e) { return { code: e.code, message: e.message }; } };
    const all = o.commands();
    return {
      all: names(all),
      peopleOnly: names(all.filter((c) => c.agentsMayCall === false)),
      forAgents: names(o.commands({ forAgents: true })),
      forAgentsAll: o.commands({ forAgents: true }).every((c) => c.agentsMayCall === true),
      undefinedArg: names(o.commands(undefined)),
      empty: names(o.commands({})),
      notForAgents: names(o.commands({ forAgents: false })),
      misspelt: refused({ forAgent: true }),
      notBoolean: refused({ forAgents: 'yes' }),
      notObject: refused('agents'),
      nullArg: refused(null),
    };
  });
  assert.ok(out.peopleOnly.length > 0, 'some commands are people only');
  assert.ok(out.peopleOnly.includes('ospeli_agents_set_access'));
  // Only the people-only commands are left out, in the same order.
  assert.deepEqual(out.forAgents, out.all.filter((n) => !out.peopleOnly.includes(n)));
  assert.equal(out.forAgentsAll, true);
  // No argument, an empty object or forAgents: false: every command, as before.
  assert.deepEqual(out.undefinedArg, out.all);
  assert.deepEqual(out.empty, out.all);
  assert.deepEqual(out.notForAgents, out.all);
  // A misspelt option is refused, never dropped: listing every command would hand an agent the people-only ones.
  assert.equal(out.misspelt.code, 'invalid-input');
  assert.match(out.misspelt.message, /^Unknown option: forAgent\. The only option is forAgents, for example \{ forAgents: true \}\.$/);
  assert.equal(out.notBoolean.code, 'invalid-input');
  assert.match(out.notBoolean.message, /forAgents must be true or false/);
  for (const r of [out.notObject, out.nullArg]) {
    assert.equal(r.code, 'invalid-input');
    assert.match(r.message, /must be an object/);
  }
  assert.deepEqual(errors, []);
  await context.close();
});

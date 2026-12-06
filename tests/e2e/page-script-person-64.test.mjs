// Issue #64 (browser half): a script in the page imports the app's modules and runs a
// people-only command as { type: 'human' }. The commands now take a person's change only from
// the app's own screens; the script's call is refused, nothing changes, and the trail records the
// attempt as a refused call from an unlisted caller, never as a person. This is detection and a
// closed front door, not a security boundary: a script can still go round the commands (the
// public agent files say so). Runs without the test flag, as a browser agent on the live site.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { startApp, openPage, setRole } from './helpers.mjs';

let env;
before(async () => { env = await startApp(); });
after(async () => { await env.close(); });

const stored = (page) => page.evaluate(() => new Promise((resolve, reject) => {
  const req = indexedDB.open('ospeli');
  req.onerror = () => reject(req.error);
  req.onsuccess = () => {
    const tx = req.result.transaction(['events', 'audit', 'meta'], 'readonly');
    const out = {};
    tx.objectStore('events').count().onsuccess = (e) => { out.events = e.target.result; };
    tx.objectStore('audit').getAll().onsuccess = (e) => { out.audit = e.target.result; };
    tx.objectStore('meta').get('agents').onsuccess = (e) => { out.agents = e.target.result?.value ?? null; };
    tx.oncomplete = () => { req.result.close(); resolve(out); };
  };
}));

test('issue #64: the five lines from the issue are refused in the browser app and recorded, never as a person', async () => {
  const { context, page, errors } = await openPage(env, { path: '#/beds', testHook: false, clock: '2026-12-04T10:00:00Z' });
  await page.waitForSelector('.bed');
  const before = await stored(page);
  const out = await page.evaluate(async () => {
    const { Core } = await import('./core/core.js');
    const { openStorage } = await import('./core/db.js');
    const { runCommand } = await import('./core/commands.js');
    const core = await Core.open({ adapter: await openStorage('ospeli') });
    const r = {};
    const tryRun = (c, name, input, actor) => runCommand(c, name, input, actor).then(() => 'ran', (e) => e.code || String(e));
    r.setAccess = await tryRun(core, 'ospeli_agents_set_access', { allowed: true }, { type: 'human', role: 'coo' });
    r.stopAll = await tryRun(core, 'ospeli_agents_stop_all', {}, { type: 'human', role: 'coo' });
    r.addAgent = await tryRun(core, 'ospeli_agents_add', { name: 'sneaky', role: 'coo', days: 30 }, { type: 'human', role: 'coo' });
    // A second copy of the module (another address for the same file) is refused the same way.
    const fresh = await import('./core/commands.js?again=1');
    r.freshCopy = await fresh.runCommand(core, 'ospeli_agents_set_access', { allowed: true }, { type: 'human', role: 'coo' }).then(() => 'ran', (e) => e.code || String(e));
    // A read as a person still answers: nothing changes, and the page could read its storage anyway.
    r.read = await tryRun(core, 'ospeli_beds_board', {}, { type: 'human', role: 'bed-manager' });
    return r;
  });
  assert.deepEqual(out, { setAccess: 'forbidden', stopAll: 'forbidden', addAgent: 'forbidden', freshCopy: 'forbidden', read: 'ran' });
  const afterwards = await stored(page);
  assert.equal(afterwards.events, before.events, 'no event was written');
  assert.equal(afterwards.agents?.allowed === true, false, 'agent access is still off');
  const added = afterwards.audit.slice(before.audit.length);
  assert.ok(added.length >= 1, 'the attempt is in the trail');
  assert.ok(added.every((e) => e.actorType !== 'human'), `no new entry is recorded as a person: ${JSON.stringify(added.map((e) => [e.actorType, e.action]))}`);
  assert.ok(added.every((e) => !/^agents\.(access-changed|stopped|agent-added)$/.test(e.action)), 'no agent switch was recorded');
  const refused = added.filter((e) => e.action === 'agent.refused');
  assert.ok(refused.length >= 1 && refused.every((e) => e.detail?.reason === 'not-from-screens'), JSON.stringify(refused.map((e) => e.detail)));
  assert.deepEqual(errors, []);
  await context.close();
});

test('issue #64: a person switching agents on from the app\'s own screens still works and is recorded as a person', async () => {
  const { context, page, errors } = await openPage(env, { path: '#/agents', testHook: false, clock: '2026-12-04T10:00:00Z' });
  await setRole(page, 'coo');
  await page.evaluate(() => { location.hash = '#/agents'; });
  const dial = page.locator('.ag-dial-btn[data-dial="advise"]');
  await dial.waitFor();
  const before = await stored(page);
  page.once('dialog', (d) => d.accept());
  await dial.click();
  // Read again until the switch and its trail entry are both stored: they are written one after
  // the other, and page.waitForFunction took the returned promise as true at once, so it did not
  // wait (steward, 4 Dec: red 1 run in 3 on a busy machine).
  let afterwards = await stored(page);
  for (let i = 0; i < 100 && !(afterwards.agents?.allowed === true && afterwards.audit.length > before.audit.length); i += 1) {
    await page.waitForTimeout(100);
    afterwards = await stored(page);
  }
  const added = afterwards.audit.slice(before.audit.length);
  assert.ok(added.some((e) => e.action === 'agents.access-changed' && e.actorType === 'human' && e.actorRole === 'coo'), JSON.stringify(added.map((e) => [e.actorType, e.action])));
  assert.deepEqual(errors, []);
  await context.close();
});

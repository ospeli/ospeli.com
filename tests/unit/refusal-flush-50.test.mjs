// ospeli/ospeli#50 item 2 and #79 "needs a decision" 2 (settled: flush; panel night list 2, item 9).
// The same refusal again within a minute is counted in a device setting, not written; the count went
// onto the next row for the same agent, command and reason. With no next row it never reached the
// hash-chained trail: it was pruned after 7 days, or sat there. Now the count is written to the trail
// as one agent.refused row of repeats before the prune, and at the next start. Synthetic data only.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadHospital } from './hospital-clock.mjs';
import { runCommand, flushRefusals, CommandError } from '../../web/app/core/commands.js';

const END = '2026-11-08T12:00:00.000Z';
const human = (role) => ({ type: 'human', role });
const agent = (role, name) => ({ type: 'agent', role, agent: name });
const off = (err) => err instanceof CommandError && err.code === 'agents-off';
async function setup() {
  let t = Date.parse(END);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t += 1000) });
  await loadHospital(core, { end: END });
  return { core, skip: (ms) => { t += ms; } };
}
const refusals = async (core) => (await core.auditLog()).filter((e) => e.action === 'agent.refused');
const seen = async (core) => (await runCommand(core, 'ospeli_agents_list', {}, human('coo'))).recent.find((r) => r.agent === 'unlisted')?.refused ?? 0;
const board = (core) => assert.rejects(runCommand(core, 'ospeli_beds_board', {}, agent('bed-manager', 'looper')), off);

test('#50 item 2: at the next start, counted repeats are written as one repeats row, once', async () => {
  const { core } = await setup();
  for (let i = 0; i < 3; i++) await board(core);
  assert.equal((await refusals(core)).length, 1, 'one row, two counted');
  assert.equal(await seen(core), 3);
  const wrote = await flushRefusals(core);
  assert.equal(wrote, 1);
  const rows = await refusals(core);
  assert.equal(rows.length, 2);
  const row = rows.at(-1);
  assert.equal(row.actorType, 'agent'); assert.equal(row.agent, 'unlisted'); assert.equal(row.actorRole, 'bed-manager');
  assert.equal(row.detail.command, 'ospeli_beds_board');
  assert.equal(row.detail.reason, 'dial-off');
  assert.equal(row.detail.why, rows[0].detail.why);
  assert.equal(row.detail.flushed, 'start');
  assert.equal(row.detail.repeats.count, 2);
  assert.ok(row.detail.repeats.first <= row.detail.repeats.last);
  assert.deepEqual(row.detail.fields, []);
  // Counted once: the Agents screen still says 3, not 4 or 5.
  assert.equal(await seen(core), 3);
  // Nothing left to write: a second start writes nothing.
  assert.equal(await flushRefusals(core), 0);
  assert.equal((await refusals(core)).length, 2);
  assert.deepEqual(await core.verifyAudit(), { ok: true });
});

test('#50 item 2: the minute still holds after a start; the next row carries only what came after', async () => {
  const { core, skip } = await setup();
  for (let i = 0; i < 4; i++) await board(core);
  await flushRefusals(core);
  await board(core); // within the minute: counted, not written
  assert.equal((await refusals(core)).length, 2);
  skip(61_000);
  await board(core);
  const rows = await refusals(core);
  assert.equal(rows.length, 3);
  assert.equal(rows.at(-1).detail.repeats.count, 1);
  assert.equal(rows.at(-1).detail.flushed, undefined, 'a refusal of its own');
  assert.equal(await seen(core), 6);
});

test('#50 item 2: before the 7-day prune, the counted repeats are written, ahead of the row that prunes them', async () => {
  const { core, skip } = await setup();
  for (let i = 0; i < 5; i++) await board(core);
  skip(8 * 864e5);
  // Any later refusal prunes the setting; the old count is written first.
  await assert.rejects(runCommand(core, 'ospeli_beds_get', { bedId: 'ward-a1-bed-01' }, agent('bed-manager', 'looper')), off);
  const rows = await refusals(core);
  assert.equal(rows.length, 3);
  assert.equal(rows[1].detail.flushed, 'prune');
  assert.equal(rows[1].detail.command, 'ospeli_beds_board');
  assert.equal(rows[1].detail.repeats.count, 4);
  assert.equal(rows[2].detail.command, 'ospeli_beds_get');
  const kept = await core.getMeta('agent-refusals', {});
  assert.equal(Object.keys(kept).some((k) => k.includes('ospeli_beds_board')), false, 'the old count is gone from the setting');
  // The four were more than 7 days ago: the screen's "last 7 days" leaves them out, as before.
  assert.equal(await seen(core), 1);
  assert.deepEqual(await core.verifyAudit(), { ok: true });
});

test('#50 item 2: a count kept by a version before this one (no stored detail) is written too', async () => {
  const { core } = await setup();
  await core.setMeta('agent-refusals', { 'looper|ospeli_beds_board|agents-off|dial-off': { agent: 'looper', rowAt: '2026-11-08T11:59:00.000Z', suppressed: 3, first: '2026-11-08T11:59:10.000Z', last: '2026-11-08T11:59:40.000Z' } });
  assert.equal(await flushRefusals(core), 1);
  const row = (await refusals(core)).at(-1);
  assert.deepEqual({ command: row.detail.command, code: row.detail.code, reason: row.detail.reason, count: row.detail.repeats.count }, { command: 'ospeli_beds_board', code: 'agents-off', reason: 'dial-off', count: 3 });
  assert.equal(row.detail.why, 'Agent access is off for this site.');
  assert.equal(row.actorRole, 'system');
});

// The site server writes them when it starts, so a count left when it stopped is not lost.
const dir = mkdtempSync(join(tmpdir(), 'ospeli-flush-50-'));
after(() => rmSync(dir, { recursive: true, force: true }));
test('#50 item 2: the site server writes counted repeats when it starts again', async () => {
  const emit = process.emitWarning;
  process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
  const { startServer } = await import('../../tools/ospeli-server/site-server.mjs');
  const file = join(dir, 'site.db');
  const t = { now: Date.parse(END) };
  const clock = () => new Date(t.now += 1000);
  let site = await startServer({ file, port: 0, end: END, clock });
  for (let i = 0; i < 3; i++) await board(site.core);
  assert.equal((await refusals(site.core)).length, 1);
  await site.close();
  site = await startServer({ file, port: 0, end: END, clock });
  try {
    const rows = await refusals(site.core);
    assert.equal(rows.length, 2);
    assert.equal(rows.at(-1).detail.flushed, 'start');
    assert.equal(rows.at(-1).detail.repeats.count, 2);
  } finally { await site.close(); }
});

// The Data page's audit table says a row of counted repeats in words, and never as one more refusal.
test('#50 item 2: the audit table says a row of counted repeats as repeats, not as one more refusal', async () => {
  const { actionLabel } = await import('../../web/app/modules/data.js');
  const e = (detail) => ({ action: 'agent.refused', actorType: 'agent', agent: 'looper', detail });
  const why = 'Agent access is off for this site.';
  assert.equal(actionLabel(e({ command: 'ospeli_beds_board', code: 'agents-off', why, repeats: { count: 2 }, flushed: 'start' })),
    'Refused 2 more times since the row before: the bed board. Agent access is off for this site.');
  assert.equal(actionLabel(e({ command: 'ospeli_beds_board', code: 'agents-off', why, repeats: { count: 1 }, flushed: 'prune' })),
    'Refused 1 more time since the row before: the bed board. Agent access is off for this site.');
  // A refusal of its own reads as before.
  assert.equal(actionLabel(e({ command: 'ospeli_beds_board', code: 'agents-off', why, repeats: { count: 2 } })),
    'Refused: the bed board. Agent access is off for this site. (and 2 more like it just before)');
});

// The words that say how repeats are counted now say where a count with no next row goes.
test('#50 item 2: the Agents page and agents.md say a count with no next row is written at the next start', async () => {
  const { readFileSync } = await import('node:fs');
  const page = readFileSync(new URL('../../web/app/modules/agents.js', import.meta.url), 'utf8');
  const md = readFileSync(new URL('../../web/agents.md', import.meta.url), 'utf8');
  const said = /A count with no next row is written on a row of its own when the app next starts\./;
  assert.equal((page.match(new RegExp(said.source, 'g')) || []).length, 2, 'both places on the Agents page');
  assert.match(md, said);
});

// A start with nothing waiting writes nothing (no setting stored, no other tab told); and the setting's
// read-modify-write may run its step again on what another tab wrote (#158): nothing is written twice.
test('#50 item 2: a start with nothing waiting writes nothing; a step run twice writes each count once', async () => {
  const { core, skip } = await setup();
  const told = [];
  core.onChange(({ kind, detail }) => { if (kind === 'meta') told.push(detail?.id); });
  assert.equal(await flushRefusals(core), 0);
  assert.deepEqual(told, []);
  const orig = core.swapMeta.bind(core);
  core.swapMeta = (id, fn, fb) => orig(id, async (raw) => { await fn(raw == null ? raw : structuredClone(raw)); return fn(raw); }, fb);
  for (let i = 0; i < 3; i++) await board(core);
  assert.equal(await flushRefusals(core), 1);
  assert.equal((await refusals(core)).filter((e) => e.detail.flushed === 'start').length, 1);
  for (let i = 0; i < 3; i++) await board(core);
  skip(8 * 864e5);
  await assert.rejects(runCommand(core, 'ospeli_beds_get', { bedId: 'ward-a1-bed-01' }, agent('bed-manager', 'looper')), off);
  assert.equal((await refusals(core)).filter((e) => e.detail.flushed === 'prune').length, 1);
  assert.equal(await seen(core), 1);
});

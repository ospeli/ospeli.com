// A linked phone decides read or change before a command's group has come in (pilot-1 cold start:
// module commands come in when first run). A read called by its old dotted name (DEPRECATED_NAMES,
// before 12 Nov 2026) whose group is not in yet was taken for a change: with no connection it went
// into the outbox and the screen was told "Waiting to send", instead of reading the phone's copy;
// online it was POSTed. What is checked, in a fresh process with only the start's commands in:
//   - commandByName knows an old name's kind and roles from the index, the same as its new name;
//   - SiteLink.run reads such a read on the phone's copy offline: no call, nothing kept;
//   - a change by its old name is kept in the outbox as before (one entry, "Waiting to send").
// Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const APP = fileURLToPath(new URL('../../web/app/', import.meta.url));
const fresh = (code) => JSON.parse(execFileSync(process.execPath, ['--input-type=module', '-e', code], { cwd: APP, encoding: 'utf8', maxBuffer: 64 << 20 }));

test('offline, a read by its old name whose group is not in yet reads the phone\'s copy; a change by its old name is still kept', () => {
  const out = fresh(`
    const r = await import('./core/command-registry.js');
    const { MirrorAdapter, SiteLink, QUEUED } = await import('./core/site.js');
    const { MemoryAdapter } = await import('./core/db.js');
    const { Core } = await import('./core/core.js');
    const calls = [];
    const mirror = new MirrorAdapter(new MemoryAdapter());
    const link = new SiteLink({ mirror, fetch: async (u, i) => { calls.push((i && i.method) || 'GET'); throw new TypeError('Failed to fetch'); }, clock: () => new Date('2026-11-11T13:00:00Z') });
    link.core = await Core.open({ adapter: mirror, clock: () => new Date('2026-11-11T13:00:00Z') });
    const kind = (n) => { const c = r.commandByName(n); return c ? [c.name, c.kind, c.roles.length] : null; };
    const before = { old: kind('maps.list'), now: kind('ospeli_maps_list'), oldChange: kind('map.create') };
    const tryRun = async (n, input) => { try { const v = await link.run(n, input, 'ops-manager'); return { ok: true, keys: Object.keys(v || {}).sort() }; } catch (e) { return { ok: false, name: e.constructor.name, message: e.message }; } };
    const read = await tryRun('maps.list', {});
    const readCalls = calls.length;
    const keptAfterRead = (await link.queued()).length;
    const change = await tryRun('map.create', { title: 'Example walk' });
    const kept = await link.queued();
    console.log(JSON.stringify({ before, read, readCalls, keptAfterRead, change, kept: kept.map((k) => k.name), QUEUED }));
  `);
  assert.equal(out.read.ok, true, `the read answers from the phone's copy (got ${JSON.stringify(out.read)})`);
  assert.ok(out.read.keys.includes('maps'), 'with the list of maps');
  assert.equal(out.readCalls, 0, 'no call to the site server for a read');
  assert.equal(out.keptAfterRead, 0, 'a read is never kept in the outbox');
  assert.deepEqual(out.change, { ok: false, name: 'CommandError', message: out.QUEUED }, 'a change offline is kept, as before');
  assert.equal(out.kept.length, 1, 'one change kept');
  assert.ok(out.before.now, 'the new name is known from the index');
  assert.deepEqual(out.before.old, out.before.now, 'the old name is known the same way before its group is in');
  assert.equal(out.before.oldChange?.[1], 'write', 'an old change name is a change');
});

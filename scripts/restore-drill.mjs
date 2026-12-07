#!/usr/bin/env node
// The restore drill, timed (pilot pack P16):  node scripts/restore-drill.mjs
// Backs up the synthetic Example Polyclinic with the site server's own `locked backup` word,
// restores it into an empty folder with tools/ospeli-server/restore.mjs, starts a server on the
// restored data and checks it. Prints each step's seconds and the total; exits 1 if a check fails.
// Everything happens in a new temporary folder that is removed at the end. Made-up data only.
// The passphrase below is for this drill only; it is not a real secret.
import { mkdtempSync, mkdirSync, rmSync, statSync } from 'node:fs';
import { tmpdir, cpus, totalmem, platform, arch } from 'node:os';
import { join } from 'node:path';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer } = await import('../tools/ospeli-server/site-server.mjs');
const { SqliteAdapter } = await import('../tools/ospeli-server/store.mjs');
const { restoreCopy, DATA_NAME } = await import('../tools/ospeli-server/restore.mjs');
const { Core } = await import('../web/app/core/core.js');
const { loadSyntheticHospital } = await import('../web/app/core/generator.js');
const { verifyChain, trailMark } = await import('../web/app/core/audit.js');

const DRILL_PASSPHRASE = 'drill only paper lantern otter gravel'; // test only, not a real secret
const END = '2026-11-08T12:00:00.000Z';
const dir = mkdtempSync(join(tmpdir(), 'ospeli-restore-drill-'));
const steps = [];
const problems = [];
const check = (ok, what) => { if (!ok) problems.push(what); };
async function step(name, fn) {
  const t0 = process.hrtime.bigint();
  const out = await fn();
  steps.push([name, Number(process.hrtime.bigint() - t0) / 1e9]);
  return out;
}
const fresh = (file) => startServer({ file, port: 0, end: END, consoleMode: 'none', clock: (() => { const t = { now: Date.parse(END) + 3600000 }; return () => new Date(t.now += 1000); })() });

let code = 0;
try {
  const source = join(dir, 'site', DATA_NAME);
  const copy = join(dir, 'usb', 'ospeli-copy.locked');
  const target = join(dir, 'restored');
  mkdirSync(join(dir, 'site')); mkdirSync(join(dir, 'usb'));
  // Setting up the made-up site is not part of the restore; it is timed apart and not in the total.
  const t0 = process.hrtime.bigint();
  const a = SqliteAdapter.open(source);
  await loadSyntheticHospital(await Core.open({ adapter: a, clock: () => new Date(END) }), { end: END, example: 'polyclinic' });
  await a.close();
  const setupSeconds = Number(process.hrtime.bigint() - t0) / 1e9;

  const before = await step('1. Make a locked copy (backup)', async () => {
    const site = await fresh(source);
    const events = await site.core.db.getAll('events');
    await site.consoleLine(`locked backup ${copy}`); await site.consoleLine(DRILL_PASSPHRASE);
    const said = await site.consoleLine(DRILL_PASSPHRASE);
    await site.close();
    check(/^Saved a locked copy/.test(said), 'the locked copy was not saved');
    return { events, mark: /Mark for the audit trail in this copy: (\S+ \S+)/.exec(said)?.[1] };
  });
  const out = await step('2. Restore into an empty folder', () => restoreCopy({ from: copy, folder: target, passphrase: DRILL_PASSPHRASE }));
  await step('3. Check the restored data', async () => {
    const r = SqliteAdapter.open(out.file);
    const events = await r.getAll('events'); const audit = await r.getAll('audit');
    await r.close();
    check(events.length === before.events.length, 'event count differs');
    check(JSON.stringify(events.at(-1)) === JSON.stringify(before.events.at(-1)), 'last event differs');
    check((await verifyChain(audit)).ok, 'audit self-check failed');
    check(trailMark(audit) === before.mark, 'trail mark differs from the one printed with the copy');
  });
  await step('4. Start Ospeli on it and check the mark', async () => {
    const site = await fresh(out.file);
    check(/^The same\./.test(await site.consoleLine(`audit check ${before.mark}`)), 'audit check did not say The same');
    check((await site.core.listEntities('asset')).some((x) => x.id === 'asset-ultrasound-1'), 'the example\'s records were not there');
    await site.close();
  });

  const total = steps.reduce((s, [, sec]) => s + sec, 0);
  console.log(`Restore drill, ${new Date().toISOString().slice(0, 16).replace('T', ' ')} UTC`);
  console.log(`Machine: ${platform()} ${arch()}, ${cpus().length} CPUs (${cpus()[0]?.model?.trim() || 'unknown'}), ${Math.round(totalmem() / 1024 ** 3)} GB memory, Node ${process.versions.node}`);
  console.log(`Data: synthetic Example Polyclinic, ${before.events.length} events, ${out.auditEntries} audit entries; data file ${(statSync(source).size / 1024 ** 2).toFixed(2)} MB, locked copy ${(statSync(copy).size / 1024 ** 2).toFixed(2)} MB`);
  console.log(`(Making the made-up site first: ${setupSeconds.toFixed(2)} s, not part of the drill.)`);
  for (const [name, sec] of steps) console.log(`${name.padEnd(42)} ${sec.toFixed(2)} s`);
  console.log(`${'Total'.padEnd(42)} ${total.toFixed(2)} s`);
  if (problems.length) { console.log(`FAILED: ${problems.join('; ')}`); code = 1; } else console.log('All checks passed.');
} catch (err) {
  console.log(`FAILED: ${err.message}`);
  code = 1;
} finally {
  rmSync(dir, { recursive: true, force: true });
}
process.exit(code);

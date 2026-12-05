// Health records (module records, area C5): review blockers 1, 2 and 3 of ospeli/ospeli#313, as
// tests that fail until they are fixed (Swarm lane C run 7, 4 Dec 2026). Pure functions on a
// hand-built event log; no screen. Operations only: where a folder is and requests for it, never
// what is in it. Fictional data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { deriveRecords, countsAt, retrievalTime, ruleLongWait, KPIS, STEPS, LIBRARY } from '../../web/app/modules/records/logic.js';

const T = Date.parse('2026-11-20T18:00:00.000Z');
const MIN = 60e3; const HOUR = 60 * MIN; const DAY = 24 * HOUR;
const iso = (ms) => new Date(ms).toISOString();
const NOW = iso(T);
let seq = 0;
const ev = (type, subject, at, data, actorRole = 'records-clerk') => ({ seq: ++seq, type, subject, actorRole, at: iso(at), recordedAt: iso(at), data });
const reg = (f) => ev('records.folder-registered', f, T - 90 * DAY, { folder: f, home: LIBRARY }, 'records-manager');
const ask = (r, f, to, at, neededBy) => ev('records.request-made', r, at, { request: r, folder: f, to, ...(neededBy ? { neededBy: iso(neededBy) } : {}) }, 'clinic-receptionist');
const sent = (f, to, at) => ev('records.folder-moved', f, at, { folder: f, from: LIBRARY, to, step: 'sent' });

test('#313 blocker 1: a request asked for a day ahead and sent before it was needed shows no long retrieval time', () => {
  seq = 0;
  // Asked 22 h ago for 1 h ago (the day before, for the morning clinic); sent 2 h ago, before it was needed.
  const log = [reg('fo-00001'), ask('rq-00001', 'fo-00001', 'dept-opd', T - 22 * HOUR, T - HOUR), sent('fo-00001', 'dept-opd', T - 2 * HOUR)];
  const k = retrievalTime(log, { since: iso(T - 30 * DAY), until: NOW });
  assert.equal(k.n, 1, 'the request is delivered in the period');
  if (KPIS[0].unit === 'minutes') {
    assert.ok(k.value < 60, `DEFECT (#313 blocker 1): the folder was sent an hour before it was needed, yet Record retrieval time is ${k.value} min (counted from when it was asked, 22 h ahead). Expected under 60 min: the clock should start at the later of "asked" and "needed by" less a lead time, or the tile should become the share sent by the needed-by time.`);
  }
});

test('#313 blocker 1: a request not yet due is not flagged "over 60 min" by the guide', () => {
  seq = 0;
  // Asked 20 h ago for 4 h from now; still on the shelf. Nobody is late yet.
  const log = [reg('fo-00002'), ask('rq-00002', 'fo-00002', 'dept-opd', T - 20 * HOUR, T + 4 * HOUR)];
  const hit = ruleLongWait(deriveRecords(log), NOW);
  const flagged = (hit?.requests || []).map((r) => r.request);
  assert.ok(!flagged.includes('rq-00002'), 'DEFECT (#313 blocker 1): a request needed 4 h from now is flagged as waiting over 60 minutes (its wait counts from when it was asked, 20 h ago).');
});

test('#313 blocker 2: Record retrieval time says it ends at "sent", not received (or a Received step exists)', () => {
  const k = KPIS[0];
  const words = `${k.name} ${k.definition}`;
  const received = Object.keys(STEPS).includes('received');
  assert.ok(received || (/\bsent\b/i.test(words) && /not received/i.test(words)),
    `DEFECT (#313 blocker 2): the measure stops when the folder is sent, but its name and definition do not say "sent, not received", and there is no Received step. Now: "${k.name}": ${k.definition}`);
});

test('#313 blocker 3: "Folders out longest" counts folders out past a return-by period, not every folder out', () => {
  seq = 0;
  // F10 went to a clinic 10 minutes ago (rightly there); F11 went 60 days ago (surely past any return-by period).
  const log = [reg('fo-00010'), reg('fo-00011'), sent('fo-00010', 'dept-opd', T - 10 * MIN), sent('fo-00011', 'dept-opd', T - 60 * DAY)];
  const c = countsAt(deriveRecords(log), NOW);
  assert.equal(c.out.count, 1, `DEFECT (#313 blocker 3): the count is of every folder out (${c.out.count}), so a folder sent 10 minutes ago counts as "out longest". Expected 1: only folders out past a return-by period per place (an example setting), with all folders out on a second line.`);
});

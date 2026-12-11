// ospeli/ospeli#411, lane B manager re-review r8/r9 (10 Dec): on a phone whose first clinic is
// Mon 4 Jan, read on Fri 8 Jan 16:30, "Clinic measures, last 4 weeks" and the month CSV's
// "Clinic measures by week" started with 3 empty December weeks (9 empty CSV rows) before the
// pilot's week 1. done_when: no week row starts more than 7 days before that first clinic tap.
// Synthetic data only: the Example Polyclinic seed, with every clinic before Mon 4 Jan taken out,
// so this device's first clinic is Mon 4 Jan. Fictional sites, patient codes only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateHospital } from '../../web/app/core/generator.js';
import { clinicWeeks } from '../../web/app/core/clinic-measures.js';
import { ownerExport } from '../../web/app/core/owner-export.js';
import { slotCatalogue } from '../../web/app/core/slots.js';
import { MODULE_PACKS } from '../../web/app/core/modules.js';

const END = '2027-01-08T20:30:00.000Z'; // Fri 8 Jan 16:30 at the example site (UTC-4, as the seed sets it)
const FIRST_DAY = '2027-01-04'; // Mon 4 Jan
const WEEK = 7 * 864e5;
const FIRST_MS = Date.parse('2027-01-04T04:00:00.000Z'); // Mon 4 Jan 00:00 at the site: the first clinic is later that day
const catalogue = slotCatalogue(MODULE_PACKS, null);

// The seed with every clinic dated before Mon 4 Jan removed (its session and appointment events).
function fromMonday() {
  const { events, entities } = generateHospital({ end: END, example: 'polyclinic' });
  const early = new Set(events.filter((e) => e.type === 'session.planned' && e.data?.date < FIRST_DAY).map((e) => e.subject));
  const earlyApts = new Set(events.filter((e) => e.type === 'appointment.booked' && early.has(e.data?.sessionId)).map((e) => e.subject));
  const kept = events.filter((e) => !(early.has(e.subject) || earlyApts.has(e.subject) || early.has(e.data?.sessionId)));
  return { events: kept, entities, removed: events.length - kept.length };
}

function sections(text) {
  const rows = text.replace(/^﻿/, '').split('\r\n').map((l) => (l === '' ? [''] : l.split(',')));
  const out = {}; let cur = null;
  for (const r of rows) {
    if (r.length === 1 && r[0] === '') { cur = null; continue; }
    if (!cur) { cur = { header: null, rows: [] }; out[r[0]] = cur; continue; }
    if (!cur.header) cur.header = r; else cur.rows.push(Object.fromEntries(cur.header.map((k, i) => [k, r[i]])));
  }
  return out;
}

test('set-up: the trimmed seed\'s first clinic is Mon 4 Jan and it still has clinics that week', () => {
  const { events, entities, removed } = fromMonday();
  assert.ok(removed > 0, 'December clinics were in the seed and were taken out');
  const booked = new Set(events.filter((e) => e.type === 'appointment.booked').map((e) => e.data?.sessionId));
  const days = events.filter((e) => e.type === 'session.planned' && booked.has(e.subject)).map((e) => e.data.date).sort();
  assert.equal(days[0], FIRST_DAY, 'the first clinic with a patient is Mon 4 Jan');
});

test('done_when (#411 r8/r9): no week starts more than 7 days before the first clinic; weeks numbered from it', () => {
  const { events, entities } = fromMonday();
  const first = FIRST_MS;
  const weeks = clinicWeeks(events, { end: END, entities, catalogue });
  assert.ok(weeks.length >= 1 && weeks.length < 4, `weeks: ${weeks.length}`);
  for (const w of weeks) assert.ok(w.from > first - WEEK, `week ${w.n} starts ${new Date(w.from).toISOString()}, more than 7 days before the first clinic`);
  assert.deepEqual(weeks.map((w) => w.n), weeks.map((_, i) => i + 1));
  assert.equal(weeks.at(-1).to, Date.parse(END), 'the last week still ends now');
  assert.ok(weeks[0].both.seen > 0, 'week 1 holds the first clinic\'s patients');
});

test('done_when (#411 r8/r9): the month CSV has no week rows before the first clinic', () => {
  const { events, entities } = fromMonday();
  const first = FIRST_MS;
  const res = ownerExport({ events, maps: [], entities, now: END });
  const wk = sections(res.text)['Clinic measures by week'];
  assert.ok(wk, 'the weekly section is there');
  assert.ok(wk.rows.length > 0);
  for (const r of wk.rows) assert.ok(Date.parse(r.From) > first - WEEK - 864e5, `row from ${r.From} starts more than 7 days before ${FIRST_DAY}`);
  assert.ok(wk.rows.every((r) => r.From >= '2026-12-28'), wk.rows.map((r) => r.From).join(' '));
});

test('no clinic yet: the 4 weeks are kept (nothing to count from)', () => {
  const weeks = clinicWeeks([], { end: END });
  assert.equal(weeks.length, 4);
  assert.deepEqual(weeks.map((w) => w.n), [1, 2, 3, 4]);
});

// #501 item 3: the Monthly report counts the month's steps undone as marked by mistake, per site and for
// all, the same rule as Clinic day's "N steps undone as marked by mistake." (which reaches only Yesterday
// to Tomorrow, so a Friday read cannot reach Monday to Wednesday). Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { clinicMeasures } from '../../web/app/core/clinic-measures.js';
import { monthReportData, monthBounds, MISTAKES } from '../../web/app/modules/monthly-report.js';
import { deriveSlots } from '../../web/app/core/slots.js';
import { runCommand } from '../../web/app/core/commands.js';

const END = '2026-12-08T14:20:00Z';

test('the month\'s undone steps: per site and for all, the sum of each clinic appointment\'s corrections', async () => {
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(END) });
  await loadSyntheticHospital(core, { end: END, example: 'polyclinic' });
  // Undo Arrived on two of today's booked patients still waiting, one at each site where it can.
  const d0 = deriveSlots(await core.events(), { offsetMinutes: -240 });
  const today = [...d0.sessions.values()].filter((s) => s.sessionType === 'clinic' && s.startMs <= Date.parse(END) && Date.parse(END) < s.endMs);
  let undone = 0;
  for (const s of today) {
    const a = s.appointments.map((id) => d0.appointments.get(id)).find((x) => x && x.state === 'arrived' && x.slotTime);
    if (!a || undone >= 2) continue;
    await runCommand(core, 'ospeli_slots_step_correct', { appointmentId: a.id, undo: 'arrived', reason: 'Marked by mistake' }, { type: 'human', role: 'clinic-receptionist' });
    undone += 1;
  }
  assert.ok(undone > 0, 'a booked patient waiting today to undo');
  const [events, entities, maps] = await Promise.all([core.events(), core.listEntities(), core.getMeta('process-maps')]);
  let seenAny = false;
  for (const m of ['2026-11', '2026-12']) {
    const r = monthReportData(events, { month: m, entities, maps: maps.maps, now: END });
    const b = monthBounds(m, -240);
    const want = clinicMeasures(events, { from: b.from, to: b.to, entities });
    assert.equal(r.both.corrections, want.both.corrections);
    for (const s of r.sites) assert.equal(s.corrections, want.bySite[s.id]?.corrections ?? 0, s.id);
    assert.equal(r.sites.reduce((n, s) => n + s.corrections, 0), r.both.corrections, 'the sites add up to all');
    // Independently: every correction kept on an appointment of a clinic that starts in the month.
    const d = deriveSlots(events, { offsetMinutes: -240 });
    let n = 0;
    for (const s of d.sessions.values()) {
      if (s.sessionType !== 'clinic' || s.state === 'cancelled' || !(s.startMs >= Date.parse(b.from) && s.startMs < Date.parse(b.to))) continue;
      for (const id of s.appointments) n += d.appointments.get(id)?.corrections?.length || 0;
    }
    assert.equal(r.both.corrections, n, m);
    if (n > 0) seenAny = true;
  }
  assert.ok(seenAny, 'the synthetic polyclinic has at least one undone step');
  assert.match(MISTAKES, /^Steps undone as marked by mistake/);
});

// #144: the count also takes each undone close ("Left before being seen", "Seen, no times") and each
// undone missed appointment, so the brackets name them too, in the clinic's own words.
test('the month\'s undone-steps label names every kind it counts, undone closes included', () => {
  for (const kind of ['walk-ins added by mistake', 'Undo Arrived', 'Undo Call in', 'Undo missed appointment', 'Undo "Left before being seen"', 'Undo "Seen, no times"']) {
    assert.ok(MISTAKES.includes(kind), kind);
  }
});

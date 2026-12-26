// Pilot pack P21 (ospeli/ospeli#358): a month of Example Polyclinic example data. For end times on
// each day of a week (the data is dated back from today, so every weekday must work): both sites
// have arrivals, patients seen, left before being seen, missed appointments and a late clinic start
// in every one of the four weeks; arrivals are not all early (#378); actions and complaints exist;
// and the walks read a signal after the mark in week 3 at both sites (#446; Riverside since 26 Dec 2026).
// The same seed and end time give the same data. Example General Hospital is not changed. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { generateHospital, loadSyntheticHospital, UTC_OFFSET_MINUTES } from '../../web/app/core/generator.js';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { walkPlans } from '../../web/app/core/example-month.js';
import { PREMADE_REF } from '../../web/app/core/example-premade.js';
import { DEFAULT_SEED } from '../../web/app/core/example-site.js';
import { rng, hashOf } from '../../web/app/core/rng.js';
import { runChart } from '../../web/app/modules/result-run.js';
import { monthFacts } from '../polyclinic-month-facts.mjs';

const ENDS = [0, 1, 2, 3, 4, 5, 6].map((d) => new Date(Date.parse('2026-12-07T15:00:00Z') + d * 864e5).toISOString());

for (const end of ENDS) {
  test(`end ${end}: both sites, every week: arrived, seen, left before seen, missed, a late start; not all early`, () => {
    const { events } = generateHospital({ end, example: 'polyclinic' });
    const f = monthFacts(events, end, UTC_OFFSET_MINUTES);
    for (const [site, weeks] of Object.entries(f.weeks)) {
      weeks.forEach((w, i) => {
        for (const k of ['arrived', 'seen', 'left', 'missed', 'lateStarts']) assert.ok(w[k] >= 1, `${site} week ${i + 1}: ${k} ${JSON.stringify(w)}`);
      });
    }
    // #378: after the change, at most 1 in 5 arrive more than 30 minutes before their booked time.
    assert.ok(f.early.after <= 0.2, `after the change: ${Math.round(f.early.after * 100)}% arrived over 30 min early`);
    assert.ok(f.early.before > f.early.after, 'before the change more came early (told to come at the start)');
    assert.ok(f.actions >= 2, `actions: ${f.actions}`);
    assert.ok(f.complaints >= 4, `complaints: ${f.complaints}`);
  });
}

test('the walks: both sites read a signal after the week-3 mark (#446 end count, 5 or more walks a side)', async () => {
  for (const end of ENDS.slice(0, 3)) {
    const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(end) });
    await loadSyntheticHospital(core, { end, example: 'polyclinic' });
    const maps = (await core.getMeta('process-maps')).maps;
    assert.deepEqual(maps.map((m) => m.title), ['Clinic visit (Central)', 'Clinic visit (Riverside)']);
    const [central, riverside] = maps;
    const pts = (m) => m.walks.map((w) => ({ at: w.startedAt, sec: (Date.parse(w.finishedAt) - Date.parse(w.startedAt)) / 1000 }));
    assert.ok(central.walks.length >= 12 && riverside.walks.length >= 10, `${central.walks.length} and ${riverside.walks.length} walks`);
    const span = Date.parse(central.walks.at(-1).startedAt) - Date.parse(central.walks[0].startedAt);
    assert.ok(span > 20 * 864e5, 'the walks span the four weeks');
    const after = central.walks[central.changeAfterWalk].startedAt;
    const c = runChart(pts(central), after);
    assert.equal(c.verdict, 'signal', JSON.stringify(c.points.map((p) => p.sec)));
    assert.ok(c.before >= 5 && c.after >= 5 && c.count >= 7, `${c.before} before, ${c.after} after, ${c.count} outside`);
    assert.equal(c.dir, 'down');
    assert.ok(Date.parse(after) >= Date.parse(end) - 14 * 864e5 && Date.parse(after) < Date.parse(end) - 7 * 864e5, 'the first walk after the change is in week 3');
    // Riverside too: the example the public site opens ends in a finished comparison (26 Dec 2026).
    const rv = runChart(pts(riverside), riverside.walks[riverside.changeAfterWalk].startedAt);
    assert.equal(rv.verdict, 'signal', JSON.stringify(rv.points.map((p) => p.sec)));
    assert.ok(rv.before === 5 && rv.after >= 5 && rv.dir === 'down', `${rv.before} before, ${rv.after} after, ${rv.dir}`);
    // The walk store goes with the maps, so a person's next walk gets a new id.
    const store = await core.getMeta('process-walks');
    assert.equal(store.walks.length, central.walks.length + riverside.walks.length);
    // An action raised from Central's walk names its step.
    const acts = (await core.events({ type: 'action.created' })).filter((e) => e.data.sourceKind === 'walk');
    assert.ok(acts.some((e) => e.data.sourceId.startsWith('map001-')), JSON.stringify(acts.map((e) => e.data)));
  }
});

// The page "See an example" opens (map-002) must never stop at "Too few walks to compare yet": a new phone
// can open at any hour, from the pre-made story (which ends on a Monday at midnight at the site and is
// cut at now) or from one made to end at now.
test('Riverside has 5 walks before the change and 5 or 6 after it at every hour of the week, one after the other', () => {
  const HOUR = 3600e3; const ref = Date.parse(PREMADE_REF);
  const plans = (endMs, cutMs) => walkPlans({ r: rng((DEFAULT_SEED ^ hashOf('example-walks')) >>> 0), endMs, offsetMinutes: UTC_OFFSET_MINUTES, cutMs });
  for (let h = 0; h < 7 * 24; h += 1) {
    const now = ref - h * HOUR;
    for (const [how, sites] of [['cut at now', plans(ref, now)], ['made to end at now', plans(now, now)]]) {
      const { title, walks } = sites[1];
      assert.equal(title, 'Clinic visit (Riverside)');
      const before = walks.filter((w) => !w.after).length; const after = walks.length - before;
      assert.ok(before === 5 && (after === 5 || after === 6), `${h} hours before the end, ${how}: ${before} before, ${after} after`);
      for (const site of sites) site.walks.forEach((w, i) => assert.ok(!i || w.at - site.walks[i - 1].at >= 4 * HOUR, `${site.title}, ${h} hours before the end, ${how}: walk ${i + 1} is well after walk ${i}`));
    }
  }
});

test('the same seed and end time give the same month; Example General Hospital is unchanged', () => {
  const end = ENDS[0];
  const a = generateHospital({ end, example: 'polyclinic' }); const b = generateHospital({ end, example: 'polyclinic' });
  assert.deepEqual(a, b);
  // The hospital's history before P21 (seed 20261106, end 2026-12-06T15:00:00Z).
  const h = generateHospital({ end: '2026-12-06T15:00:00Z' });
  // +2 since #350 (ospeli/ospeli#350, intended): two complaint follow-ups recorded as done in the
  // example data (feedback.followed-up); nothing else moves (41855 and 50a874d8... before it).
  assert.equal(h.events.length, 41857);
  assert.equal(h.events.filter((e) => e.type === 'feedback.followed-up').length, 2);
  // 26 Dec 2026 (intended): two bed elevator faults read "high", not "routine"; nothing else moves (24ece3dd... before it).
  assert.equal(createHash('sha1').update(JSON.stringify(h)).digest('hex'), 'f23ead47a9d4ecf461ba522932d01b1048ddab33');
});

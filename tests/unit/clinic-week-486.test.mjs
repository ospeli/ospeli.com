// ospeli/ospeli#486 (SIM-1 layer 2 week 2): "Clinic measures, this week" was 7 days back to now, so on
// Fri 15 Jan it ran from Fri 8 Jan and took in the previous Friday. The pilot's weeks are clinic weeks:
// each week starts Monday 00:00 on the site's calendar; the latest still ends now. Synthetic data only:
// the Example Polyclinic seed (UTC-4), fictional sites, patient codes only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { generateHospital } from '../../web/app/core/generator.js';
import { clinicWeeks, clinicMeasures } from '../../web/app/core/clinic-measures.js';
import { slotCatalogue } from '../../web/app/core/slots.js';
import { MODULE_PACKS } from '../../web/app/core/modules.js';

const END = '2027-01-15T20:30:00.000Z'; // Fri 15 Jan 16:30 at the site
const MON_11 = Date.parse('2027-01-11T04:00:00.000Z'); // Mon 11 Jan 00:00 at the site
const FRI_8 = { from: Date.parse('2027-01-08T04:00:00.000Z'), to: Date.parse('2027-01-09T04:00:00.000Z') };
const WEEK = 7 * 864e5;
const catalogue = slotCatalogue(MODULE_PACKS, null);

test('#486: on Fri 15 Jan the latest week is Mon 11 to now, and its counts leave out Fri 8', () => {
  const { events, entities } = generateHospital({ end: END, example: 'polyclinic' });
  const fri8 = clinicMeasures(events, { from: FRI_8.from, to: FRI_8.to, entities, catalogue }).both.seen;
  assert.ok(fri8 > 0, 'the seed has patients seen on Fri 8 Jan');
  const weeks = clinicWeeks(events, { end: END, entities, catalogue });
  const last = weeks.at(-1);
  assert.equal(new Date(last.from).toISOString(), new Date(MON_11).toISOString(), 'the latest week starts Mon 11 Jan 00:00 at the site');
  assert.equal(last.to, Date.parse(END), 'and still ends now');
  assert.equal(last.both.seen, clinicMeasures(events, { from: MON_11, to: Date.parse(END), entities, catalogue }).both.seen, 'Mon 11 to now, nothing from Fri 8');
  for (let i = 1; i < weeks.length; i += 1) assert.equal(weeks[i].from - weeks[i - 1].from, WEEK, 'each earlier week is a whole Monday-to-Monday week');
  assert.equal(weeks.at(-2).to, MON_11, 'the week before ends where this one starts');
});

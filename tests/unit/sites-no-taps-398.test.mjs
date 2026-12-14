// ospeli/ospeli#398 (r5): on a phone on its own, "Both sites now" said "No one waiting to be seen" and
// raised the coral Quiet flag for a site the phone holds no taps from, while that site's own desk phone
// had patients waiting. done_when: on a phone with no taps from a site, that row says "No taps from
// this site on this phone" and shows no Quiet flag; a phone holding that site's taps is unchanged.
// Fixed clock; Example Polyclinic's own places; synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPolyclinicModel } from '../../web/app/core/example-site.js';
import { sitesNowModel, NO_TAPS_HERE, NO_TAPS_ADDED } from '../../web/app/modules/sites-now.js';
import { clinicScope } from '../../web/app/core/clinic-pool.js';

const NOW = '2026-11-10T13:25:00.000Z'; // a Tuesday, 09:25 at the example site
const ago = (min) => new Date(Date.parse(NOW) - min * 60000).toISOString();
const entities = buildPolyclinicModel();
const sites = entities.filter((e) => e.type === 'site');
const [central, riverside] = ['site-central', 'site-riverside'].map((id) => sites.find((s) => s.id === id));
const DAY = { from: Date.parse('2026-11-10T04:00:00.000Z'), to: Date.parse('2026-11-11T04:00:00.000Z') };

// A Central desk phone: both sites' clinics planned (own set-up plans every site), taps at Central only.
const events = [
  { type: 'session.planned', subject: 'ses-1', at: ago(300), data: { placeId: 'dept-central-consulting' } },
  { type: 'session.planned', subject: 'ses-2', at: ago(300), data: { placeId: 'dept-riverside-consulting' } },
  { type: 'appointment.booked', subject: 'apt-1', at: ago(280), data: { sessionId: 'ses-1' } },
  { type: 'appointment.booked', subject: 'apt-2', at: ago(280), data: { sessionId: 'ses-2' } },
  { type: 'appointment.arrived', subject: 'apt-1', at: ago(40), data: null },
];
const clinics = { date: '2026-11-10', clinics: [
  { sessionId: 'ses-1', placeId: 'dept-central-consulting', date: '2026-11-10', counts: { waiting: 1 } },
  { sessionId: 'ses-2', placeId: 'dept-riverside-consulting', date: '2026-11-10', counts: { waiting: 0 } },
] };
const row = (m, id) => m.sites.find((s) => s.id === id);

test('done_when: a phone on its own with no taps from a site says so and raises no Quiet flag', () => {
  const scope = clinicScope({ events, entities, ...DAY });
  assert.equal(scope.kind, 'phone');
  assert.deepEqual(scope.without, [riverside.name]);
  const m = sitesNowModel({ sites, entities, events, clinics, waits: { 'site-central': 40 }, nowIso: NOW, scope });
  const r = row(m, 'site-riverside');
  assert.equal(r.state, NO_TAPS_HERE);
  assert.equal(r.quiet, false);
  assert.equal(r.quietWords, '');
  assert.doesNotMatch(r.state, /No one waiting/);
  // The site it holds taps from is unchanged: its waiting count, and Quiet after 30 min with nothing.
  const c = row(m, 'site-central');
  assert.match(c.state, /^1 waiting to be seen/);
  assert.equal(c.quiet, true, 'Central\'s newest event is 40 min old: quiet, as before');
});

test('with other phones\' files added, the words say the files too; a linked phone (no scope) is unchanged', () => {
  const pooled = [...events.slice(0, 4), { ...events[4], data: { pool: 'abc' } }];
  const scope = clinicScope({ events: pooled, entities, ...DAY });
  assert.equal(scope.kind, 'combined');
  assert.equal(row(sitesNowModel({ sites, entities, events: pooled, clinics, nowIso: NOW, scope }), 'site-riverside').state, NO_TAPS_ADDED);
  const linked = sitesNowModel({ sites, entities, events, clinics, nowIso: NOW, scope: clinicScope({ events, entities, linked: true }) });
  assert.equal(row(linked, 'site-riverside').state, 'No one waiting to be seen');
  assert.equal(row(linked, 'site-riverside').quiet, true);
  const example = sitesNowModel({ sites, entities, events, clinics, nowIso: NOW, scope: clinicScope({ events, entities, example: true }) });
  assert.equal(row(example, 'site-riverside').state, 'No one waiting to be seen', 'example data: unchanged');
});

// Reviewer findings of 26 Dec 2026 (round 4): what a module page puts first, and the example's one
// elevator job. Made-up data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { generateHospital } from '../../web/app/core/generator.js';

const web = new URL('../../web/', import.meta.url);
const read = (p) => readFileSync(new URL(p, web), 'utf8');
const areas = JSON.parse(read('areas/areas.json'));

test('Facilities and utilities says first that fault reports and repair jobs work today, and links to the page that has them', () => {
  const works = read('areas/facilities-utilities/index.html').match(/<h2 id="works">.*?<ul>(.*?)<\/ul>/s)[1];
  assert.ok(works.startsWith('<li>Report a building fault and follow its repair job, on the app’s <a href="../../app/#/engineering">Engineering page</a></li>'), works.slice(0, 200));
});

test('the fuller preview is linked in the planned list, never beside the button that opens the app', () => {
  let seen = 0;
  for (const a of areas) {
    const html = read(`areas/${a.slug}/index.html`);
    const go = html.match(/<div class="go">.*?<\/div>/s)[0], plan = html.match(/<section class="box plan".*?<\/section>/s)[0];
    if (!html.includes('See the fuller preview')) continue;
    seen += 1;
    assert.equal(go.includes('fuller preview'), !a.works?.length, `${a.slug}: beside the button only when nothing works today`);
    assert.equal(plan.includes('fuller preview'), !!a.works?.length, `${a.slug}: in the planned list`);
  }
  assert.ok(seen >= 12, String(seen));
});

test('in the example a bed elevator out of service is never logged as routine', () => {
  for (const end of ['2026-11-06T04:00:00.000Z', '2026-12-26T15:00:00.000Z', '2027-01-04T12:00:00.000Z']) {
    const faults = generateHospital({ end, modules: false }).events.filter((e) => e.type === 'asset.fault-reported');
    const lifts = faults.filter((e) => e.subject.startsWith('asset-lift-'));
    assert.ok(lifts.every((e) => ['high', 'urgent'].includes(e.data.priority)), end);
    assert.ok(faults.some((e) => e.data.priority === 'routine'), 'other faults keep the priority they had');
  }
});

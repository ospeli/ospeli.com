// Issue #32 (crew lead's leftovers 2 and 3): the app's headline for beds is patient-hours waiting for
// a bed; discharges before noon is a diagnostic with no target. The public beds area page and the
// design-sketch pages must say the same:
//  - web/areas/areas.json A3 lists the new measure first, with the app's own words, and lists
//    discharge timing as the app's diagnostic; the built page carries both.
//  - web/demo/daily-report/ leads its beds numbers with patient-hours waiting for a bed; discharge
//    timing is shown only as an untargeted diagnostic (no run chart judging it better or worse).
//  - web/demo/projects/ no longer promises a discharges-before-noon target (was baseline 18, target 30);
//    the discharge lounge promises patient-hours waiting for a bed, and discharge timing cannot be
//    picked as a promised benefit.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { KPIS } from '../../web/app/core/kpi.js';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const AREAS = JSON.parse(read('web/areas/areas.json'));
const A3 = AREAS.find((a) => a.id === 'A3');
const app = (id) => KPIS.find((k) => k.id === id);
const unquote = (s) => s.replace(/&quot;|&#x27;|&#39;/g, (m) => (m === '&quot;' ? '"' : "'")).replace(/&amp;/g, '&');

test('#32: the beds area page lists patient-hours waiting for a bed first, in the app\'s words', () => {
  const pw = app('patient-hours-waiting-bed');
  const k = A3.kpis.find((x) => x.name === pw.name);
  assert.ok(k, 'areas.json A3 lists "Patient-hours waiting for a bed"');
  assert.equal(A3.kpis[0].name, pw.name, 'it leads the measures');
  assert.equal(k.numerator, pw.numerator);
  assert.equal(k.denominator, pw.denominator);
  assert.equal(k.exclusions, pw.exclusions);
  assert.equal(k.source, pw.source);
  assert.match(k.statistic, /no default target/i);
  const page = unquote(read('web/areas/beds-and-patient-flow/index.html'));
  assert.ok(page.includes(pw.name) && page.includes(pw.numerator), 'the built page carries it (run python scripts/build_areas.py)');
});

test('#32: the beds area page lists discharge timing as the app\'s diagnostic, with no target', () => {
  const dt = app('discharge-timing');
  assert.ok(!A3.kpis.some((x) => /discharges before noon/i.test(x.name)), 'the old name is gone');
  const k = A3.kpis.find((x) => x.name === dt.name);
  assert.ok(k, 'areas.json A3 lists "Discharge timing (diagnostic)"');
  assert.equal(k.numerator, dt.numerator);
  assert.equal(k.denominator, dt.denominator);
  assert.equal(k.exclusions, dt.exclusions);
  assert.equal(k.source, dt.source);
  assert.match(k.statistic, /no target/i);
  assert.ok(unquote(read('web/areas/beds-and-patient-flow/index.html')).includes(dt.name), 'the built page carries it');
});

const DR = read('web/demo/daily-report/index.html');
test('#32: the daily report leads its beds numbers with patient-hours waiting for a bed', () => {
  assert.match(DR, /pwh: \['Patient-hours waiting for a bed'/, 'a defined number for it');
  const grid = DR.slice(DR.indexOf("area('beds', 'Beds'"), DR.indexOf("var edMax"));
  assert.ok(grid.includes("num('pwh'"), 'shown in the beds area');
  assert.equal(grid.match(/num\('(\w+)'/)[1], 'pwh', 'it is the first beds number');
  assert.ok(grid.indexOf("num('pwh'") < grid.indexOf("num('noon'"), 'before discharge timing');
  const series = DR.slice(DR.indexOf('var SERIES = ['), DR.indexOf('function runSignal'));
  assert.match(series, /key: 'pwh'/, 'charted');
  assert.doesNotMatch(series, /key: 'noon'/, 'discharge timing is not run-charted as better or worse');
  const sum = DR.slice(DR.indexOf('function summaryText'), DR.indexOf('function renderReport'));
  assert.ok(sum.indexOf('patient-hours waiting for a bed') >= 0, 'in the pasted summary');
  assert.ok(sum.indexOf('patient-hours waiting for a bed') < sum.indexOf('discharge timing'), 'before discharge timing');
});

test('#32: the daily report shows discharge timing only as an untargeted diagnostic', () => {
  const def = DR.match(/noon: \[('[^']*'), '([^']*)'/);
  assert.ok(def, 'discharge timing keeps a definition');
  assert.match(def[1], /diagnostic/i);
  assert.match(def[2], /no target/i);
  assert.doesNotMatch(DR, /early-discharge push/, 'the guide does not ask for discharges to be moved earlier');
  assert.doesNotMatch(DR, /'Discharges before noon'/, 'never labelled as a plain headline');
});

const PJ = read('web/demo/projects/index.html');
test('#32: the projects demo promises no discharges-before-noon target', () => {
  assert.doesNotMatch(PJ, /kpi: 'dbn'/, 'no project promises discharge timing');
  const lib = PJ.slice(PJ.indexOf('var LIB = {'), PJ.indexOf('var LATEST'));
  assert.match(lib, /pwhb: \{ name: 'Patient-hours waiting for a bed'/);
  assert.ok(lib.indexOf('pwhb:') < lib.indexOf('dbn:'), 'patient-hours leads the library');
  assert.match(lib, /dbn: \{ name: 'Discharge timing \(diagnostic, no target\)'[^\n]*diagnostic: true/);
  const p1 = PJ.slice(PJ.indexOf("{ id: 'p1'"), PJ.indexOf("{ id: 'p2'"));
  assert.match(p1, /benefits: \[\{ kpi: 'pwhb'/, 'the discharge lounge promises patient-hours waiting for a bed');
  assert.doesNotMatch(p1, /target: 30/);
  // A diagnostic can be watched but never picked as a promised benefit, by hand or by the guide.
  assert.match(PJ, /function promisable\(id\) \{ return !LIB\[id\]\.diagnostic; \}/);
  assert.match(PJ, /Object\.keys\(LIB\)\.filter\(promisable\)\.forEach\(function \(id\) \{ sel\.appendChild/);
  assert.match(PJ, /Object\.keys\(LIB\)\.filter\(promisable\)\.forEach\(function \(id\) \{ var n = LIB\[id\]\.name/);
});

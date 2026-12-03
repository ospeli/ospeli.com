// Issue #222 (Expert panel, 2 Dec; leftover noted by the Fixer and the Module crew lead): the app's
// patient-hours waiting for a bed now counts only the hours inside the period and ends a wait when the
// patient leaves the emergency department without a ward bed. The two design sketches that define the
// same measure (daily report, projects) still described the old sum: "added up over everyone admitted
// that day, plus the people still waiting", which counts a wait in two periods and never ends a wait
// without a bed. Their definitions must say what the app counts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../../${p}`, import.meta.url), 'utf8');
const pages = {
  'daily report': { src: read('web/demo/daily-report/index.html'), key: /\bpwh: \['Patient-hours waiting for a bed', '([^']+)'/, period: 'day' },
  projects: { src: read('web/demo/projects/index.html'), key: /pwhb: \{[^}]*def: '([^']+)'/, period: 'week' },
};

for (const [name, p] of Object.entries(pages)) {
  test(`#222: the ${name} sketch defines patient-hours waiting for a bed as the app counts it`, () => {
    const m = p.src.match(p.key);
    assert.ok(m, `the ${name} sketch has its patient-hours definition`);
    const def = m[1];
    assert.doesNotMatch(def, /added up over (everyone|patients) admitted/, 'no longer sums whole waits of those admitted');
    assert.match(def, new RegExp(`only the hours inside the ${p.period}`), `counts only the hours inside the ${p.period}`);
    assert.match(def, /leaves the emergency department without a ward bed/, 'a wait ends when the patient leaves without a ward bed');
    assert.match(def, /add up to/, 'says the periods add up');
  });
}

test('#222: the daily report sketch\'s working note follows the same rule', () => {
  const src = pages['daily report'].src;
  assert.doesNotMatch(src, /Patient-hours waiting for a bed: everyone admitted, plus the people still waiting/);
});

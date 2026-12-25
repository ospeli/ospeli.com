// The picture on the home page is walk 1 of the app's example "Clinic visit (Riverside)" (map-002), the
// page "See an example" opens (30 reviews, 25 Dec 2026). The minutes printed on the home page are that
// walk's own, in every pre-made file a new phone can load, so the picture and the example never disagree.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const web = new URL('../../web/', import.meta.url);
const home = readFileSync(new URL('index.html', web), 'utf8');
const files = readdirSync(new URL('app/data/', web)).filter((f) => /^example-walks-.*\.json$/.test(f));

function walkOne(file) {
  const w = JSON.parse(readFileSync(new URL(`app/data/${file}`, web), 'utf8')).walks.walks.find((x) => x.mapId === 'map-002');
  const at = (s) => Date.parse(s) / 60000;
  const [first, ...rest] = w.steps;
  let prev = at(first.endAt);
  const steps = rest.map((s) => { const r = { name: s.name, wait: at(s.startAt) - prev, work: at(s.endAt) - at(s.startAt) }; prev = at(s.endAt); return r; });
  return { steps, total: prev - at(first.startAt) };
}

test('every pre-made file is read', () => assert.ok(files.length >= 1));
for (const f of files) {
  test(`${f}: the home page prints this walk's own minutes`, () => {
    const { steps, total } = walkOne(f);
    assert.deepEqual(steps.map((s) => s.name), ['Checked in at reception', 'Seen by a nurse', 'Seen by a doctor', 'Next visit booked', 'Left']);
    const r = Math.round;
    const [desk, nurse, doctor, book, left] = steps;
    const numbers = [...home.matchAll(/<b class="n">([^<]+)<\/b>/g)].map((m) => m[1]);
    assert.deepEqual(numbers, [`${r(desk.wait)} + ${r(desk.work)}`, `${r(nurse.wait)}`, `${r(nurse.work)}`, `${r(doctor.wait)} min`, `${r(doctor.work)}`, `${r(book.wait + left.wait)} + ${r(book.work)}`]);
    const withStaff = steps.reduce((n, s) => n + s.work, 0);
    assert.match(home, new RegExp(`${r(total)} minutes in the clinic, about ${r(withStaff)} of them with staff`));
    assert.ok(steps.every((s) => s === doctor || s.wait < doctor.wait), 'the marked wait is the longest');
    // Each block starts where the one before it ended, to scale.
    const bars = [...home.matchAll(/<i class="(w|w max|d)" style="left:([\d.]+)%;width:([\d.]+)%">/g)].map((m) => ({ left: +m[2], width: +m[3] }));
    const want = steps.flatMap((s) => [s.wait, s.work]).filter((x) => x > 0).map((x) => (x / total) * 100);
    assert.equal(bars.length, want.length);
    let edge = 0;
    bars.forEach((b, i) => { assert.ok(Math.abs(b.left - edge) < 0.1 && Math.abs(b.width - want[i]) < 0.1, `block ${i + 1}: ${JSON.stringify(b)}, want ${want[i].toFixed(2)} from ${edge.toFixed(2)}`); edge += want[i]; });
  });
}

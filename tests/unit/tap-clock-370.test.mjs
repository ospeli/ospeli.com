// ospeli/ospeli#370 (r3/r4): one clock on screen. The clinic pages write every time in the site's
// clock (core/site-clock.js), including "Arrived hh:mm, waiting to send" on a tap kept on a phone
// with no signal. No clinic page reads the phone's own zone. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';

const dir = new URL('../../web/app/modules/clinics/', import.meta.url);
const { siteHHMM, setSiteClock } = await import('../../web/app/core/site-clock.js');

test('no clinic page writes a time in the phone\'s own zone', () => {
  for (const f of readdirSync(dir).filter((x) => x.endsWith('.js'))) {
    const src = readFileSync(new URL(f, dir), 'utf8');
    for (const [i, line] of src.split('\n').entries()) {
      if (/toLocaleTimeString|\.getHours\(\)|\.getMinutes\(\)/.test(line)) assert.match(line, /timeZone:\s*'UTC'/, `${f}:${i + 1} uses the phone's zone: ${line.trim()}`);
    }
  }
});

test('the waiting-to-send clock is the site\'s: 13:05Z at a site 4 hours behind UTC reads 09:05', () => {
  const src = readFileSync(new URL('view.js', dir), 'utf8');
  assert.match(src, /const tapClock = \(iso\) => siteHHMM\(iso\)/);
  setSiteClock(-240);
  assert.equal(siteHHMM('2026-11-10T13:05:00.000Z'), '09:05');
  setSiteClock(null);
});

// The site's clock (ospeli/ospeli#300; #33 point 4). Days, months and "before noon" are counted
// on the site's own wall clock. A site whose clocks change for summer time has one 23-hour and
// one 25-hour day a year, so a day or month edge is never "UTC midnight minus a fixed offset".
//
// A zone is either an IANA name stored on the site (site.timeZone, for example
// "America/New_York"), or, for a site that has only the older utcOffsetMinutes, that fixed
// number of minutes east of UTC (it never changes, as before). Built on Intl only: the zone
// rules ship with the browser and with Node, so this works offline and adds no dependency.

const MIN = 60e3;
const formats = new Map();
function format(timeZone) {
  if (!formats.has(timeZone)) {
    formats.set(timeZone, new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    }));
  }
  return formats.get(timeZone);
}

export function validTimeZone(name) {
  if (typeof name !== 'string' || !name) return false;
  try { format(name); return true; } catch { return false; }
}

// The zone of the device in the person's hand.
export function deviceZone() {
  try { return Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'; } catch { return 'UTC'; }
}

// The site's zone, read from the entities: the first site that names a valid time zone, else the
// first site with an older fixed offset, else `fallback`. The fallback stays UTC (0), as before,
// until the founder's clock decision on ospeli/ospeli#41; pass deviceZone() to use the device's.
export function siteZone(entities, fallback = 0) {
  const sites = (entities || []).filter((e) => e?.type === 'site');
  const named = sites.find((s) => validTimeZone(s.timeZone));
  if (named) return named.timeZone;
  const fixed = sites.find((s) => Number.isFinite(s.utcOffsetMinutes));
  return fixed ? fixed.utcOffsetMinutes : fallback;
}

const msOf = (t) => (typeof t === 'number' ? t : Date.parse(t));

// Minutes the zone is ahead of UTC at a moment (t: milliseconds or an ISO time).
export function offsetAt(t, zone) {
  if (typeof zone === 'number') return zone;
  const ms = msOf(t);
  const p = Object.fromEntries(format(zone).formatToParts(new Date(ms)).map((x) => [x.type, Number(x.value)]));
  const wall = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  return Math.round((wall - Math.floor(ms / 1000) * 1000) / MIN);
}

// The site's wall clock at a moment, as an ISO string read in UTC ("2026-11-30T23:30:00.000Z"
// means 23:30 on 30 Nov at the site).
const wallIso = (t, zone) => new Date(msOf(t) + offsetAt(t, zone) * MIN).toISOString();
export const localDate = (t, zone) => wallIso(t, zone).slice(0, 10);   // "2026-11-30"
export const localMonth = (t, zone) => wallIso(t, zone).slice(0, 7);   // "2026-11"
export const localClock = (t, zone) => wallIso(t, zone).slice(11, 16); // "23:30"
export const localHour = (t, zone) => Number(wallIso(t, zone).slice(11, 13));

// The moment (milliseconds) a wall-clock date and time happens at the site. Two passes: the
// offset at a first guess, then at the answer. A time skipped when the clocks go forward
// (02:30 on that night) moves forward by the gap.
export function localInstant(date, hhmm, zone) {
  const wall = Date.parse(`${date}T${hhmm}:00.000Z`);
  const first = wall - offsetAt(wall, zone) * MIN;
  const second = wall - offsetAt(first, zone) * MIN;
  return second + offsetAt(second, zone) * MIN === wall ? second : first;
}

// A calendar month at the site ("2026-11"): from midnight on the 1st to midnight on the 1st of
// the next month, as ISO times. On a site with summer time these are not a whole number of days.
export function monthBounds(month, zone) {
  const [y, m] = month.split('-').map(Number);
  const next = `${m === 12 ? y + 1 : y}-${String((m % 12) + 1).padStart(2, '0')}`;
  return { since: new Date(localInstant(`${month}-01`, '00:00', zone)).toISOString(), until: new Date(localInstant(`${next}-01`, '00:00', zone)).toISOString() };
}

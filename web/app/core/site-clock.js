// One clock on screen (ospeli/ospeli#370): every time a screen shows is the site's own time, never
// the phone's time zone. The site's clock is the utcOffsetMinutes on its site entity (the example
// seed, or the clinic's own setup, core/own-setup.js), the same one the clinic queue and its slots
// count in. A phone set to another zone, or one on summer time, shows the same hh:mm as the site.
// The words still follow the device's own language and region (#41); only the clock is the site's.
// With no site clock stored (nothing set up yet), the phone's own clock is used, as before.
// A fixed offset only: a site whose own clocks change (summer time) is ospeli/ospeli#300.
const MIN = 60e3;
let current = null; // the site's offset in minutes, or null (the phone's own clock)

// The site's offset in minutes from a list of entities (the first site that names one), or null.
export function siteOffsetMinutes(entities) {
  const off = (entities || []).find((e) => e?.type === 'site' && Number.isFinite(e.utcOffsetMinutes))?.utcOffsetMinutes;
  return Number.isFinite(off) ? off : null;
}
export function setSiteClock(offsetMinutes) { current = Number.isFinite(offsetMinutes) ? offsetMinutes : null; return current; }
export const siteClock = () => current;
// Read the site's clock from what is stored on this device (at start, and when places change).
export async function loadSiteClock(core) {
  try { return setSiteClock(siteOffsetMinutes(await core.listEntities('site'))); } catch { return current; }
}

// An instant (ISO text, ms or Date) written in the site's clock with the device's words.
function fmt(at, opts, how, offset) {
  const ms = at instanceof Date ? at.getTime() : typeof at === 'number' ? at : Date.parse(at);
  if (!Number.isFinite(ms)) return '';
  const off = offset === undefined ? current : offset;
  if (off == null) return new Date(ms)[how](undefined, opts);
  return new Date(ms + off * MIN)[how](undefined, { ...opts, timeZone: 'UTC' });
}
// "09:45": 24-hour, as the top bar has always written it.
export const siteHHMM = (at, offset) => fmt(at, { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }, 'toLocaleTimeString', offset);
// A date in the site's calendar, in the device's words (opts as toLocaleDateString's).
export const siteDate = (at, opts, offset) => fmt(at, opts, 'toLocaleDateString', offset);
// Minutes since the site's midnight, and its day as "2026-12-25", for an instant.
const parts = (at) => { const ms = typeof at === 'number' ? at : Date.parse(at); return new Date(ms + (current ?? -new Date(ms).getTimezoneOffset()) * MIN); };
export const siteMinutes = (at) => parts(at).getUTCHours() * 60 + parts(at).getUTCMinutes();
export const siteYmd = (at) => { const d = parts(at); return Number.isNaN(+d) ? '' : d.toISOString().slice(0, 10); };
// First to last day, as a range in the device's words ("Nov 30 – Dec 25, 2026").
export function siteDateRange(a, b, opts, given) {
  const at = (x) => (current == null ? new Date(x) : new Date(+new Date(x) + current * MIN));
  const f = given || new Intl.DateTimeFormat(undefined, { ...opts, ...(current == null ? {} : { timeZone: 'UTC' }) });
  const [from, to] = [at(a), at(b)];
  try { return f.formatRange(from, to); } catch { return f.format(from) === f.format(to) ? f.format(from) : `${f.format(from)} to ${f.format(to)}`; }
}

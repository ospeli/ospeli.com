// The clinics module's "still open after a clinic day" count and line (#451, #454): moved here from
// modules/home.js so the Clinic queue reads it from its own module (module-packs: a module's screen
// uses its own files, ../ui.js and the core only). Now and the shift handover read it through home.js.
import { h } from '../ui.js';
import { openPastDays } from './commands.js';

// #451: visits left open after a clinic has ended vanish from the next day's queue, and "Left before
// being seen" counts only a tapped close, so a forgotten close makes the day look better than it was.
// The desk and the manager (the roles that close out on Clinic day) are told, never closed for them:
// a prompt with a link to that day's close-out. Counts clinics that have ended and are not finished.
export const STILL_OPEN_ROLES = ['clinic-receptionist', 'outpatient-manager'];
const dayBefore = (d) => new Date(Date.parse(`${d}T00:00:00Z`) - 864e5).toISOString().slice(0, 10);
export async function stillOpen(ctx, { yesterday = false, past = false } = {}) {
  if (!STILL_OPEN_ROLES.includes(ctx.role)) return null;
  const today = (await ctx.run('ospeli_clinics_day_summary', { format: 'short', limit: 1 })).date;
  const openOn = async (date) => {
    const r = await ctx.run('ospeli_clinics_day_summary', { date, days: 1, format: 'short', limit: 200 });
    const ended = r.clinics.filter((c) => c.ended && (c.state === 'planned' || c.state === 'reduced'));
    const sum = (k) => ended.reduce((t, c) => t + (c[k] || 0), 0);
    return { n: sum('openCount'), never: sum('neverCalledCount'), elsewhere: sum('elsewhereCount'), elsewhereNever: sum('elsewhereNeverCount') };
  };
  // #454: every past clinic day in the last 28 days with visits still open on this phone (a day off,
  // a weekend, or after a weekly combine), linking to the oldest such day. Nothing is closed for anyone.
  if (past) {
    let n = 0; let never = 0; let elsewhere = 0; let elsewhereNever = 0; let oldest = null; let days = 0; let d = today;
    // On this phone's own log: one read for all 28 days (openPastDays). Connected to a site, the
    // site's answer per day, as before.
    const local = !ctx.site && ctx.storage !== 'site' ? await openPastDays(ctx.core, STILL_OPEN_DAYS) : null;
    for (let i = 0; i < STILL_OPEN_DAYS; i += 1) {
      d = dayBefore(d);
      const k = local ? (local.days[i]?.date === d ? local.days[i] : { n: 0, never: 0 }) : await openOn(d);
      if (k.n) { n += k.n; never += k.never || 0; elsewhere += k.elsewhere || 0; elsewhereNever += k.elsewhereNever || 0; oldest = d; days += 1; }
    }
    return n ? { n, never, elsewhere, elsewhereNever, date: oldest, days, yesterday: days === 1 && oldest === dayBefore(today), href: `#/clinics/summary/${oldest}` } : null;
  }
  const date = yesterday ? dayBefore(today) : today;
  const { n, never, elsewhere, elsewhereNever } = await openOn(date);
  return n ? { n, never, elsewhere, elsewhereNever, date, href: `#/clinics/summary/${date}` } : null;
}
const STILL_OPEN_DAYS = 28;
// Now's and the Clinic queue's line for past clinic days (#451, #454), with a link to the oldest day.
// #455: a patient called in and not finished has been seen (their wait counts); only one who arrived and
// was never called in can be a walk-out. The line leads with that number, the same rule as the report's
// "Never closed", and gives the whole still-open count after it.
export function neverWords(o) {
  const never = o.never || 0;
  if (never === o.n) return `${never} never called in`;
  return `${never} never called in, ${o.n - never} called in and not finished`;
}
// What closing them changes (#455 r10): a patient never called in can be a walk-out, so closing them puts
// the day's figures right; one called in already counts (their wait is in), and closing only adds the finish.
export function closeWords(o) {
  const never = o.never || 0;
  if (!never) return 'Their waits already count; closing them adds only the finish time.';
  if (never === o.n) return 'Close each one on Clinic day so the day\'s figures are right.';
  return 'Close the ones never called in on Clinic day so the day\'s figures are right; those called in already count.';
}
// #456: visits added on another phone (brought here by its weekly file) are closed only on that phone, so
// a close here and a different close there never both stand. The line asks this phone to close only its
// own, and says the others are for the desk that added them.
export const ASK_DESK = 'ask that desk to close them on its phone, then add its next weekly file';
// #456 r11: the desk to ask may be a lost phone; its visits are then closed on a new phone set up from
// that desk's last locked export (Data page, #406), where they count as its own (RUNBOOK 6.2).
export const IF_LOST = 'If that phone is lost, restore its last locked export on a new phone (Data page) and close them there.';
export const ASK_DESK_ROW = 'Added on another phone: ask that desk to close it on its phone, then add its next weekly file. If that phone is lost, restore its last locked export on a new phone (Data page) and close it there.';
export function stillOpenLine(o, where = 'now') {
  const when = o.yesterday === false ? ` from ${o.days === 1 ? 'an earlier clinic day' : `${o.days} earlier clinic days`}` : '';
  // #455 r10: the first number on the line is the never-called-in count; the whole count follows it.
  const lead = `${o.yesterday === false ? '' : 'Yesterday: '}${neverWords(o)} (${o.n} still open${when}).`;
  const away = o.elsewhere || 0;
  const mine = { n: o.n - away, never: (o.never || 0) - (o.elsewhereNever || 0) };
  const linkWords = !mine.n ? 'See them on Clinic day' : o.days > 1 ? 'Close the oldest on Clinic day' : 'Close them on Clinic day';
  const say = !away ? closeWords(o)
    : !mine.n ? `${away === 1 ? 'It was' : 'All were'} added on another phone: ${ASK_DESK}. ${IF_LOST}`
    : `${closeWords(mine).replace(/^Close (each one|the ones never called in)/, (m) => `${m} added on this phone`)} ${away} added on another phone: ${ASK_DESK}. ${IF_LOST}`;
  return h('p', { class: 'now-still-open', 'data-test': `${where}-still-open`, 'data-never': String(o.never || 0), 'data-elsewhere': String(away) }, h('b', {}, lead),
    ` ${say} `, h('a', { href: o.href, 'data-test': `${where}-still-open-link` }, linkWords));
}

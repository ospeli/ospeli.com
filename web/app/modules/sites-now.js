// "Both sites now" on Now (pilot pack P14, ospeli/ospeli#344): each site's state with the age of its
// data. A short line from Clinics (waiting to be seen, longest wait), and "last heard N min ago" from
// the newest event this device holds for that site; a site with nothing for QUIET_MINUTES or more is
// called quiet in plain words. On a device linked to the site server, phones gone quiet: devices the
// server has not heard from for QUIET_MINUTES, by the device's label only (measure flows, not people).
// Shown when the device holds two or more sites. Everything is read from what is already stored;
// nothing here writes. Its own file, loaded while Now draws its strip; Now waits for its first draw
// (on first open, for the whole log), so it reads nothing more once Now is on screen.
import { h, setKids } from './ui.js';
import { fmtWait, CLINICS_TODAY } from './home.js';
import { waitingNow, waitMinutesOf, SINCE_ARRIVING } from '../core/clinic-measures.js';
import { SITE_DEVICES } from '../core/site.js';
import { clinicScope, combinesFiles } from '../core/clinic-pool.js';
import { siteHHMM } from '../core/site-clock.js';

export const QUIET_MINUTES = 30; // example setting, not a standard
const DAY_MINUTES = 24 * 60;
// Where an event's place is written, in the order looked at. An appointment carries its place only
// through its session (sessionId), and most later events only through their subject's first event.
const PLACE_KEYS = ['placeId', 'serviceId', 'locationId', 'toLocationId', 'wardId', 'asset', 'fromPlaceId'];

const minutesOld = (iso, nowIso) => Math.max(0, Math.floor((Date.parse(nowIso) - Date.parse(iso)) / 60000));
const hhmm = (iso) => siteHHMM(iso); // the site's clock, not the phone's zone (#370)

// The site a place belongs to (walking up parentId), or null.
export function siteFinder(entities) {
  const byId = new Map(entities.map((e) => [e.id, e]));
  const memo = new Map();
  return (id) => {
    if (!id || typeof id !== 'string') return null;
    if (memo.has(id)) return memo.get(id);
    let e = byId.get(id); let n = 0;
    while (e && e.type !== 'site' && n++ < 20) e = byId.get(e.parentId);
    const site = e?.type === 'site' ? e.id : null;
    memo.set(id, site);
    return site;
  };
}

// The newest event recorded for each site: Map siteId -> ISO time. An event's site comes from its
// subject when that is a place, else from a place in its data, else from its session, else from an
// earlier event about the same subject. An event with no site (a budget line, say) is not counted.
export function lastHeardBySite(entities, events) {
  const siteOf = siteFinder(entities);
  const subjectSite = new Map();
  const last = new Map();
  for (const e of events) {
    let site = siteOf(e.subject);
    const d = e.data && typeof e.data === 'object' ? e.data : null;
    if (!site && d) for (const k of PLACE_KEYS) { site = siteOf(d[k]); if (site) break; }
    if (!site && d?.sessionId) site = subjectSite.get(d.sessionId) || null;
    if (!site && e.subject) site = subjectSite.get(e.subject) || null;
    if (!site) continue;
    if (e.subject && !subjectSite.has(e.subject)) subjectSite.set(e.subject, site);
    if (!last.has(site) || e.at > last.get(site)) last.set(site, e.at);
  }
  return last;
}

export function heardWords(at, nowIso) {
  if (!at) return 'nothing recorded yet';
  const age = minutesOld(at, nowIso);
  if (age < 1) return 'last heard just now';
  if (age >= DAY_MINUTES) return 'last heard more than a day ago';
  return `last heard ${fmtWait(age)} ago`;
}
const quietAfter = (at, nowIso) => !at || minutesOld(at, nowIso) >= QUIET_MINUTES;

// Devices the site server has not heard from for QUIET_MINUTES or more, never heard first, then oldest
// first. Only the label and the time: never a role, an id or a person.
export function quietDevices(list, nowIso) {
  return (Array.isArray(list) ? list : [])
    .filter((d) => d && typeof d.label === 'string' && quietAfter(d.heardAt, nowIso))
    .sort((a, b) => (a.heardAt || '').localeCompare(b.heardAt || ''))
    .map((d) => ({ label: d.label, heardAt: d.heardAt || null, heard: d.heardAt ? heardWords(d.heardAt, nowIso) : 'nothing heard yet' }));
}

export const NO_TAPS_HERE = 'No taps from this site on this phone';
export const NO_TAPS_ADDED = 'No taps from this site on this phone or in the files added';
// The card's words. clinics: ospeli_clinics_queue's answer, today's clinics (null: not read); waits: the longest
// wait to be seen per site, in whole minutes, from the Arrived tap (#365: core/clinic-measures.js waitingNow).
// scope: what this device holds (core/clinic-pool.js clinicScope, #398); on a phone on its own the
// title says "this phone only" and the card names whose taps it holds.
export function sitesNowModel({ sites, entities, events, clinics, waits = {}, nowIso, scope = null }) {
  const siteOf = siteFinder(entities);
  const last = lastHeardBySite(entities, events);
  const today = clinics ? (clinics.clinics || []).filter((c) => c.date === clinics.date) : null;
  return {
    title: `${sites.length === 2 ? 'Both sites now' : `All ${sites.length} sites now`}${scope?.label ? `: ${scope.label}` : ''}`,
    scope: scope?.words || '', scopeStrong: !!scope?.label,
    sites: sites.map((s) => {
      const at = last.get(s.id) || null;
      // #398 (r5): a phone on its own that holds no clinic taps from a site today cannot say no one is
      // waiting there, or that the site is quiet: it says so, and raises no Quiet flag.
      if (scope && (scope.without || []).includes(s.name)) {
        return { id: s.id, name: s.name, noTaps: true, heardAt: at, heard: heardWords(at, nowIso), quiet: false, quietWords: '',
          state: scope.kind === 'combined' ? NO_TAPS_ADDED : NO_TAPS_HERE };
      }
      const quiet = quietAfter(at, nowIso);
      let state = 'Clinics not counted on this device';
      if (today) {
        const here = today.filter((c) => siteOf(c.placeId) === s.id);
        const waiting = here.reduce((n, c) => n + (c.counts?.waiting || 0), 0);
        state = !here.length ? 'No clinic today' : !waiting ? 'No one waiting to be seen'
          : `${waiting} waiting to be seen${waits[s.id] != null ? ` · longest wait ${fmtWait(waits[s.id])} ${SINCE_ARRIVING}` : ''}`;
      }
      return { id: s.id, name: s.name, state, heardAt: at, heard: heardWords(at, nowIso), quiet,
        quietWords: quiet ? `Quiet: nothing recorded here for ${QUIET_MINUTES} min or more.` : '' };
    }),
  };
}

// Reads what the card needs from this device's copy.
async function readSitesNow(ctx, sites) {
  const read = async (name, input) => { try { return await ctx.run(name, input); } catch { return null; } };
  const [entities, events, clinics] = await Promise.all([ctx.core.listEntities(), ctx.core.events(), read('ospeli_clinics_queue', CLINICS_TODAY)]);
  const waits = {};
  if (clinics) {
    const now = typeof ctx.core.now === 'function' ? ctx.core.now() : new Date().toISOString();
    const live = waitingNow(events, { now, entities, date: clinics.date });
    for (const [site, g] of Object.entries(live.bySite)) if (g.longestSec != null) waits[site] = waitMinutesOf(g.longestSec);
  }
  return { entities, events, clinics, waits };
}

const TEXT = 'font-size:1rem;margin:0 0 4px';
function card(model, { nowIso, linked, devices, offline, lastAt }) {
  const quietPhones = linked ? quietDevices(devices?.list, nowIso) : [];
  return h('section', { class: 'section', 'aria-labelledby': 'sites-now-h', 'data-test': 'sites-now' },
    h('h2', { id: 'sites-now-h' }, model.title),
    model.scope ? h('p', { 'data-test': 'sites-scope', style: `${TEXT};${model.scopeStrong ? 'font-weight:700' : 'color:var(--ink-soft)'}` }, model.scope) : null,
    h('ul', { style: 'list-style:none;margin:0;padding:0;display:grid;gap:10px;grid-template-columns:repeat(auto-fill,minmax(min(100%,260px),1fr))' },
      model.sites.map((s) => h('li', { class: 'card', 'data-site': s.id, 'data-quiet': String(s.quiet), 'data-no-taps': s.noTaps ? 'true' : null, style: s.quiet ? 'border-left:6px solid var(--coral)' : null },
        h('h3', { style: 'margin:0 0 6px' }, s.name),
        h('p', { 'data-test': 'site-state', style: `${TEXT};font-weight:700` }, s.state),
        h('p', { 'data-test': 'site-heard', style: TEXT }, s.heard),
        s.quiet ? h('p', { 'data-test': 'site-quiet', style: `${TEXT};font-weight:700` }, s.quietWords) : null))),
    linked ? h('div', { class: 'card', 'data-test': 'phones-quiet', style: 'margin-top:10px' },
      h('h3', { style: 'margin:0 0 6px' }, 'Phones gone quiet'),
      quietPhones.length
        ? h('ul', { style: 'margin:0 0 4px;padding-left:20px' }, quietPhones.map((d) => h('li', { style: 'font-size:1rem', 'data-test': 'phone-quiet' }, `${d.label}: ${d.heard}`)))
        : h('p', { style: TEXT, 'data-test': 'phones-none' }, `None. Every linked device was heard from in the last ${QUIET_MINUTES} min.`),
      h('p', { style: 'font-size:.9375rem;margin:0;color:var(--ink-soft)' }, `By the device's label. ${devices?.at ? `The site's list as of ${hhmm(devices.at)}.` : 'The site has not sent its list yet.'}`)) : null,
    h('p', { 'data-test': 'sites-asof', style: 'font-size:.9375rem;margin:8px 0 0;color:var(--ink-soft)' },
      `As of ${hhmm(nowIso)}. Last heard: the newest event recorded for that site on this device. Quiet after ${QUIET_MINUTES} min (example setting, not a standard).`,
      offline ? ` This device is not connected${lastAt ? ` since ${hhmm(lastAt)}` : ''}, so a site may only look quiet.` : ''));
}

// Draws the card into box once the event log is read, and again every minute. Returns a stop function;
// its drawn promise settles once the card is first drawn from the whole log (or the card is stopped),
// so Now can say it is ready only when this card reads as a page drawn with the whole log in.
export function mountSitesNow(box, ctx) {
  let stopped = false; let drawing = 0;
  let settle; const drawn = new Promise((resolve) => { settle = resolve; });
  const nowIso = () => (typeof ctx.core.now === 'function' ? ctx.core.now() : new Date().toISOString());
  const draw = async () => {
    if (stopped || !ctx.core.historyComplete) return;
    const mine = ++drawing;
    try {
      const sites = await ctx.core.listEntities('site');
      if (sites.length < 2) { if (mine === drawing) setKids(box); return; }
      const data = await readSitesNow(ctx, sites);
      const devices = ctx.site ? await ctx.core.getMeta(SITE_DEVICES, null) : null;
      if (stopped || mine !== drawing) return;
      const at = nowIso();
      // On a phone on its own (not linked to the site server): what it holds today (#398).
      const ex = ctx.site ? null : await ctx.core.getMeta('generator', null);
      const day = new Date(Date.parse(at) + (sites[0]?.utcOffsetMinutes || 0) * 60000).toISOString().slice(0, 10);
      const off = (sites[0]?.utcOffsetMinutes || 0) * 60000;
      const scope = clinicScope({ events: data.events, entities: data.entities, linked: !!ctx.site, example: !!ex, combines: combinesFiles(ctx.role), from: Date.parse(`${day}T00:00:00.000Z`) - off, to: Date.parse(`${day}T00:00:00.000Z`) - off + 864e5 });
      if (stopped || mine !== drawing) return;
      setKids(box, card(sitesNowModel({ sites, ...data, nowIso: at, scope }), { nowIso: at, linked: !!ctx.site, devices, offline: document.documentElement.dataset.site === 'offline', lastAt: ctx.site?.lastAt }));
    } finally { if (mine === drawing) settle(); }
  };
  // Many changes at once (a sync, an import) draw it once, half a second after the last.
  let later = null;
  const soon = () => { clearTimeout(later); later = setTimeout(draw, 500); };
  // The log coming in is drawn at once: Now waits for it before it says it is ready.
  const off = ctx.core.onChange(({ kind }) => { if (kind === 'history') draw(); else if (kind === 'reset' || kind === 'events') soon(); });
  const tick = setInterval(draw, 60000);
  draw();
  const stop = () => { stopped = true; clearInterval(tick); clearTimeout(later); if (typeof off === 'function') off(); settle(); };
  stop.drawn = drawn;
  // Draw again now (a first visit's example setup finished after the card was first drawn).
  // This draw reads everything stored so far, so a draw still waiting its half second for those same
  // changes is dropped: Now says "ready" after this one and reads nothing more (ospeli/ospeli#437).
  stop.redraw = () => { clearTimeout(later); later = null; return draw(); };
  return stop;
}

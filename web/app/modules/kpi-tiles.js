// KPI tiles: value, target status, and the full definition on tap. Shared by every module.
import { h } from './ui.js';
import { KPIS, kpiById, computeKpi, formatKpi, meetsTarget } from '../core/kpi.js';
import { roleById } from '../core/model.js';
import { siteDate } from '../core/site-clock.js';

const DAY = 864e5;
// Example (synthetic) data is made once, up to the hour it was first opened (issue #3). When nothing
// has been recorded for longer than this, its numbers are not current: they are worked out up to
// the last event and the tiles say so.
export const STALE_AFTER = 3 * DAY;

// Gather what every KPI needs once: events, bed count, local time offset, window.
export async function kpiContext(core, { days = 7, until } = {}) {
  const [events, beds, sites, synthetic] = await Promise.all([core.events(), core.listEntities('bed'), core.listEntities('site'), core.getMeta('synthetic', null)]);
  const offset = sites.find((s) => s.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
  let staleUntil = null;
  if (until == null) {
    const now = Date.now();
    let last = 0;
    for (const e of events) { const t = Date.parse(e.at); if (t <= now && t > last) last = t; }
    if (synthetic === true && last && now - last > STALE_AFTER) staleUntil = new Date(last).toISOString();
    until = staleUntil || new Date(now).toISOString();
  }
  return { events, opts: { since: new Date(Date.parse(until) - days * DAY).toISOString(), until, bedCount: beds.length, utcOffsetMinutes: offset }, days, staleUntil };
}

function staleNotice(kctx) {
  if (!kctx.staleUntil) return null;
  const when = siteDate(kctx.staleUntil, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return h('p', { class: 'kpi-stale notice', role: 'note', 'data-test': 'kpi-stale' },
    `Example data up to ${when}. Nothing has been recorded since, so these numbers are as of then, not current. `
    + 'To see the example hospital as of now, make it again on the Data and audit page.');
}

// The same check for a screen whose figures still count to now (Transfers, Facilities; issue #3):
// on stale example data its waits and missed checks keep growing, so it says the data stopped.
export async function exampleDataNotice(core) {
  const [events, synthetic] = await Promise.all([core.events(), core.getMeta('synthetic', null)]);
  if (synthetic !== true) return null;
  const now = Date.now();
  let last = 0;
  for (const e of events) { const t = Date.parse(e.at); if (t <= now && t > last) last = t; }
  if (!last || now - last <= STALE_AFTER) return null;
  const when = siteDate(last, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
  return h('p', { class: 'kpi-stale notice', role: 'note', 'data-test': 'example-stale' },
    `Example data up to ${when}. Nothing has been recorded since, so the waits, late journeys and missed checks here have kept counting and are not real. `
    + 'To see the example hospital as of now, make it again on the Data and audit page.');
}

// The tiles whose own definitions count at one moment ("at the time shown"), not over the 7 days.
// Now's line over Key numbers names them too (night list 2 item 2).
export const POINT_IN_TIME = ['occupancy', 'open-work-orders', 'overdue-work-orders'];

function definitionDialog(kpi, res, kctx) {
  const pointInTime = POINT_IN_TIME.includes(kpi.id);
  const row = (label, text) => h('div', { class: 'def-row' }, h('dt', {}, label), h('dd', {}, text));
  const close = h('button', { class: 'btn btn-ghost', type: 'button', 'data-close': '' }, 'Close');
  const dlg = h('dialog', { class: 'kpi-dialog', 'aria-labelledby': `kpi-${kpi.id}-title` },
    h('h2', { id: `kpi-${kpi.id}-title` }, kpi.name),
    h('p', { class: 'kpi-dialog-value' }, formatKpi(kpi, res.value),
      res.denominator != null && res.numerator != null && kpi.unit === '%' ? h('span', { class: 'meta' }, ` (${res.numerator} of ${res.denominator})`) : null,
      res.denominator != null && res.numerator == null ? h('span', { class: 'meta' }, ` (from ${res.denominator})`) : null),
    res.p90 != null ? h('p', { class: 'kpi-dialog-p90', 'data-test': 'kpi-p90' }, kpi.id === 'patient-hours-waiting-bed' ? `90th percentile of the waits that ended in the period: ${formatKpi(kpi, res.p90)}. Nine in ten of those were this or less; patients still waiting are not in it.` : `90th percentile: ${formatKpi(kpi, res.p90)}. Nine in ten were this or less.`) : null,
    res.waiting != null ? h('p', { class: 'meta', 'data-test': 'kpi-waiting' }, `Still waiting at the end of the period: ${res.waiting}.${res.leftWithoutBed != null ? ` Left the emergency department without a ward bed: ${res.leftWithoutBed}.` : ''} Waiting longer than a local threshold: ${res.overThreshold ?? 'no threshold set'}.`) : null,
    h('dl', {},
      row('Counts', kpi.numerator),
      row('Out of', kpi.denominator),
      row('Leaves out', kpi.exclusions),
      row('Target', kpi.targetText),
      row('Owner', roleById(kpi.owner)?.name || kpi.owner),
      row('Source', kpi.source),
      row('Period', pointInTime ? `At ${new Date(kctx.opts.until).toLocaleString()}` : `Last ${kctx.days} days to ${new Date(kctx.opts.until).toLocaleString()}`),
      row('Calculated from', `${kctx.events.length.toLocaleString()} events in the event log, on this device.`)),
    h('div', { class: 'actions' }, close));
  dlg.addEventListener('click', (e) => { if (e.target === dlg || e.target.hasAttribute('data-close')) dlg.close(); });
  return dlg;
}

// A diagnostic (issue #32) is never a tile: it has no target and is read in ospeli_kpi_list.
// The target in a tile's words (ospeli/ospeli#465 item 1): "Off target · None late" read as a contradiction, so the
// target is named as the target, in lower case after the colon ("Target: none late").
const targetShort = (kpi) => { const t = kpi.targetText.replace(/ \(.*\)$/, ''); return /^[A-Z][a-z]/.test(t) ? t.charAt(0).toLowerCase() + t.slice(1) : t; };

export function kpiTiles(ids, kctx) {
  const tiles = ids.map(kpiById).filter((k) => k && !k.diagnostic).map((kpi) => {
    const res = computeKpi(kpi.id, kctx.events, kctx.opts);
    const ok = meetsTarget(kpi, res.value);
    const dlg = definitionDialog(kpi, res, kctx);
    const btn = h('button', { class: `kpi${ok === false ? ' kpi-off' : ok ? ' kpi-on' : ''}`, type: 'button', 'data-kpi': kpi.id,
      'aria-haspopup': 'dialog', onclick: () => dlg.showModal() },
      h('span', { class: 'kpi-name' }, kpi.name),
      h('b', { class: 'kpi-value' }, formatKpi(kpi, res.value)),
      h('span', { class: 'kpi-target' }, ok == null ? kpi.targetText : `${ok ? 'On' : 'Off'} target · Target: ${targetShort(kpi)}`),
      h('span', { class: 'sr-only' }, '. Show definition'));
    return [btn, dlg];
  });
  return h('div', { class: 'kpis' }, staleNotice(kctx), tiles);
}

// The same tiles before the event log is in (first open on a cheap phone, swarm 4 Dec): each
// says it is still counting; Now draws kpiTiles in their place once the whole log is read. Every
// tile needs history older than its 7 days (a patient in a bed since before them, a work order
// still open), so none is worked out from part of the log.
export function kpiTilesCounting(ids) {
  return h('div', { class: 'kpis', 'data-counting': 'kpis' }, ids.map(kpiById).filter((k) => k && !k.diagnostic).map((kpi) =>
    h('div', { class: 'kpi', 'data-kpi': kpi.id },
      h('span', { class: 'kpi-name' }, kpi.name),
      h('b', { class: 'kpi-value', 'aria-hidden': 'true' }, '…'),
      h('span', { class: 'kpi-target', 'data-test': 'kpi-counting' }, 'Still counting'))));
}

export const ALL_KPI_IDS = KPIS.map((k) => k.id);

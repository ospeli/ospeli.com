// KPI registry (ospeli/ospeli#262): one list of every measure, the core's and each module pack's,
// each with the pure function that counts it from the event log for a chosen period.
// No imports, no clock, no storage: the command layer (core/commands.js) builds it once from the
// core KPIS and the module packs, and hands reads to pack commands as `kpis` in their run context.
//
// A pack declares its counting functions beside its KPIS, without changing a KPI definition:
//   export const KPI_COMPUTE = {
//     '<kpi id>': (events, { since, until, now, offsetMinutes, utcOffsetMinutes, bedCount, entities }) =>
//       ({ value, numerator, denominator, ... }),          // value: a finite number, or null for no data
//     '<kpi id>': { when: 'point', compute: fn },          // 'point': a count at `until`, not over the period
//   };
// `events` is the whole event log in recorded order; `entities` is the hospital model (read only).
// A KPI with no function is listed with counted: false and read as "Not counted yet", never as 0.

export const NOT_COUNTED_TEXT = 'Not counted yet';
export const NO_DATA_TEXT = 'No data';
// Core KPIs counted at a moment (the window's end), not over the period.
const CORE_POINT = new Set(['occupancy', 'open-work-orders', 'overdue-work-orders']);
const WHEN = ['period', 'point'];
const KPI_ID = /^[a-z][a-z0-9-]{1,60}$/;

const textOr = (x) => (typeof x === 'string' && x.trim() ? x : null);

export function buildRegistry(coreKpis, coreCompute, packs = []) {
  const out = [];
  const seen = new Set();
  const add = (entry) => {
    if (seen.has(entry.id)) throw new Error(`KPI registry: the id ${entry.id} is used twice`);
    seen.add(entry.id);
    out.push(Object.freeze(entry));
  };
  for (const k of coreKpis) {
    add({
      id: k.id, module: 'core', kpiId: k.id, name: k.name, unit: k.unit, decimals: k.decimals ?? null, direction: k.direction ?? null,
      definition: null, counts: textOr(k.numerator), outOf: textOr(k.denominator), leavesOut: textOr(k.exclusions), source: textOr(k.source),
      owner: k.owner ?? null, target: k.target ?? null, targetText: textOr(k.targetText), diagnostic: k.diagnostic === true,
      when: CORE_POINT.has(k.id) ? 'point' : 'period', counted: true, compute: (events, opts) => coreCompute(k.id, events, opts),
    });
  }
  for (const p of packs) {
    const kpis = p.KPIS || [];
    const fns = p.KPI_COMPUTE || {};
    const ids = new Set(kpis.map((k) => k.id));
    for (const key of Object.keys(fns)) {
      if (!ids.has(key)) throw new Error(`KPI registry: ${p.id} counts ${key}, which is not one of its KPIS`);
    }
    for (const k of kpis) {
      if (typeof k.id !== 'string' || !KPI_ID.test(k.id)) throw new Error(`KPI registry: ${p.id} has a KPI id that is not lower-case letters, digits and hyphens: ${String(k.id).slice(0, 40)}`);
      const spec = fns[k.id];
      const compute = typeof spec === 'function' ? spec : spec?.compute ?? null;
      const when = typeof spec === 'function' || spec == null ? 'period' : spec.when ?? 'period';
      if (spec != null && typeof compute !== 'function') throw new Error(`KPI registry: ${p.id}.${k.id} has a compute that is not a function`);
      if (!WHEN.includes(when)) throw new Error(`KPI registry: ${p.id}.${k.id} has when "${when}"; use period or point`);
      add({
        id: `${p.id}.${k.id}`, module: p.id, kpiId: k.id, name: k.name, unit: k.unit, decimals: k.decimals ?? null, direction: k.direction ?? null,
        definition: textOr(k.definition), counts: textOr(k.counts), outOf: textOr(k.outOf), leavesOut: textOr(k.leavesOut), source: textOr(k.source),
        owner: k.owner ?? null, target: k.target ?? null, targetText: textOr(k.targetText), diagnostic: k.diagnostic === true,
        when, counted: compute != null, compute,
      });
    }
  }
  return Object.freeze(out);
}

// The entry as plain data, for a read (no function in it).
export function describe(entry) {
  const { compute, ...rest } = entry; // eslint-disable-line no-unused-vars
  return { ...rest };
}

// One KPI for one window. A KPI with no compute is "not counted yet", with value null (never 0).
// A compute that returns something other than a finite number or null for value throws, so a
// test fails and a screen never shows a made-up number.
export function computeAt(entry, events, opts = {}) {
  const { since = null, until } = opts;
  if (!until) throw new Error('until is required');
  const head = { id: entry.id, module: entry.module, kpiId: entry.kpiId, when: entry.when, since: entry.when === 'point' ? null : since, until };
  if (!entry.compute) {
    return { ...head, counted: false, status: 'not-counted-yet', text: NOT_COUNTED_TEXT, value: null, numerator: null, denominator: null, detail: {} };
  }
  const res = entry.compute(events, { ...opts, since, until });
  if (!res || typeof res !== 'object') throw new Error(`${entry.id}: compute returned no result`);
  const { value = undefined, numerator = null, denominator = null, id: _id, ...detail } = res; // eslint-disable-line no-unused-vars
  if (value !== null && !(typeof value === 'number' && Number.isFinite(value))) throw new Error(`${entry.id}: compute returned value ${String(value)}; it must be a number or null`);
  return { ...head, counted: true, status: value == null ? 'no-data' : 'counted', text: value == null ? NO_DATA_TEXT : null, value,
    numerator: numerator ?? null, denominator: denominator ?? null, detail };
}

// Performance reporting (module reporting, area D4, slice 1): periods hand-checked at a non-zero
// site offset; values on the report equal each measure's own calculation on the same events (all
// eight, and three hand-checked on a hand-built log); the CSV holds the same numbers; the commands,
// their refusals and attack tests; an agent's draft becomes a proposal and an agent cannot sign;
// the guide rule and its switch. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { loadSyntheticHospital } from '../../web/app/core/generator.js';
import { runCommand, CommandError, commandByName } from '../../web/app/core/commands.js';
import { computeKpi } from '../../web/app/core/kpi.js';
import { validate } from '../../web/app/core/schema.js';
import { periodBounds, measureRows, ruleTooFew, csvOf, csvCell, MIN_CASES, changedSince, siteTimeWords } from '../../web/app/modules/reporting/logic.js';

const NOW = '2026-11-26T18:00:00.000Z'; // Thursday 26 Nov, 14:00 at the example site (UTC-4)
const OFFSET = -240;
const HOUR = 3600e3;
const human = (role) => ({ type: 'human', role });
const code = (c) => (err) => err instanceof CommandError && err.code === c;
const out = (name, value) => assert.deepEqual(validate(commandByName(name).output, value), [], `${name}: answer matches its schema`);

async function site() {
  let t = Date.parse(NOW);
  const core = await Core.open({ adapter: new MemoryAdapter(), clock: () => new Date(t) });
  await loadSyntheticHospital(core, { end: NOW, modules: true });
  const run = (name, input, who) => runCommand(core, name, input, typeof who === 'string' ? human(who) : who);
  return { core, run, advance: (h) => { t += h * HOUR; } };
}

test('periods: weeks from Monday midnight and months from the 1st, site time, hand-checked at UTC-4', () => {
  const lw = periodBounds('last-week', NOW, OFFSET);
  assert.deepEqual([lw.since, lw.until, lw.partial, lw.id], ['2026-11-16T04:00:00.000Z', '2026-11-23T04:00:00.000Z', false, 'w-2026-11-16']);
  assert.deepEqual([lw.before.since, lw.before.until], ['2026-11-09T04:00:00.000Z', '2026-11-16T04:00:00.000Z']);
  const tw = periodBounds('this-week', NOW, OFFSET);
  assert.deepEqual([tw.since, tw.until, tw.partial], ['2026-11-23T04:00:00.000Z', NOW, true]);
  assert.deepEqual([tw.before.since, tw.before.until], [lw.since, lw.until], 'this week is compared with the whole of last week');
  const tm = periodBounds('this-month', NOW, OFFSET);
  assert.deepEqual([tm.since, tm.until, tm.id, tm.before.since, tm.before.until], ['2026-11-01T04:00:00.000Z', NOW, 'm-2026-11', '2026-10-01T04:00:00.000Z', '2026-11-01T04:00:00.000Z']);
  // A Monday just after midnight site time is in the new week; just before it, the old one.
  assert.equal(periodBounds('this-week', '2026-11-23T04:30:00.000Z', OFFSET).since, '2026-11-23T04:00:00.000Z');
  assert.equal(periodBounds('this-week', '2026-11-23T03:30:00.000Z', OFFSET).since, '2026-11-16T04:00:00.000Z');
  // January's month before is December of the year before.
  assert.equal(periodBounds('this-month', '2027-01-10T12:00:00.000Z', OFFSET).before.since, '2026-12-01T04:00:00.000Z');
});

// A hand-built log, last week (Mon 16 to Mon 23 Nov, site time), ten beds:
//   p1 admitted to bed b1 Tue 17 Nov 08:00, discharged Thu 19 Nov 08:00 (2 days)
//   p2 admitted to bed b2 Tue 17 Nov 08:00, discharged Sat 21 Nov 08:00 (4 days)
//   p3 admitted to bed b3 Fri 20 Nov 10:00, still in at the end
//   bed b1 vacated Thu 19 Nov 08:00, cleaned 08:40 (40 min); b2 vacated Sat 08:00, cleaned 09:00 (60 min)
//   work orders wo1 (routine) and wo2 (urgent) reported Wed 18 Nov; wo1 completed Thu 19 Nov
// Hand-checked: occupancy at Mon 23 Nov 00:00 = 1 of 10 = 10%; mean stay = (2 + 4) / 2 = 3.0 days;
// bed turnaround median of 40 and 60 = 50 min; open work orders at the end = 1; late (urgent, 4 h) = 1.
const loc = (d, hhmm) => new Date(Date.parse(`2026-11-${d}T${hhmm}:00.000Z`) - OFFSET * 60e3).toISOString();
const e = (type, subject, at, data = null) => ({ type, subject, at, data, actorRole: 'bed-manager' });
const HAND = [
  e('patient.admitted', 'p1', loc(17, '08:00'), { bedId: 'b1' }), e('patient.admitted', 'p2', loc(17, '08:00'), { bedId: 'b2' }),
  e('asset.fault-reported', 'a1', loc(18, '09:00'), { workOrder: 'wo1', priority: 'routine' }), e('asset.fault-reported', 'a2', loc(18, '09:00'), { workOrder: 'wo2', priority: 'urgent' }),
  e('patient.discharged', 'p1', loc(19, '08:00'), { bedId: 'b1' }), e('bed.vacated', 'b1', loc(19, '08:00')), e('bed.cleaned', 'b1', loc(19, '08:40')),
  e('workorder.completed', 'wo1', loc(19, '12:00')),
  e('patient.admitted', 'p3', loc(20, '10:00'), { bedId: 'b3' }),
  e('patient.discharged', 'p2', loc(21, '08:00'), { bedId: 'b2' }), e('bed.vacated', 'b2', loc(21, '08:00')), e('bed.cleaned', 'b2', loc(21, '09:00')),
].map((x, i) => ({ ...x, seq: i + 1 }));

test('values on the report are each measure\'s own calculation: three hand-checked on a hand-built log', () => {
  const period = periodBounds('last-week', NOW, OFFSET);
  const rows = measureRows(HAND, { period, bedCount: 10, offsetMinutes: OFFSET });
  const by = Object.fromEntries(rows.map((r) => [r.id, r]));
  assert.deepEqual([by.occupancy.value, by.occupancy.numerator, by.occupancy.denominator], [10, 1, 10]);
  assert.deepEqual([by.alos.value, by.alos.denominator], [3, 2]);
  assert.deepEqual([by['bed-turnaround'].value, by['bed-turnaround'].denominator], [50, 2]);
  assert.deepEqual([by['open-work-orders'].value, by['overdue-work-orders'].value], [1, 1]);
  assert.equal(by.alos.before.value, null, 'nothing was discharged the week before');
  assert.equal(by.occupancy.display, '10%');
  for (const r of rows) {
    assert.ok(r.counts && r.outOf && r.leavesOut && r.source && r.howCounted, `${r.id}: definition, source, leaves out and how counted are given`);
    if (/^\d/.test(r.targetText)) assert.match(r.targetText, /example setting, not a standard/, `${r.id}: a target is shown as an example setting, not a standard`);
  }
  // The guide: two discharges is fewer than MIN_CASES, so the mean stay and the turnaround are flagged.
  const flags = ruleTooFew(rows).map((x) => x.kpiId).sort();
  assert.deepEqual(flags, ['alos', 'bed-turnaround', 'discharge-timing'].sort());
  assert.ok(MIN_CASES === 10);
});

test('on the example hospital every value and the period before equal computeKpi on the same events', async () => {
  const { core, run } = await site();
  const rep = await run('ospeli_reporting_report_get', { siteId: 'site-main', period: 'last-week' }, 'ops-manager');
  out('ospeli_reporting_report_get', rep);
  const events = [...(await core.events())].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : a.seq - b.seq));
  const bedCount = (await core.listEntities('bed')).length;
  assert.equal(rep.measures.length, 8);
  for (const m of rep.measures) {
    const own = computeKpi(m.id, events, { since: rep.period.since, until: rep.period.until, bedCount, utcOffsetMinutes: OFFSET });
    const was = computeKpi(m.id, events, { since: rep.period.before.since, until: rep.period.before.until, bedCount, utcOffsetMinutes: OFFSET });
    assert.deepEqual([m.value, m.numerator, m.denominator], [own.value, own.numerator, own.denominator], `${m.id}: same as its own calculation`);
    assert.equal(m.before.value, was.value, `${m.id}: the period before is its own calculation too`);
  }
  // The same as ospeli_kpi_get when the window is the same (the last 7 days to now, no period cut).
  const kpi = await run('ospeli_kpi_get', { id: 'bed-turnaround', days: 7 }, 'ops-manager');
  const own = computeKpi('bed-turnaround', events, { since: kpi.since, until: kpi.until, bedCount });
  assert.deepEqual([kpi.value, kpi.denominator], [own.value, own.denominator], 'the core read and the function agree, so the comparison above is not circular');
  // The CSV holds the same numbers, one row per measure.
  const lines = rep.csv.trim().split('\r\n');
  assert.equal(lines.length, 1 + rep.measures.length);
  const occ = rep.measures.find((m) => m.id === 'occupancy');
  assert.ok(lines.some((l) => l.includes(',Bed occupancy,') && l.includes(`,${Math.round(occ.value * 100) / 100},%,${occ.numerator},${occ.denominator},`)), 'occupancy row carries value, numerator and denominator');
  assert.ok(lines.slice(1).every((l) => l.includes(',yes,') || l.includes(',no,')));
  const short = await run('ospeli_reporting_measures', { period: 'this-month', format: 'short' }, 'bed-manager');
  out('ospeli_reporting_measures', short);
  assert.equal(short.period.id, 'm-2026-11');
});

test('CSV cells: a value a spreadsheet would run is kept as text; commas and quotes are escaped', () => {
  assert.equal(csvCell('=1+1'), "'=1+1");
  assert.equal(csvCell(' @x'), "' @x");
  assert.equal(csvCell('a, "b"'), '"a, ""b"""');
  assert.equal(csvCell(-3), "'-3", 'a negative number is text too: the reports hold none');
  const csv = csvOf({ reportId: 'r', site: { name: 'S' }, period: { since: 'a', until: 'b' }, synthetic: true, measures: [], tooFew: [] });
  assert.equal(csv.split('\r\n').length, 2);
});

test('sign-off: a person drafts and checks a finished period; the figures are frozen; refusals', async () => {
  const { core, run, advance } = await site();
  const input = { siteId: 'site-main', period: 'last-week' };
  const d = await run('ospeli_reporting_report_draft', input, 'ops-manager');
  out('ospeli_reporting_report_draft', d);
  assert.equal((await run('ospeli_reporting_report_get', input, 'coo')).status, 'drafted');
  const c = await run('ospeli_reporting_report_check', { ...input, note: 'Turnaround week checked against the board' }, 'coo');
  out('ospeli_reporting_report_check', c);
  const rep = await run('ospeli_reporting_report_get', input, 'ward-nurse');
  assert.deepEqual([rep.status, rep.checked.byRole, rep.checked.byRoleName, rep.changedSinceCheck], ['checked', 'coo', 'COO', []]);
  assert.equal(rep.checked.values.occupancy, Math.round(rep.measures.find((m) => m.id === 'occupancy').value * 1000) / 1000);
  assert.ok(rep.csv.includes(',COO,'), 'the CSV says which role checked it');
  // The audit entry holds ids, never the note.
  const entry = (await core.auditLog()).filter((a) => a.action === 'reporting.report-checked').at(-1);
  assert.ok(!JSON.stringify(entry).includes('Turnaround week'));
  // Refusals.
  await assert.rejects(run('ospeli_reporting_report_check', input, 'ops-manager'), code('conflict'), 'checked twice with nothing changed');
  await assert.rejects(run('ospeli_reporting_report_draft', input, 'ops-manager'), code('conflict'), 'no draft once checked');
  await assert.rejects(run('ospeli_reporting_report_check', { siteId: 'site-main', period: 'this-week' }, 'coo'), code('conflict'), 'a running period cannot be checked');
  await assert.rejects(run('ospeli_reporting_report_check', input, 'ward-nurse'), code('forbidden'), 'a role outside the list');
  await assert.rejects(run('ospeli_reporting_report_check', { siteId: 'site-nowhere', period: 'last-week' }, 'coo'), (err) => err.code === 'not-found' && !err.message.includes('site-nowhere'), 'a made-up site is not echoed back');
  await assert.rejects(run('ospeli_reporting_report_check', { ...input, period: 'last-year' }, 'coo'), code('invalid-input'));
  await assert.rejects(run('ospeli_reporting_report_check', { ...input, rank: 'first' }, 'coo'), code('invalid-input'), 'an unknown field');
  // A changed figure shows, and the report can be checked again.
  await core.appendEvents([{ type: 'bed.vacated', subject: 'bed-x', at: '2026-11-20T10:00:00.000Z', actorRole: 'bed-manager' }, { type: 'bed.cleaned', subject: 'bed-x', at: '2026-11-20T15:00:00.000Z', actorRole: 'cleaner' }], 'system', 'late entry');
  advance(1);
  const again = await run('ospeli_reporting_report_get', input, 'coo');
  assert.ok(again.changedSinceCheck.includes('bed-turnaround'));
  assert.equal((await run('ospeli_reporting_report_check', input, 'coo')).status, 'done');
  assert.deepEqual(changedSince({ a: 1 }, [{ id: 'a', value: 1 }]), []);
});

test('undo: a person takes back a check, then a draft, each as a new event; nothing is deleted and the figures are recounted', async () => {
  const { core, run, advance } = await site();
  const input = { siteId: 'site-main', period: 'last-week' };
  await assert.rejects(run('ospeli_reporting_report_undo', input, 'coo'), code('conflict'), 'nothing to take back yet');
  await run('ospeli_reporting_report_draft', input, 'ops-manager');
  advance(1);
  await run('ospeli_reporting_report_check', input, 'coo');
  const checked = await run('ospeli_reporting_report_get', input, 'coo');
  const log = async () => (await core.events()).filter((x) => x.type.startsWith('reporting.report-'));
  const before = await log();
  advance(1);
  const u = await run('ospeli_reporting_report_undo', { ...input, reason: 'Checked the wrong week' }, 'coo');
  out('ospeli_reporting_report_undo', u);
  assert.deepEqual([u.status, u.tookBack, u.now], ['done', 'checked', 'drafted']);
  const after = await log();
  assert.deepEqual(after.slice(0, before.length).map((x) => x.seq), before.map((x) => x.seq), 'the draft and the check stay in the log unchanged');
  assert.deepEqual(after.slice(before.length).map((x) => [x.type, x.actorRole, x.data.step]), [['reporting.report-undone', 'coo', 'checked']], 'the undo is a new event');
  const rep = await run('ospeli_reporting_report_get', input, 'ops-manager');
  assert.deepEqual([rep.status, rep.checked, rep.drafted.byRole, rep.mayUndo], ['drafted', null, 'ops-manager', 'drafted']);
  assert.deepEqual(rep.measures.map((m) => m.value), checked.measures.map((m) => m.value), 'the figures are recounted from the log and do not move');
  assert.ok(!rep.csv.includes(',COO,'), 'the CSV no longer says it was checked');
  assert.equal(rep.history.length, 3, 'the report shows every step, the taken-back check too');
  // The audit entry holds ids, never the reason.
  const entry = (await core.auditLog()).filter((a) => a.action === 'reporting.report-undone').at(-1);
  assert.ok(entry && !JSON.stringify(entry).includes('wrong week'));
  // It can be checked again, then the draft too can be taken back after the check is.
  assert.equal((await run('ospeli_reporting_report_check', input, 'coo')).status, 'done');
  assert.equal((await run('ospeli_reporting_report_undo', input, 'ops-manager')).tookBack, 'checked');
  assert.equal((await run('ospeli_reporting_report_undo', input, 'ops-manager')).tookBack, 'drafted');
  assert.equal((await run('ospeli_reporting_report_get', input, 'coo')).status, 'not-started');
  await assert.rejects(run('ospeli_reporting_report_undo', input, 'coo'), code('conflict'), 'nothing left to take back');
  // Refusals: a role outside the list, an agent, a reason with a name; nothing saved.
  await run('ospeli_reporting_report_draft', input, 'ops-manager');
  const n = await core.eventCount();
  await assert.rejects(run('ospeli_reporting_report_undo', input, 'ward-nurse'), code('forbidden'));
  await assert.rejects(run('ospeli_reporting_report_undo', { ...input, reason: 'Done by Dr Smith' }, 'coo'), code('invalid-input'));
  assert.equal(await core.eventCount(), n);
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await run('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, 'coo');
  await run('ospeli_agents_add', { name: 'undo-bot', role: 'coo', wards, days: 30 }, 'coo');
  const m = await core.eventCount();
  await assert.rejects(run('ospeli_reporting_report_undo', input, { type: 'agent', role: 'coo', agent: 'undo-bot' }), code('forbidden'), 'people only: an agent cannot even propose it');
  assert.equal(await core.eventCount(), m);
  assert.equal((await run('ospeli_proposals_list', {}, 'coo')).proposals.filter((p) => p.command === 'ospeli_reporting_report_undo').length, 0, 'no proposal queued');
  assert.equal(commandByName('ospeli_reporting_report_undo').agents, false);
});

test('attack: a note with a name, a phone number or an email is refused and nothing is saved', async () => {
  const { core, run } = await site();
  const n = await core.eventCount();
  for (const note of ['Checked by Dr Smith', 'Call 555-0134-2277 about it', 'send to someone@example.org']) {
    await assert.rejects(run('ospeli_reporting_report_check', { siteId: 'site-main', period: 'last-week', note }, 'coo'), code('invalid-input'), note);
  }
  await assert.rejects(run('ospeli_reporting_report_check', { siteId: 'site-main', period: 'last-week', note: 'x'.repeat(201) }, 'coo'), code('invalid-input'));
  assert.equal(await core.eventCount(), n);
});

test('agents: a draft becomes a proposal a person accepts; an agent can never mark a report checked or switch the guide', async () => {
  const { core, run } = await site();
  const wards = (await core.listEntities('ward')).map((w) => w.id);
  await run('ospeli_agents_set_access', { allowed: true, wards: Object.fromEntries(wards.map((w) => [w, true])) }, 'coo');
  await run('ospeli_agents_add', { name: 'report-bot', role: 'ops-manager', wards, days: 30 }, 'coo');
  const bot = { type: 'agent', role: 'ops-manager', agent: 'report-bot' };
  const input = { siteId: 'site-main', period: 'last-week' };
  const read = await run('ospeli_reporting_measures', { period: 'last-week', format: 'short' }, bot);
  assert.equal(read.measures.length, 8, 'an agent on every ward may read');
  const n = await core.eventCount();
  const p = await run('ospeli_reporting_report_draft', input, bot);
  assert.equal(p.status, 'proposed');
  assert.equal(await core.eventCount(), n, 'nothing written until a person accepts');
  await assert.rejects(run('ospeli_reporting_report_check', input, bot), code('forbidden'), 'people only');
  await assert.rejects(run('ospeli_reporting_guide_set', { on: false }, bot), code('forbidden'), 'people only');
  await assert.rejects(run('ospeli_proposals_accept', { id: p.proposal.id }, 'ward-nurse'), code('forbidden'));
  assert.equal((await run('ospeli_proposals_accept', { id: p.proposal.id }, 'ops-manager')).status, 'accepted');
  assert.equal((await run('ospeli_reporting_report_get', input, 'coo')).status, 'drafted');
  // An agent on one ward only cannot read hospital-wide numbers.
  await run('ospeli_agents_add', { name: 'one-ward-bot', role: 'ops-manager', wards: [wards[0]], days: 30 }, 'coo');
  await assert.rejects(run('ospeli_reporting_measures', {}, { type: 'agent', role: 'ops-manager', agent: 'one-ward-bot' }), code('forbidden'));
});

test('guide: the flag shows with the guide on and disappears with it off; nothing else changes', async () => {
  const { run } = await site();
  const on = await run('ospeli_reporting_report_get', { siteId: 'site-main', period: 'this-week' }, 'ops-manager');
  assert.equal(on.guide.on, true);
  assert.ok(on.guide.rules[0].basis.includes('not a standard'));
  assert.equal((await run('ospeli_reporting_guide_set', { on: false }, 'ops-manager')).on, false);
  await assert.rejects(run('ospeli_reporting_guide_set', { on: false }, 'coo'), code('conflict'));
  await assert.rejects(run('ospeli_reporting_guide_set', { on: true }, 'bed-manager'), code('forbidden'));
  const off = await run('ospeli_reporting_report_get', { siteId: 'site-main', period: 'this-week' }, 'ops-manager');
  assert.deepEqual([off.guide.on, off.guide.suggestions, off.tooFew], [false, [], []]);
  assert.deepEqual(off.measures.map((m) => m.value), on.measures.map((m) => m.value), 'values are the same with the guide off');
  assert.equal((await run('ospeli_reporting_report_draft', { siteId: 'site-main', period: 'last-week' }, 'ops-manager')).status, 'done', 'drafting works with the guide off');
});

test('measures flows, never people: no output field names or ranks a person', async () => {
  const { run } = await site();
  const rep = await run('ospeli_reporting_report_get', { siteId: 'site-main', period: 'last-week' }, 'ops-manager');
  const keys = JSON.stringify(rep).match(/"[a-zA-Z]+":/g).map((k) => k.slice(1, -2).toLowerCase());
  for (const bad of ['staff', 'staffid', 'person', 'rank', 'user', 'userid', 'email', 'phone']) assert.ok(!keys.includes(bad), `no ${bad} field`);
  assert.ok(/never people/.test(rep.notFor));
});

test('#262: the report says whole hospital (title and every CSV row), dates and times in site time, a target says "example" once', async () => {
  const { run } = await site();
  const rep = await run('ospeli_reporting_report_get', { siteId: 'site-main', period: 'last-week' }, 'ops-manager');
  out('ospeli_reporting_report_get', rep);
  assert.match(rep.site.countedFor, /^Example General Hospital, whole hospital/);
  assert.equal(rep.utcOffsetMinutes, OFFSET);
  const lines = rep.csv.trim().split('\r\n');
  assert.match(lines[0], /^Report,Site,Module,Measure,First day \(site time\),Last day \(site time\),Period start,Period end,/);
  for (const l of lines.slice(1)) assert.match(l, /^report-site-main-w-2026-11-16,"Example General Hospital, whole hospital \(all sites\)",[^,]+,[^,]+,16 Nov 2026,22 Nov 2026,/, 'every row: whole hospital, then the site-time days');
  assert.ok(!rep.csv.includes('Main site'));
  assert.equal(siteTimeWords('2026-11-26T18:00:00.000Z', OFFSET), 'Thu 26 Nov 2026, 14:00 site time');
  for (const m of rep.measures) assert.ok((m.targetText.match(/example/gi) || []).length <= 1, `${m.id}: "${m.targetText}"`);
  assert.equal(rep.measures.find((m) => m.id === 'bed-turnaround').targetText, '60 minutes or less: example setting, not a standard; set locally');
});

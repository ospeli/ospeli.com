// Data and audit: export, import and reset this device's data; view and verify the audit trail.
import { h, fmtTime, setKids } from './ui.js';
import { roleById, currentWords } from '../core/model.js';
import { loadSyntheticHospital, currentHour, HOSPITAL_NAME, POLYCLINIC_NAME, EXAMPLES } from '../core/generator.js';
import { commandByName } from '../core/command-registry.js';
import { PRACTICE_REFUSED, couldNotSave } from '../core/core.js';
import { deviceLabelNamesPerson, personalDetailIn } from '../core/processmap.js';
import { KPIS } from '../core/kpi.js';
import { SELF_CHECK_CASES, trailMark, checkTrailMark } from '../core/audit.js';
import { walksCard } from './walk-pool-card.js';
import { weekCard } from './week-pool-card.js';
import { clinicTapsCard } from './clinic-pool-card.js';
import { clinicScope, combinesFiles } from '../core/clinic-pool.js';
import { moduleById } from './registry.js';
import { ownerExport, monthPeriod } from '../core/owner-export.js';
import { lateStartsAt } from '../core/clinic-measures.js';
import { monthChoices, defaultMonth } from '../core/month-report-actions.js';
import { download, saveBackupFile } from '../core/backup-save.js';
import { siteDate } from '../core/site-clock.js';
import { readReminder, setReminder, reminderChangeWords, REMINDER_ACTION } from '../core/backup-age.js';
import { canLock, sealChecked, openText, isLockedFile, passphraseProblem, MIN_PASSPHRASE, NotLockedFileError, DamagedFileError, WrongPassphraseError } from '../core/locked-file.js';
// #452: walks and maps live in the settings store and are not in the JSON export (core exportData); the
// walks file (Walks card, P4) and each map's Download CSV carry them. Every place that says "export
// first" says so too, so a person who follows the app's words does not lose their walks.
export const WALKS_NOT_IN_EXPORT = 'Walks are not in this export; use the walks file or Download CSV.';

// What the pages keep beside the store (an unsaved step name, the ward or vehicle last picked) goes with a
// reset (30 reviews, 25 Dec 2026: a typed step name was still there after it). Kept: the marker of when this
// device was last used, which tells a reset from storage the browser cleared (app.js, issue #87).
export function forgetTyped(store = globalThis.localStorage) {
  try { for (const k of Object.keys(store)) if (k.startsWith('ospeli-') && k !== 'ospeli-device-marker') store.removeItem(k); } catch { /* blocked: nothing was kept */ }
  // The example kept apart from this phone's own data goes too (app.js LOOK_STORE).
  try { globalThis.indexedDB?.deleteDatabase('ospeli-look'); } catch { /* none here */ }
}

const roleName = (id) => (id === 'system' ? 'System' : roleById(id)?.name || id);
// Who acted, in words (issue #17): a person in a role, an agent for a role, or the system.
export function actorLabel(e) {
  const type = e.actorType || (e.actorRole === 'system' ? 'system' : 'human');
  if (type === 'agent') return `Agent ${e.agent} for ${roleName(e.actorRole)}`;
  if (type === 'system' || e.actorRole === 'system') return 'System';
  // On a site server: where the person acted (issue A8). Not a named sign-in.
  const door = e.via === 'app' && e.device ? ` (on ${e.device})` : e.via === 'console' ? ' (at the server)' : '';
  return `Person · ${roleName(e.actorRole)}${door}`;
}
const actorTypeOf = (e) => e.actorType || (e.actorRole === 'system' ? 'system' : 'human');

// Reset, a fresh copy and import also switch agents off (issue #51); say so before the person confirms.
const AGENTS_OFF_TOO = ' AI agents will also be switched off.';
// What an agent read, in words a data-protection lead can scan (issue #65).
const READ_WORDS = {
  ospeli_beds_board: 'the bed board', ospeli_beds_get: 'one bed', ospeli_beds_find_free: 'free beds and the waiting list',
  ospeli_kpi_list: 'the KPI definitions', ospeli_kpi_get: 'a KPI', ospeli_kpi_summary: 'every KPI tile', ospeli_agents_access: 'the agent access settings',
  ospeli_proposals_list: 'its own proposals', ospeli_assets_list: 'the asset list', ospeli_workorders_list: 'the work-order queue',
  ospeli_maps_list: 'the list of process maps', ospeli_maps_get: 'a process map', ospeli_maps_summary: 'the numbers for a process map',
  ospeli_maps_suggest: 'the guide\'s suggestions for a process map', whoami: 'what its key may do',
};
const shortName = (n) => String(n).replace(/\s*\(.*\)$/, '');
function commandWords(name) {
  if (READ_WORDS[name]) return READ_WORDS[name];
  const cmd = commandByName(name);
  // A write command's summary is one short sentence written for a new colleague.
  if (cmd && cmd.kind === 'write') return cmd.summary.split(/(?<=[.!?])\s/)[0].replace(/[.:]$/, '');
  return String(name || 'a command').replace(/^ospeli_/, '').replace(/_/g, ' ');
}
// Where a call pointed: only ids the trail stored as real, turned into the names on screen.
// `places` maps an entity id to { name, parentId }.
function whereWords(command, input, places) {
  const out = [];
  const place = (id) => {
    if (id === '(unknown)') return 'an id that names nothing here';
    const p = places.get(id);
    if (!p) return id;
    const parent = p.type === 'bed' && places.get(p.parentId);
    return currentWords(parent ? `${shortName(parent.name)}, ${p.name}` : shortName(p.name)); // names stored before issue #82 read with today's words
  };
  for (const k of ['wardId', 'locationId', 'bedId', 'assetId']) if (typeof input?.[k] === 'string') out.push(place(input[k]));
  if (command === 'ospeli_kpi_get' && input?.id) out.push(KPIS.find((k) => k.id === input.id)?.name || input.id);
  if (typeof input?.mapId === 'string') out.push(input.mapId);
  if (input?.overdue === true) out.push('overdue only');
  if (input?.state === 'completed') out.push('completed');
  return out.join(', ');
}

// The site server's entries about connected devices and agent keys, in words (docs/SECURITY.md
// rows D1, K1, K3). An entry can come from an imported file, so nothing typed is trusted: a device
// label is shown only in the shape the server accepts and when it does not look like a person's
// name, an address only when it is one, and every reason comes from the fixed lists here.
const DEVICE_SHAPE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{1,30}$/;
const ADDRESS_SHAPE = /^(?:\d{1,3}(?:\.\d{1,3}){3}|[0-9a-f:]{2,39})$/i;
const AGENT_SHAPE = /^[A-Za-z0-9][A-Za-z0-9 ._-]{0,39}$/;
const DEVICE_TURNED_AWAY = {
  'device-unknown': 'a device pass this site never gave out, or a made-up one',
  'device-removed': 'a device that was removed',
  'device-idle': 'a device not used for too long',
};
const DEVICE_WHY = {
  'role-cannot': 'the device\u2019s role cannot do it', 'people-only': 'it is done at the site\u2019s own computer', 'personal-detail': 'the text looked like it held a personal detail',
  'invalid-input': 'what was sent did not fit', 'not-found': 'it named something that is not here', conflict: 'it did not fit how things stood', forbidden: 'not allowed', 'unknown-command': 'no such command',
};
function deviceLabel(e) {
  const d = e.detail && typeof e.detail === 'object' ? e.detail : {};
  const name = typeof d.device === 'string' && DEVICE_SHAPE.test(d.device) && !deviceLabelNamesPerson(d.device) && !personalDetailIn(d.device) ? d.device : null;
  const called = name ? `: ${name}` : '';
  const more = Number.isInteger(d.repeats?.count) && d.repeats.count > 0 ? ` (and ${d.repeats.count} more like it just before)` : '';
  switch (e.action) {
    case 'devices.code-issued': return `Connection code made for a device${called}${roleById(d.role) ? ` (${roleById(d.role).name})` : ''}`;
    case 'devices.connected': return `Device connected${called}`;
    case 'devices.removed': return `Device removed${called}`;
    case 'devices.code-cancelled': return `Connection code cancelled after ${Number.isInteger(d.wrongTries) ? d.wrongTries : 'too many'} wrong tries${called}${typeof d.from === 'string' && ADDRESS_SHAPE.test(d.from) ? `. Last try from ${d.from}` : ''}`;
    case 'agents.key-issued': return `New key made for an agent${typeof d.agent === 'string' && AGENT_SHAPE.test(d.agent) && !deviceLabelNamesPerson(d.agent) && !personalDetailIn(d.agent) ? `: ${d.agent}` : ''}`;
    case 'device.refused': {
      // Repeats counted after the row before and written on their own (#50 item 2): not one more refusal.
      const n = d.flushed && more ? d.repeats.count : 0;
      const since = n ? ` ${n} more ${n === 1 ? 'time' : 'times'} since the row before` : '';
      const tail = n ? '' : more;
      if (DEVICE_TURNED_AWAY[d.reason]) return `Turned away${since}: ${DEVICE_TURNED_AWAY[d.reason]}${called}${tail}`;
      const what = typeof d.command === 'string' && commandByName(d.command) ? commandWords(d.command) : 'a call';
      if (d.reason === 'other-site') return `Refused from a device${since}: ${what}. It came from a page on another site${tail}`;
      const why = DEVICE_WHY[d.reason] || DEVICE_WHY[d.code];
      return `Refused from a device${since}: ${what}${why ? `. Why: ${why}` : ''}${tail}`;
    }
    default: return null;
  }
}

// Audit actions whose detail a person needs to read in the table. The raw action id stays on the
// cell as data-action and title.
export function actionLabel(e, places = new Map()) {
  if (e.action === 'data.exported' && e.detail?.locked === true) return 'Data exported, locked with a passphrase';
  const plain = { 'data.reset': 'Device data cleared', 'data.exported': 'Data exported', 'data.imported': 'Data imported', 'data.synthetic-loaded': 'Fresh copy loaded', 'walks.exported': 'Walks file saved', 'clock.went-back': 'Phone clock went back', 'month.exported': 'Month saved as a spreadsheet file (CSV)', 'code.record-downloaded': 'Patient code\'s record downloaded (CSV)' }[e.action];
  if (plain) return plain;
  // The backup reminder switched on the Data page (panel call 16 Dec 2026).
  if (e.action === REMINDER_ACTION) return e.detail?.on === false ? 'Backup reminder turned off' : 'Backup reminder turned on';
  // A walks file added (#327): counts only, read as numbers so nothing typed in a file is shown.
  if (e.action === 'walks.imported') { const d = e.detail || {}; return `Walks file added: ${Number(d.added) || 0} new, ${Number(d.already) || 0} already here`; }
  // A clinic taps file saved or added (#398): counts only, read as numbers.
  if (e.action === 'clinic.taps-saved') return `Clinic taps file saved: ${Number(e.detail?.taps) || 0} taps`;
  if (e.action === 'clinic.taps-added') { const d = e.detail || {}; return `Clinic taps file added: ${Number(d.added) || 0} new, ${Number(d.already) || 0} already here`; }
  const d = e.detail || {};
  if (e.action === 'agent.read' && d.command) {
    const where = whereWords(d.command, d.input, places);
    return `Read ${commandWords(d.command)}${where ? `: ${where}` : ''}${d.outcome ? ` (failed: ${d.outcome})` : ''}`;
  }
  // An agent's reads in one interval, rolled up by the site server (ospeli/ospeli#81 point 2).
  if (e.action === 'agent.reads' && Number.isInteger(d.count) && d.commands && typeof d.commands === 'object') {
    const time = (at) => String(at || '').slice(11, 16);
    const what = Object.entries(d.commands).map(([c, k]) => `${commandWords(c)} (${Number(k) || 0})`).join(', ');
    const units = Array.isArray(d.unitsSeen) ? d.unitsSeen.map((id) => whereWords('', { wardId: id }, places)).join(', ') : '';
    return `${d.count} ${d.count === 1 ? 'read' : 'reads'}, ${time(d.from)} to ${time(d.to)}: ${what}${units ? `. Units: ${units}` : ''}`;
  }
  if (e.action === 'agent.refused' && d.command) {
    // Repeats counted after the row before and written on their own (#50 item 2): not one more refusal.
    if (d.flushed && Number.isInteger(d.repeats?.count) && d.repeats.count > 0) {
      return `Refused ${d.repeats.count} more ${d.repeats.count === 1 ? 'time' : 'times'} since the row before: ${d.command === '(unknown)' ? 'a command that does not exist' : commandWords(d.command)}. ${String(d.why || d.code || '').slice(0, 200)}`;
    }
    const more = d.repeats?.count ? ` (and ${d.repeats.count} more like it just before)` : '';
    return `Refused: ${d.command === '(unknown)' ? 'a command that does not exist' : commandWords(d.command)}. ${String(d.why || d.code || '').slice(0, 200)}${more}`;
  }
  if (e.action === 'agent.proposed' && d.command) {
    const where = whereWords(d.command, d.input, places);
    return `Proposed: ${commandWords(d.command)}${where ? ` (${where})` : ''}`;
  }
  const dev = deviceLabel(e);
  if (dev) return dev;
  if (e.action !== 'agents.access-cleared' || !e.detail?.was) return e.action;
  const w = e.detail.was; const n = (c, word) => `${c} ${word}${c === 1 ? '' : 's'}`;
  return `Agents switched off by ${e.detail.by} (was ${w.dial === 'advise' ? 'Advise' : 'Off'}, ${n(w.wards, 'ward')}, ${n(w.agents, 'agent')})`;
}

const NEEDS_HTTPS = 'The browser offers its encryption only when the page is opened over https or on this computer itself.';

// The recovery sheet for a locked export (#93, hardening plan item 2): what a site needs to get
// back into the copy, to print and keep apart from the file. Built from the file's name, when it
// was made and its trail mark, each only in the shape Ospeli itself writes. The passphrase is not
// an input: it is a line to write by hand, so the sheet cannot carry it to the page, the printer
// queue or a saved PDF.
const SHEET_FILE = /^ospeli-export-\d{4}-\d\d-\d\d\.ospeli-locked$/;
const SHEET_MARK = /^\d{1,9} [0-9a-f]{4}(?:-[0-9a-f]{4}){4}$/;
export function recoverySheet({ fileName, madeAt, mark } = {}) {
  const at = typeof madeAt === 'string' && /^\d{4}-\d\d-\d\dT[\d:.]+Z$/.test(madeAt) && !Number.isNaN(Date.parse(madeAt)) ? new Date(madeAt) : null;
  const when = at ? siteDate(at, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : null;
  const hasMark = typeof mark === 'string' && SHEET_MARK.test(mark);
  return {
    title: 'Recovery sheet for a locked Ospeli export',
    facts: [
      { label: 'File', value: typeof fileName === 'string' && SHEET_FILE.test(fileName) ? fileName : 'the locked export file' },
      ...(when ? [{ label: 'Made', value: when }] : []),
      { label: 'Checked', value: 'when it was made, the file opened with the passphrase that was typed' },
      ...(hasMark ? [{ label: 'Trail mark when it was made', value: mark }] : []),
    ],
    write: [
      { label: 'Passphrase', note: 'Write it here by hand. Ospeli does not print it or keep it.' },
      { label: 'Where the file is kept', note: 'For example: the USB stick in the office safe.' },
    ],
    steps: [
      'Open Ospeli on any device and go to Data.',
      'Under Import, choose the file named above.',
      'Type the passphrase when Ospeli asks for it.',
      'Importing replaces the data on that device with this copy.',
    ],
    warnings: [
      'Keep this sheet locked away, and not with the file. Anyone who has both can read the data.',
      'If the passphrase is lost, nobody can open the file, and Ospeli cannot reset it.',
      ...(hasMark ? ['The trail mark is the one on the Data page under "Keep a trail mark". On the device the copy came from, "Check this mark" says whether the audit trail up to this export is still the same.'] : []),
    ],
  };
}
// Print the sheet alone: a copy of it goes at the top of the page for the print, and comes away after.
function printSheet(sheetEl) {
  const done = () => { document.documentElement.classList.remove('print-recovery'); document.querySelectorAll('.print-sheet-root').forEach((x) => x.remove()); };
  done();
  const root = h('div', { class: 'print-sheet-root' });
  root.append(sheetEl.cloneNode(true));
  document.body.append(root);
  document.documentElement.classList.add('print-recovery');
  for (const ev of ['afterprint', 'hashchange', 'pagehide']) window.addEventListener(ev, done, { once: true });
  window.print();
}
function sheetElement(s) {
  return h('div', { class: 'recovery-sheet', 'data-test': 'recovery-sheet' },
    h('h3', {}, s.title),
    h('dl', {}, ...s.facts.flatMap((f) => [h('dt', {}, f.label), h('dd', {}, f.value)])),
    ...s.write.map((w) => h('div', { class: 'rs-write' }, h('b', {}, w.label), h('span', { class: 'rs-line', 'aria-hidden': 'true' }), h('small', {}, w.note))),
    h('h4', {}, 'To open the file'),
    h('ol', {}, ...s.steps.map((x) => h('li', {}, x))),
    ...s.warnings.map((x) => h('p', { class: 'rs-warn' }, x)));
}



// What a checked trail mark says (issue #73). Each line says what was compared and no more.
const nEntries = (n) => `${n} ${n === 1 ? 'entry' : 'entries'}`;
const MARK_WORDS = {
  unreadable: () => 'That is not a trail mark. A mark is an entry number and five groups of four characters, for example 12 a1b2-c3d4-e5f6-a7b8-c9d0.',
  broken: (r) => `The trail fails its own check at entry ${r.at}, so the mark was not compared.`,
  removed: (r) => `Not the same. The mark was taken at entry ${r.seq}, and the trail on this device now has ${nEntries(r.entries)}: entries were removed, or the history was replaced by a reset or an import.`,
  changed: (r) => `Not the same. Entry ${r.seq} is not the entry this mark was taken from: the trail was changed at or before entry ${r.seq}, the history was replaced by a reset or an import, or the mark was copied wrongly (check each character).`,
  same: (r) => `The same. Entries 1 to ${r.seq} are the ones that were there when this mark was taken. ${r.since ? `${nEntries(r.since)} added since.` : 'Nothing added since.'} This says nothing about the event log.`,
};

// What an import's note says about the file's event log (issue #71, built on #283). Only events
// covered by the check code the file's own export recorded were checked; the rest may have been
// changed. Said in the lasting note beside the pill, so it is still there after a reload.
const nEvents = (n) => `${n} ${n === 1 ? 'event' : 'events'}`;
export function eventsCheckedWords(r) {
  if (!r || r.by !== 'import' || !Number.isInteger(r.events) || !Number.isInteger(r.eventsChecked)) return '';
  const { events: all, eventsChecked: ok } = r;
  if (!all) return '';
  if (ok >= all) return `All ${nEvents(all)} in the file matched the check code its export recorded. `;
  if (!ok) return `None of the ${nEvents(all)} in the file could be checked: the file has no check code from an export (an older export, or its export entry was taken off). They may have been changed. `;
  return `The first ${ok} of the ${nEvents(all)} in the file matched the check code its export recorded. The ${nEvents(all - ok)} after it ${all - ok === 1 ? 'was' : 'were'} not checked and may have been changed. `;
}

export async function render(el, ctx) {
  const { core } = ctx;
  const status = h('p', { class: 'meta import-status', 'data-test': 'import-status', role: 'status' });
  const chain = h('span', { class: 'pill', 'data-test': 'audit-status' }, 'Checking…');
  const chainNote = h('p', { class: 'audit-note', 'data-test': 'audit-note', role: 'status' });
  const tbody = h('tbody');
  // A trail mark (issue #73): shown here to be written down off this device, and checked here
  // later. Nothing is stored or sent; what is typed is read as a mark or not at all.
  const markNow = h('p', { class: 'trail-mark-now', 'data-test': 'trail-mark' });
  const markTyped = h('input', { type: 'text', id: 'trail-mark-typed', autocomplete: 'off', autocapitalize: 'off', spellcheck: 'false', maxlength: '60', 'data-test': 'trail-mark-typed' });
  const markResult = h('p', { class: 'audit-note', role: 'status', 'data-test': 'trail-mark-result' });
  const markForm = h('form', { class: 'trail-mark-form', onsubmit: async (e) => {
    e.preventDefault();
    const res = await checkTrailMark(await core.auditLog(), markTyped.value);
    markResult.dataset.result = res.result;
    markResult.textContent = MARK_WORDS[res.result](res);
  } },
  h('label', { for: 'trail-mark-typed' }, 'A mark you kept'), markTyped,
  h('button', { class: 'btn btn-ghost', type: 'submit', 'data-test': 'trail-mark-check' }, 'Check this mark'));
  const actorFilter = h('select', { id: 'audit-actor', 'data-test': 'audit-actor' },
    [['all', 'Everyone'], ['human', 'People'], ['agent', 'Agents'], ['system', 'System']].map(([v, t]) => new Option(t, v)));
  actorFilter.addEventListener('change', () => refresh());

  async function refresh() {
    const [log, entities] = await Promise.all([core.auditLog(), core.listEntities()]);
    const places = new Map(entities.map((x) => [x.id, x]));
    // The owner's month (P24 with P19): the report's calendar month, named on the card and linked.
    // #403: a month chosen here; by default the report's own (defaultMonth). A choice made stays.
    const off = entities.find((x) => x.type === 'site' && x.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
    const was = monthPick.value;
    const choices = monthChoices(core.now(), off, 12);
    monthPick.replaceChildren(...choices.map((c) => new Option(c.label, c.month)));
    monthPick.value = choices.some((c) => c.month === was) ? was : defaultMonth(core.now(), off);
    showMonth();
    // The pill says what the self-check proves and no more (issue #79). Green only for a trail
    // that passed and was never replaced on this device; an empty or replaced trail stays neutral.
    const res = await core.auditCheck();
    const n = `${res.entries} ${res.entries === 1 ? 'entry' : 'entries'}`;
    const NO_COPY = 'No outside copy to compare with yet.';
    if (!res.ok) {
      chain.className = 'pill pill-bad';
      chain.textContent = `Broken at entry ${res.at}`;
      chainNote.textContent = 'The self-check found an entry that does not match its check code.';
    } else if (res.replaced) {
      chain.className = 'pill';
      chain.textContent = `History replaced on ${siteDate(res.replaced.at, { day: 'numeric', month: 'short', year: 'numeric' })}`;
      chainNote.textContent = `The earlier history on this device was replaced ${res.replaced.by === 'storage-cleared' ? 'after the browser cleared this device\'s storage. Nobody chose it' : res.replaced.by === 'import' ? 'by an import' : 'by a reset or a fresh copy'}. ${eventsCheckedWords(res.replaced)}${res.entries ? `Self-check passed on the ${n} here now. ` : ''}${NO_COPY}`;
    } else if (!res.entries) {
      chain.className = 'pill';
      chain.textContent = 'No entries yet';
      chainNote.textContent = 'Nothing to check yet.';
    } else {
      chain.className = 'pill pill-ok';
      chain.textContent = `Self-check passed: ${n}`;
      chainNote.textContent = NO_COPY;
    }
    const mark = res.ok ? trailMark(log) : null;
    markNow.textContent = mark ? `The mark for now: ${mark}` : res.ok ? 'No entries yet, so there is no mark to keep.' : 'The trail fails its own check, so there is no mark to keep.';
    await drawReminder();
    const exported = log.filter((e) => e.action === 'data.exported').at(-1);
    if (!exported) {
      lastExport.textContent = 'This data has not been exported yet.';
      lastExport.dataset.old = 'false';
    } else {
      const days = Math.floor((Date.parse(core.now()) - Date.parse(exported.at)) / 864e5);
      const when = siteDate(exported.at, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
      lastExport.dataset.old = String(days >= NUDGE_DAYS);
      lastExport.textContent = days >= NUDGE_DAYS ? `Last export: ${when}, ${days} days ago. Export a new backup.` : `Last export: ${when}.`;
    }
    const want = actorFilter.value;
    const recent = log.filter((e) => want === 'all' || actorTypeOf(e) === want).slice(-50).reverse();
    tbody.replaceChildren(...(recent.length ? recent.map((e) => h('tr', {},
      h('td', {}, e.seq),
      h('td', {}, fmtTime(e.at)),
      h('td', { 'data-actor-type': actorTypeOf(e) }, actorLabel(e)),
      h('td', { 'data-action': e.action, title: e.action }, actionLabel(e, places), e.target ? ` · ${e.target}` : ''),
      h('td', { class: 'col-hash' }, h('code', { title: e.hash }, e.hash.slice(0, 12))))) : [h('tr', {}, h('td', { colspan: 5 }, want === 'all' ? 'No entries yet.' : 'No entries by this kind of actor.'))]));
  }

  // Import. A plain export is checked and loaded as before. A locked export (#93) asks for its
  // passphrase first; the passphrase is used once and never kept, and a file that does not open
  // changes nothing.
  const NOT_EXPORT = 'Import refused. Nothing was changed. This is not an Ospeli export file.';
  async function importText(text) {
    if (core.practice) { status.textContent = `Import refused. Nothing was changed. ${PRACTICE_REFUSED}`; return; } // #343
    // A file that is not an export is told in plain words, never with the parser's own message (#150).
    let data;
    try { data = JSON.parse(text); } catch { status.textContent = NOT_EXPORT; return; }
    if (!data || typeof data !== 'object' || Array.isArray(data) || !Array.isArray(data.entities) || !Array.isArray(data.events)) { status.textContent = NOT_EXPORT; return; }
    replaceBox.hidden = true; replaceBox.replaceChildren();
    const errs = await core.validateImport(data);
    if (errs.length) {
      // A site's own backup on a phone holding the example (#406): the person may choose to put the
      // backup in place of the example. Every other check has already passed; nothing else is offered.
      if (Object.hasOwn(data, 'ownSetup')) {
        const own = await import('../core/own-backup.js');
        if (errs[0] === own.OWN_ON_EXAMPLE) { offerReplace(data, own); return; }
      }
      status.textContent = `Import refused. Nothing was changed. ${errs[0]}`;
      return;
    }
    const agentsOn = await core.agentAccessInUse();
    if (!confirm(`Replace all data on this device with ${data.entities.length} records and ${data.events.length} events from this file?${agentsOn ? AGENTS_OFF_TOO : ''}`)) return;
    await finishImport(data, agentsOn);
  }
  async function finishImport(data, agentsOn, options) {
    const res = await core.importData(data, ctx.role, options);
    await refresh(); // the trail and its pill first, so "Imported" is never shown beside the old state
    const own = Object.hasOwn(data, 'ownSetup') ? ' Your site\'s own set-up is back.' : '';
    status.textContent = `Imported ${res.entities} records and ${res.events} events.${own}${agentsOn ? ' Agents are off.' : ''}`;
    ctx.toast(agentsOn ? 'Import complete. Agents are off.' : 'Import complete');
  }
  // The plain choice (#406): the example stays unless the person taps Replace. The file was read and
  // checked once; tapping Replace imports that same file, checked again by the import itself.
  const replaceBox = h('div', { class: 'replace-example', hidden: true, 'data-test': 'import-replace-box' });
  async function offerReplace(data, own) {
    const agentsOn = await core.agentAccessInUse();
    status.textContent = own.OWN_ON_EXAMPLE;
    const keep = h('button', { class: 'btn btn-ghost', type: 'button', 'data-test': 'import-keep-example', onclick: () => {
      replaceBox.hidden = true; replaceBox.replaceChildren();
      status.textContent = 'The example was kept. Nothing was changed.';
    } }, 'Keep the example');
    const go = h('button', { class: 'btn', type: 'button', 'data-test': 'import-replace-example', onclick: async () => {
      if (core.practice) { status.textContent = `Import refused. Nothing was changed. ${PRACTICE_REFUSED}`; return; }
      go.disabled = true; keep.disabled = true;
      try {
        await finishImport(data, agentsOn, { replaceExample: true });
        replaceBox.hidden = true; replaceBox.replaceChildren();
      } catch (err) {
        replaceBox.hidden = true; replaceBox.replaceChildren();
        status.textContent = `Import refused. Nothing was changed. ${String(err?.message || '').replace(/^import refused: /, '')}`;
      }
    } }, own.OWN_REPLACE_WORDS);
    replaceBox.replaceChildren(
      h('p', {}, `If this phone takes the place of a lost or broken one, put your site's backup here instead. The example's made-up data is removed from this phone. ${data.entities.length} records and ${data.events.length} events come from the file.${agentsOn ? AGENTS_OFF_TOO : ''}`),
      h('div', { class: 'actions' }, go, keep));
    replaceBox.hidden = false;
    go.focus();
  }
  let lockedBytes = null; // a locked file waiting for its passphrase; dropped as soon as it is used
  const openPass = h('input', { type: 'password', id: 'import-passphrase', autocomplete: 'off', 'data-test': 'import-passphrase' });
  const openBtn = h('button', { class: 'btn', type: 'submit', 'data-test': 'import-open' }, 'Open and check');
  const openForm = h('form', { class: 'locked-form', hidden: true, 'data-test': 'import-locked-form', onsubmit: async (ev) => {
    ev.preventDefault();
    if (!lockedBytes) return;
    openBtn.disabled = true;
    status.textContent = 'Opening…';
    try {
      const text = await openText(lockedBytes, openPass.value);
      openPass.value = ''; lockedBytes = null; openForm.hidden = true;
      status.textContent = '';
      await importText(text);
    } catch (err) {
      openPass.value = '';
      if (err instanceof WrongPassphraseError) status.textContent = 'That passphrase does not open this file. Nothing was changed. Check it and try again.';
      else {
        lockedBytes = null; openForm.hidden = true;
        status.textContent = err instanceof DamagedFileError ? 'This locked file is damaged or was cut short, so it cannot be opened. Nothing was changed. Use another copy.'
          : `Import refused. Nothing was changed. ${err.message}`;
      }
    } finally { openBtn.disabled = false; }
  } },
  h('label', { for: 'import-passphrase' }, 'This file is locked. Passphrase'), openPass,
  h('div', { class: 'actions' }, openBtn));
  const file = h('input', { type: 'file', accept: 'application/json,.json,.ospeli-locked', id: 'import-file', class: 'sr-only', tabindex: '-1', 'aria-hidden': 'true', hidden: true }); // reached through the button below (#216 point 8); hidden, so no 1 px control is left on the page (design audit 4 Dec)
  file.addEventListener('change', async () => {
    const f = file.files[0];
    file.value = '';
    if (!f) return;
    lockedBytes = null; openForm.hidden = true; openPass.value = '';
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      if (isLockedFile(bytes)) {
        if (!canLock()) { status.textContent = `Import refused. Nothing was changed. ${NEEDS_HTTPS}`; return; }
        lockedBytes = bytes; openForm.hidden = false;
        status.textContent = 'This file is locked with a passphrase.';
        openPass.focus();
        return;
      }
      await importText(new TextDecoder().decode(bytes));
    } catch (err) {
      status.textContent = `Import refused. Nothing was changed. ${err instanceof NotLockedFileError ? 'This is not an Ospeli export.' : err.message}`;
    }
  });

  // When this data was last exported, read from the audit trail (issue #87): an export is the
  // only backup of a stand-alone device, so the page says how old it is.
  const lastExport = h('p', { class: 'last-export', 'data-test': 'last-export', 'data-old': 'false' }, '');
  const NUDGE_DAYS = 7;
  // Whether the browser agreed to keep this device's data (#399). The app asks it on every open, the
  // first included (app.js, #87); this says its answer in plain words. Without it the browser may
  // clear the data when the phone runs short of space, so the export at close is the backup.
  const storageKept = h('p', { class: 'last-export storage-kept', 'data-test': 'storage-kept', 'data-kept': 'asking' }, 'Asking the browser whether it keeps this data…');
  // A browser that blocks storage keeps nothing at all (the page's first line says so): no line here
  // about whether the browser keeps the data, which would say otherwise (reliability lane, 28 Dec).
  if (ctx.storage !== 'indexeddb') storageKept.hidden = true;
  else Promise.resolve().then(() => navigator.storage?.persisted?.()).catch(() => null).then((kept) => {
    storageKept.dataset.kept = kept === true ? 'true' : kept === false ? 'false' : 'unknown';
    storageKept.textContent = kept === true
      ? 'Kept on this device: the browser has agreed to keep Ospeli\'s data, so it will not clear it to free space. The files you save are the only copies off this device.'
      : kept === false
        ? 'The browser has not agreed to keep Ospeli\'s data: it may clear it if the device runs short of space. Export a copy at the close of each clinic day.'
        : 'This browser does not say whether it keeps Ospeli\'s data. Export a copy at the close of each clinic day.';
  });
  // The backup reminder (panel call 16 Dec 2026, docs/decisions/2026-12-16-panel-pilot1-gate-calls.md
  // item 1): on by default once the site's own set-up has finished, on a phone with no site server. It
  // shows "Last backup of this phone" on Now and the handover, and "Save today's backup" when a clinic is
  // finished. Switched off or on here; each switch is kept in the audit trail with the role and the time.
  // A reminder only: nothing is saved without a tap.
  const reminderBox = h('div', { class: 'backup-reminder', hidden: true, 'data-test': 'backup-reminder' });
  async function drawReminder() {
    const r = ctx.storage === 'site' ? null : await readReminder(core).catch(() => null);
    if (!r?.own) { reminderBox.hidden = true; reminderBox.replaceChildren(); return; }
    reminderBox.hidden = false;
    reminderBox.dataset.on = String(r.on);
    const flip = h('button', { class: 'btn btn-ghost', type: 'button', 'data-test': 'backup-reminder-switch', 'aria-pressed': String(r.on), onclick: async () => {
      flip.disabled = true;
      try {
        await setReminder(core, ctx.role, !r.on);
        ctx.toast(`Backup reminder turned ${r.on ? 'off' : 'on'}`);
      } finally { await refresh(); }
    } }, r.on ? 'Turn the reminder off' : 'Turn the reminder on');
    // setKids, not replaceChildren: a reminder never switched has no "changed" line, and a null
    // there showed as the word "null" (site faults, 28 Dec).
    setKids(reminderBox,
      h('h3', {}, 'Backup reminder'),
      h('p', { 'data-test': 'backup-reminder-state' }, r.on
        ? 'On. This phone shows when it was last backed up, and offers "Save today\'s backup" when a clinic is finished. Nothing is saved without a tap.'
        : 'Off. This phone does not remind you to save a backup. Export a copy above at the close of each clinic day.'),
      r.changed ? h('p', { class: 'meta', 'data-test': 'backup-reminder-changed' }, reminderChangeWords(r.changed, roleName(r.changed.byRole), Date.parse(core.now()))) : null,
      h('div', { class: 'actions' }, flip));
  }
  // Practice mode (ospeli/ospeli#343): export, import and reset wait until practice ends.
  const practising = () => { if (!core.practice) return false; ctx.toast(PRACTICE_REFUSED); return true; };
  const exportBtn = h('button', { class: 'btn', type: 'button', onclick: async () => {
    if (practising()) return;
    // The same file as the clinic day's "Save today's backup" (core/backup-save.js), and the same words
    // when the phone's storage refuses to record it (reliability lane, 28 Dec: it said nothing).
    try { if (!(await saveBackupFile(ctx))) return; } catch (err) { ctx.toast(`The export was not saved. ${couldNotSave(err)}`); return; } // never the browser's words (night list 2 item 3)
    ctx.toast('Export downloaded');
    await refresh();
  } }, 'Export JSON');

  // A locked export (#93): the same file, sealed with a passphrase the person chooses. It is
  // opened again and compared before it is handed over, so a file that cannot be opened is never
  // saved. The passphrase is not stored, recorded or shown, and Ospeli cannot reset it.
  const lockStatus = h('p', { class: 'meta', 'data-test': 'lock-status', role: 'status' });
  const pass1 = h('input', { type: 'password', id: 'lock-pass-1', autocomplete: 'new-password', 'data-test': 'lock-pass-1' });
  const pass2 = h('input', { type: 'password', id: 'lock-pass-2', autocomplete: 'new-password', 'data-test': 'lock-pass-2' });
  const lockSave = h('button', { class: 'btn', type: 'submit', 'data-test': 'lock-save' }, 'Save locked export');
  const sheetBox = h('div', { class: 'recovery-box', hidden: true, 'data-test': 'recovery-box' });
  const lockForm = h('form', { class: 'locked-form', hidden: true, 'data-test': 'lock-form', onsubmit: async (ev) => {
    ev.preventDefault();
    if (core.practice) { lockStatus.textContent = PRACTICE_REFUSED; return; }
    const problem = passphraseProblem(pass1.value);
    if (problem) { lockStatus.textContent = problem; return; }
    if (pass1.value !== pass2.value) { lockStatus.textContent = 'The two do not match. Nothing was saved.'; return; }
    lockSave.disabled = true;
    lockStatus.textContent = 'Locking and checking the file…';
    sheetBox.hidden = true; sheetBox.replaceChildren();
    try {
      // Record the export first, so the file carries its own audit entry (as a plain export does).
      await core.recordExport(ctx.role, { locked: true });
      const data = await core.exportData();
      const bytes = await sealChecked(JSON.stringify(data), pass1.value);
      download(`ospeli-export-${data.exportedAt.slice(0, 10)}.ospeli-locked`, bytes, 'application/octet-stream');
      lockStatus.textContent = 'Saved and checked: the file opens with your passphrase. Keep the passphrase somewhere safe, apart from the file. Without it nobody can open this file, and Ospeli cannot reset it.';
      lockForm.hidden = true; lockBtn.setAttribute('aria-expanded', 'false');
      ctx.toast('Locked export downloaded');
      await refresh();
      // The way back in, offered at the moment the passphrase is set (the passphrase is not on it).
      const sheet = sheetElement(recoverySheet({ fileName: `ospeli-export-${data.exportedAt.slice(0, 10)}.ospeli-locked`, madeAt: data.exportedAt, mark: trailMark(data.audit) }));
      sheetBox.replaceChildren(
        h('p', { class: 'meta' }, 'Print a recovery sheet now, write the passphrase on it by hand, and keep it locked away, apart from the file. This sheet is shown once: it is gone when you leave this page.'),
        h('div', { class: 'actions' }, h('button', { class: 'btn', type: 'button', 'data-test': 'recovery-print', onclick: () => printSheet(sheet) }, 'Print recovery sheet')),
        sheet);
      sheetBox.hidden = false;
    } catch (err) {
      lockStatus.textContent = err.code === 'check-failed' ? err.message : `The locked export could not be made. Nothing was saved. ${err.message}`;
    } finally { pass1.value = ''; pass2.value = ''; lockSave.disabled = false; }
  } },
  h('p', { class: 'meta' }, `Choose a passphrase of at least ${MIN_PASSPHRASE} characters. Four or five unrelated words work well. Ospeli does not keep it and cannot reset it: if it is lost, this file cannot be opened.`),
  h('label', { for: 'lock-pass-1' }, 'Passphrase'), pass1,
  h('label', { for: 'lock-pass-2' }, 'The same passphrase again'), pass2,
  h('div', { class: 'actions' }, lockSave));
  const lockBtn = h('button', { class: 'btn btn-ghost', type: 'button', 'data-test': 'lock-open', 'aria-expanded': 'false', onclick: () => { lockForm.hidden = !lockForm.hidden; lockBtn.setAttribute('aria-expanded', String(!lockForm.hidden)); lockStatus.textContent = ''; if (!lockForm.hidden) pass1.focus(); } }, 'Export with a passphrase…');
  const lockNote = h('p', { class: 'meta', 'data-test': 'lock-note' }, canLock()
    ? 'An export with a passphrase is locked: the file cannot be read without it. The copy this browser keeps on the device is not locked; that relies on the device\'s own lock.'
    : `An export with a passphrase is not offered on this page. ${NEEDS_HTTPS}`);

  // Export for the owner (pilot pack P24, ospeli/ospeli#361): the month's walks, clinic measures and
  // actions as one CSV file, made here and kept on this device (core/owner-export.js). The month is
  // the one-page report's (P19): the same calendar month, and the link opens that report for it.
  const monthStatus = h('p', { class: 'meta', role: 'status', 'data-test': 'month-status' });
  const monthWhich = h('strong', { 'data-test': 'month-which' }, 'this month');
  // #403: the month is chosen (the report's month by default), and the file and the report link follow it.
  const monthPick = h('select', { id: 'month-pick', 'data-test': 'month-pick', onchange: () => { monthStatus.textContent = ''; showMonth(); } });
  const showMonth = () => {
    const o = monthPick.selectedOptions[0];
    if (!o) return;
    monthWhich.textContent = o.textContent;
    if (reportLink) reportLink.setAttribute('href', `#/month-report?month=${o.value}`);
  };
  const monthBtn = h('button', { class: 'btn', type: 'button', 'data-test': 'month-csv', onclick: async () => {
    if (practising()) return;
    monthBtn.disabled = true;
    try {
      const [events, entities, maps, gen] = await Promise.all([core.events(), core.listEntities(), core.getMeta('process-maps', null), core.getMeta('generator', null)]);
      // What "Both sites" is counted from on this phone (#398): a phone on its own says so in the file.
      const off = entities.find((x) => x.type === 'site' && x.utcOffsetMinutes != null)?.utcOffsetMinutes ?? 0;
      const mp = monthPeriod(core.now(), off, monthPick.value || null);
      const scope = clinicScope({ events, entities, example: !!gen, from: mp.from, to: mp.to, combines: combinesFiles(ctx.role) });
      const res = ownerExport({ events, entities, maps: maps?.maps || [], now: core.now(), month: monthPick.value || null, scope, lateStarts: await lateStartsAt(core) });
      download(res.fileName, res.text, 'text/csv;charset=utf-8');
      await core.record(ctx.role, 'month.exported', null, { from: res.period.fromDay, to: res.period.toDay, walks: res.walks, actions: res.actions });
      monthStatus.textContent = `Saved on this device: ${res.period.label}, ${res.period.fromDay} to ${res.period.toDay}, ${res.walks} ${res.walks === 1 ? 'walk' : 'walks'}, ${res.actions} ${res.actions === 1 ? 'action' : 'actions'}. Nothing was sent anywhere.`;
      ctx.toast('Month saved');
      await refresh();
    } finally { monthBtn.disabled = false; }
  } }, 'Save the month (CSV)');
  const reportLink = moduleById('month-report')?.load
    ? h('a', { class: 'btn btn-ghost', href: '#/month-report', 'data-test': 'month-report-link' }, 'Print the one-page report (PDF)') : null;
  const monthCard = h('div', { class: 'card', 'data-test': 'month-export' },
    h('h2', {}, 'The month for the owner'),
    h('p', {}, 'One spreadsheet file of ', monthWhich, ', the same month and figures as the one-page report: its longest wait, before and after the change, patients seen and left before being seen for each site and both sites, then the walks and the actions. It opens in Excel, LibreOffice or Google Sheets.'),
    h('div', { class: 'month-pick' }, h('label', { for: 'month-pick' }, 'Month'), monthPick),
    h('div', { class: 'actions' }, monthBtn, reportLink),
    monthStatus);

  const resetBtn = h('button', { class: 'btn btn-danger', type: 'button', onclick: async () => {
    if (practising()) return;
    const agentsOn = await core.agentAccessInUse();
    if (!confirm(`Delete all Ospeli data on this device?${agentsOn ? AGENTS_OFF_TOO : ''} Export first if you want to keep your data. ${WALKS_NOT_IN_EXPORT}`)) return;
    await core.reset(ctx.role);
    forgetTyped();
    await core.record(ctx.role, 'data.reset');
    genLine?.remove(); // nothing is loaded now (issue #7)
    ctx.toast(agentsOn ? 'Device data cleared. Agents are off.' : 'Device data cleared');
    await refresh();
  } }, 'Reset device data');

  const gen = await core.getMeta('generator');
  const genLine = gen ? h('p', { class: 'meta', 'data-test': 'generator-meta' }, `Seed ${gen.seed}, data up to ${fmtTime(gen.end)}.`) : null;
  // Load an example site in place of everything on this device: the polyclinic (a new phone's, #324) or the hospital.
  const loader = (example, label, test) => {
    const name = EXAMPLES[example].name;
    const btn = h('button', { class: 'btn btn-ghost', type: 'button', 'data-test': test, onclick: async () => {
      if (practising()) return;
      const agentsOn = await core.agentAccessInUse();
      if (!confirm(`Replace all data on this device with a fresh ${name}?${agentsOn ? AGENTS_OFF_TOO : ''} Export first if you want to keep your data. ${WALKS_NOT_IN_EXPORT}`)) return;
      btn.disabled = true;
      await core.reset(ctx.role);
      forgetTyped();
      const res = await loadSyntheticHospital(core, { end: currentHour(), example });
      await core.record(ctx.role, 'data.synthetic-loaded', null, { seed: res.meta.seed, end: res.meta.end, ...(res.meta.example ? { example: res.meta.example } : {}) });
      ctx.toast(`${name} loaded`);
      location.reload();
    } }, label);
    return btn;
  };
  const polyLoaded = gen?.example === 'polyclinic';
  // The loaded example's button reloads it; the other's names the site it loads.
  const reloadBtn = loader('hospital', polyLoaded ? `Load ${HOSPITAL_NAME}` : 'Load a fresh copy', 'load-hospital');
  const polyBtn = loader('polyclinic', polyLoaded ? 'Load a fresh copy' : `Load ${POLYCLINIC_NAME}`, 'load-polyclinic');

  // A device connected to its site's server keeps a copy it cannot change: export, import and
  // reset belong to the server, so they are not offered here.
  const onSite = ctx.storage === 'site';
  if (onSite) {
    el.append(
      h('div', { class: 'page-head' },
        h('div', {},
          h('p', { class: 'eyebrow' }, 'Data and audit'),
          h('h1', {}, 'Your data stays on your site'),
          h('p', {}, 'This device shows the information kept on your site\'s own computer. Every change you make is saved there. With no connection you see the last information this device had, and changes are refused.'))),
      h('div', { class: 'card', 'data-test': 'site-device-card' },
        h('h2', {}, 'This device'),
        h('p', {}, `${ctx.device.label} · ${roleName(ctx.role)}. What is done here is recorded as a person in this role, from this device. It is not a personal sign-in.`),
        h('p', { class: 'meta' }, 'Backups, and disconnecting this device, are done at the computer that runs Ospeli.')));
  }
  if (!onSite) el.append(
    h('div', { class: 'page-head' },
      h('div', {},
        h('p', { class: 'eyebrow' }, 'Data and audit'),
        h('h1', {}, 'Your data stays on this device'),
        h('p', {}, ctx.storage === 'indexeddb'
          ? 'Everything is saved in this browser and works offline. Export a copy to move it or keep a backup.'
          : 'This browser is blocking storage, so changes will be lost when you close the page.'))),
    h('div', { class: 'grid' },
      // #440: the Friday combine is the one weekly job, so its card comes first, and the two
      // one-kind cards sit in one closed group (Add a phone's weekly file… takes their files too).
      weekCard(ctx, () => refresh()),
      h('details', { class: 'card older-pools', 'data-test': 'older-pools' },
        h('summary', {}, 'Walks only, or clinic taps only'),
        h('p', {}, 'The weekly file above holds both. Use these only for a file that holds one kind. Add a phone’s weekly file… takes these files too.'),
        walksCard(ctx, () => refresh()),
        clinicTapsCard(ctx, () => refresh())),
      h('div', { class: 'card' },
        h('h2', {}, 'Export'),
        h('p', { 'data-test': 'export-what' }, 'Download one JSON file: the site’s set-up, the event log and the audit trail. Walks are not in it. Save both: the weekly file for walks, the export for the rest.'),
        h('div', { class: 'actions' }, exportBtn, canLock() ? lockBtn : null),
        canLock() ? lockForm : null, lockStatus, sheetBox, lockNote,
        lastExport, storageKept, reminderBox),
      monthCard,
      h('div', { class: 'card' },
        h('h2', {}, 'Import'),
        h('p', {}, 'Load an Ospeli export file. It is checked first, including the audit trail; a bad file changes nothing.'),
        h('div', { class: 'actions' }, h('button', { class: 'btn btn-ghost', type: 'button', 'data-test': 'import-choose', onclick: () => file.click() }, 'Choose file…'), file),
        openForm, status, replaceBox),
      h('div', { class: 'card' },
        h('h2', {}, HOSPITAL_NAME),
        h('p', {}, 'A fictional hospital with 6 wards, 120 beds and 30 days of generated activity. Every name and number is made up.'),
        polyLoaded ? null : genLine,
        h('div', { class: 'actions' }, reloadBtn)),
      h('div', { class: 'card', 'data-test': 'example-polyclinic' },
        h('h2', {}, POLYCLINIC_NAME),
        h('p', {}, 'A fictional polyclinic on two sites under one owner: specialties sharing consulting rooms, a front desk and a waiting area at each site, a pharmacy with stock, an ultrasound room and a physiotherapy room, with 30 days of generated activity. Outpatients only: no wards or beds. Every name and number is made up.'),
        polyLoaded ? genLine : null,
        h('div', { class: 'actions' }, polyBtn)),
      h('div', { class: 'card' },
        h('h2', {}, 'Reset'),
        h('p', {}, 'Clear all data on this device. This cannot be undone.'),
        h('div', { class: 'actions' }, resetBtn))));
  el.append(
    h('section', { class: 'section', 'aria-labelledby': 'audit-h' },
      h('div', { class: 'page-head' },
        h('div', {}, h('h2', { id: 'audit-h' }, 'Audit trail'),
          h('p', {}, 'Role changes, data actions and agent activity are recorded here by role, never by person, and agent activity is marked as an agent\u2019s. Bed and work-order changes are kept in the event log, which this self-check does not cover; an import checks it against the check code its export recorded. Each entry carries a check code from the one before, which catches accidental damage. It does not yet show whether history was rewritten or shortened on purpose, unless you kept a trail mark (below), and then only for the entries up to that mark.')),
        h('div', { class: 'audit-check' }, chain, chainNote)),
      h('details', { class: 'audit-what', 'data-test': 'audit-what' },
        h('summary', {}, 'What does this check?'),
        h('p', {}, 'The self-check re-works every check code on this device. There is no secret key and no copy kept anywhere else yet, so this is what it catches:'),
        h('ul', {}, SELF_CHECK_CASES.map((c) => h('li', {}, `${c.change}: `, h('b', {}, c.caught ? 'Caught' : 'Not caught')))),
        h('p', {}, 'A trail mark that you keep off the device (below) shows whether the entries up to the mark were changed or removed. It says nothing about entries added after it, or about the event log. A checkpoint that Ospeli itself keeps off the device is in development.')),
      h('details', { class: 'audit-what', 'data-test': 'trail-mark-box' },
        h('summary', {}, 'Keep a trail mark'),
        h('p', {}, 'Write the mark down somewhere off this device, on paper or in a message to yourself, with the date. Type it here later and Ospeli says whether the entries up to that number are still the same ones. It works only if you keep the mark: Ospeli stores and sends it nowhere. A reset or an import starts a new trail, so an older mark will then read as not the same.'),
        markNow, markForm, markResult),
      h('div', { class: 'audit-filter' }, h('label', { for: 'audit-actor' }, 'Show'), actorFilter),
      h('div', { class: 'table-wrap', tabindex: '0', role: 'region', 'aria-label': 'Audit trail, scroll sideways' },
        h('table', {},
          h('caption', { class: 'sr-only' }, 'Most recent 50 audit entries'),
          h('thead', {}, h('tr', {}, ['#', 'When', 'Actor', 'Action', 'Hash'].map((t) => h('th', { scope: 'col', ...(t === 'Hash' ? { class: 'col-hash' } : {}) }, t)))),
          tbody))),
  );
  await refresh();
}

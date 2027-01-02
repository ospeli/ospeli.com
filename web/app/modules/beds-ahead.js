// The bed board's "Beds at 2 p.m." card (core/beds-ahead.js holds the sum), its log, and the three things
// people enter for it: a patient who needs a ward bed, the leaving time a ward team gave, and nurse cover.
// It shows a count and what the count leaves out. It suggests nobody to send home and no time for it.
import { h, setKids } from './ui.js';
import { commandByName } from '../core/command-registry.js';
import { siteHHMM, siteDate } from '../core/site-clock.js';
import { AHEAD_DONE, OFF_LIST_REASONS, LOG_DAYS, OWNER_ROLE, aheadRecord, aheadAt, aheadLog, aheadScore, aheadWords, dayStart } from '../core/beds-ahead.js';

const may = (role, name) => Boolean(commandByName(name)?.roles.includes(role));
const beds = (n) => `${n} ${n === 1 ? 'bed' : 'beds'}`;
const patients = (n) => `${n} ${n === 1 ? 'patient' : 'patients'}`;
const shortWard = (w) => w.name.replace(/\s*\(.*\)$/, '');
const HOURS = { 10: '10 a.m.', 11: '11 a.m.', 12: '12 noon', 13: '1 p.m.' };
const sayLength = (m) => (m < 60 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`);

// ---- leaving times ----
// "14:30", or "tomorrow 10:00", or the date for a later day.
export function leavingWords(expectedAt, now, offset) {
  const days = Math.round((dayStart(expectedAt, offset) - dayStart(now, offset)) / 864e5);
  return `${days === 0 ? '' : days === 1 ? 'tomorrow ' : `${siteDate(expectedAt, { day: 'numeric', month: 'short' })} `}${siteHHMM(expectedAt)}`;
}
// What a tile says under "Going home".
export function leavingTag(bed, now, offset) {
  if (bed.state !== 'expected-discharge') return '';
  if (!bed.timeSet) return 'No leaving time';
  return Date.parse(bed.expectedAt) < now ? `Was due to leave ${leavingWords(bed.expectedAt, now, offset)}` : `Leaves ${leavingWords(bed.expectedAt, now, offset)}`;
}
// The picker. It starts at "Not known yet": Ospeli never fills in a time for a patient (ospeli/ospeli#502).
export function leavingField(current, now, offset) {
  const today = dayStart(now, offset); const HALF = 30 * 60e3;
  const times = (day, from, to) => { const out = []; for (let t = day + from * 2 * HALF; t <= day + to * 2 * HALF; t += HALF) if (t > now) out.push(new Option(siteHHMM(t), new Date(t).toISOString())); return out; };
  const group = (label, opts) => (opts.length ? h('optgroup', { label }, opts) : null);
  const keep = current && Date.parse(current) > now ? new Option(leavingWords(current, now, offset), current) : null;
  const sel = h('select', { id: 'leaving-time', 'data-test': 'leaving-time' }, new Option('Not known yet', ''), keep,
    group('Today', times(today, 6, 22)), group('Tomorrow', times(today + 864e5, 6, 22)));
  sel.value = keep ? current : '';
  return { el: h('div', { class: 'field' }, h('label', { for: 'leaving-time' }, 'Leaving time agreed by the ward team'), sel), value: () => sel.value || null };
}

// ---- the card ----
export function aheadCard(ctx, { wards, beds: bedEntities, offset }) {
  const { core, role } = ctx;
  const owner = role === OWNER_ROLE;
  const answer = h('div', { 'data-test': 'ahead-answer', role: 'status', 'aria-live': 'polite' });
  const body = h('div');
  const actBox = h('div', { 'data-test': 'ahead-act' });
  const logBox = h('div', { 'data-test': 'ahead-log' });
  const log = h('details', { class: 'ahead-more' }, h('summary', {}, `The last ${LOG_DAYS} days`), logBox);
  const foot = h('p', { class: 'meta', 'data-test': 'ahead-foot' });
  const how = h('details', { class: 'ahead-more', 'data-test': 'ahead-how' }, h('summary', {}, 'How this is worked out'), h('div', { 'data-test': 'ahead-how-body' }));
  const el = h('section', { class: 'card ahead', 'aria-labelledby': 'ahead-h', 'data-test': 'ahead' },
    h('h2', { id: 'ahead-h' }, 'Beds at 2 p.m.'), answer, body, actBox, how, log, foot);
  let rec = null; let busy = false; let ticked = new Set(); let adding = false; let said = '';

  async function run(name, input, done) {
    if (busy) return;
    busy = true;
    try { await ctx.run(name, input); ctx.toast(done); return true; } catch (err) {
      if (['conflict', 'forbidden', 'not-found', 'invalid-input', 'offline'].includes(err.code)) ctx.toast(`Not saved. ${err.message}`);
      else { console.error(err); ctx.toast('That was not saved. Try again.'); }
      return false;
    } finally { busy = false; }
  }

  const line = (sign, label, n, test, note) => h('tr', { 'data-test': test }, h('td', { class: 'ahead-sign' }, sign), h('th', { scope: 'row' }, label, note ? h('span', { class: 'ahead-note' }, note) : null), h('td', { class: 'ahead-n' }, n));

  function headline(a) {
    if (a.state === 'past') return [aheadWords(a), 'The next count starts after midnight.'];
    if (a.state === 'short') return [aheadWords(a), a.count == null ? 'Even before any new patient comes in.' : 'If nothing changes before 2 p.m.'];
    if (a.state === 'not-known') return [aheadWords(a), `Ospeli needs ${a.usual.need} earlier ${a.usual.weekend ? 'weekend days' : 'weekdays'} of records to say how many new patients are usual. It has ${a.usual.days}.`];
    if (a.state === 'if-staffed') return [aheadWords(a), 'Only if every empty bed has a nurse and everyone leaves on time. Nobody has checked nurse cover today.'];
    return [aheadWords(a), 'If everyone leaves on time.'];
  }

  // What the count leaves out, each in words with its number.
  function leftOut(a) {
    const out = [];
    const mat = a.wards.filter((w) => !w.inTotal).reduce((n, w) => n + w.empty, 0);
    if (mat) out.push(`${mat} empty ${mat === 1 ? 'bed' : 'beds'} on maternity.`);
    if (a.noNurse) out.push(`${beds(a.noNurse)} with no nurse.${a.oldMarks ? ` ${a.oldMarks === a.noNurse ? 'Marked' : `${a.oldMarks} marked`} before today: check ${a.oldMarks === 1 ? 'it is' : 'they are'} still true.` : ''}`);
    if (a.dirtyLate) out.push(`${beds(a.dirtyLate)} that may not be clean by 2 p.m.`);
    if (a.pastTime) out.push(`${patients(a.pastTime)} still here after the planned leaving time. Counted once the ward updates the time.`);
    if (a.noTime) out.push(`${patients(a.noTime)} going home with no leaving time given.`);
    if (a.leavingLate) out.push(`${patients(a.leavingLate)} leaving by 2 p.m. but too late for the bed to be cleaned.`);
    if (a.leavingAfter) out.push(`${patients(a.leavingAfter)} leaving today after 2 p.m.`);
    return out;
  }

  function drawAct(a, { now = false } = {}) {
    if (!now && actBox.querySelector('fieldset')?.contains(document.activeElement)) return; // never under a person's finger
    const today = rec.list.filter(({ e }) => e.type === 'beds.ahead-acted' && e.data?.day === a.day).map((x) => x.e);
    const warned = a.warn || Boolean(aheadLog(rec, Date.now(), 1)[0]?.warning);
    if (!warned && !today.length) { actBox.replaceChildren(); return; }
    const doneList = today.map((e) => h('p', { class: 'ahead-done', 'data-test': 'ahead-done' }, h('b', {}, `Done at ${siteHHMM(e.at)}: `), (e.data.done || []).map((d) => AHEAD_DONE[d]).filter(Boolean).join('. '), '.'));
    const form = owner && warned && adding ? h('fieldset', { class: 'ahead-form' }, h('legend', {}, 'What was done about it?'),
      Object.entries(AHEAD_DONE).map(([id, word]) => { const box = h('input', { type: 'checkbox', value: id, onchange: () => { if (box.checked) ticked.add(id); else ticked.delete(id); } }); box.checked = ticked.has(id); return h('label', { class: 'ahead-tick' }, box, h('span', {}, word)); }),
      h('button', { type: 'button', class: 'btn', 'data-test': 'ahead-save', 'data-cmd': 'ospeli_beds_ahead_record', onclick: async () => {
        if (!ticked.size) { ctx.toast('Tick at least one thing that was done.'); return; }
        if (await run('ospeli_beds_ahead_record', { done: [...ticked] }, 'Saved to the log.')) { ticked = new Set(); adding = false; document.activeElement?.blur(); await refresh(); }
      } }, 'Save to the log')) : null;
    setKids(actBox, doneList, form,
      owner && warned && !form ? h('button', { type: 'button', class: `btn btn-small${today.length ? ' btn-ghost' : ''}`, 'data-test': 'ahead-more-done', onclick: () => { adding = true; drawAct(a, { now: true }); } }, today.length ? 'Add something else that was done' : 'Record what was done') : null,
      owner || today.length ? null : h('p', { class: 'meta' }, 'The patient flow coordinator answers this and keeps the log.'));
  }

  function drawHow(a) {
    const u = a.usual; const kind = u.weekend ? 'weekend days' : 'weekdays';
    how.lastChild.replaceChildren(
      h('p', {}, 'Empty beds with a nurse, plus patients leaving in time, minus patients waiting, minus the usual new patients. Zero or below is red.'),
      h('ul', {},
        h('li', {}, `A bed here usually takes ${sayLength(a.clean.minutes)} to be ready after a patient leaves${a.clean.known ? ' (the middle value of the last 14 days)' : ' (an example setting, until there are enough records)'}. A bed counts only if it should be clean by 2 p.m.`),
        h('li', {}, u.count == null ? `Usual new patients: not enough ${kind} of records yet.` : `Usual new patients: the average from this time of day to 2 p.m. on the last ${u.days} ${kind}, rounded up. The busiest of them had ${u.most}.`),
        h('li', {}, 'Maternity beds and patients are left out of the sum.'),
        h('li', {}, 'It is a count of what people have entered, with no AI. It has not been tested in a real hospital, and it cannot see a sudden emergency or a change of plan.'),
        h('li', {}, 'Ospeli never says who should go home or when.')));
  }

  function drawLog() {
    if (!log.open || !rec) return;
    const days = aheadLog(rec, Date.now()); const s = aheadScore(days);
    if (!days.length) { logBox.replaceChildren(h('p', { class: 'meta' }, 'No day has a count yet. The log starts at 10 a.m.')); return; }
    const words = (n) => h('span', { class: n <= 0 ? 'ahead-bad' : null }, n === 0 ? 'None to spare' : n < 0 ? `${-n} short` : `${n} to spare`);
    setKids(logBox,
      s.days ? h('p', { 'data-test': 'ahead-score' }, `Of ${s.days} finished ${s.days === 1 ? 'day' : 'days'}, ${s.warned} had a warning. ${s.warnedRight} of those ended with no bed to spare at 2 p.m. ${s.missed ? `${s.missed} ${s.missed === 1 ? 'day' : 'days'}` : 'No day'} ran out without a warning.`) : null,
      h('div', { class: 'table-wrap', tabindex: '0', role: 'region', 'aria-label': 'Beds at 2 p.m., day by day' }, h('table', { class: 'ahead-table' },
        h('thead', {}, h('tr', {}, ['Day', 'Count at 10 a.m.', 'First warning', 'At 2 p.m.', 'What was done'].map((x) => h('th', { scope: 'col' }, x)))),
        h('tbody', {}, days.map((d) => h('tr', { 'data-day': d.day },
          h('th', { scope: 'row' }, siteDate(`${d.day}T12:00:00Z`, { weekday: 'short', day: 'numeric', month: 'short' }, 0)),
          h('td', {}, d.checks[0] ? (d.checks[0].state === 'not-known' ? 'Not known' : d.checks[0].state === 'if-staffed' ? ['Up to ', words(d.checks[0].count)] : words(d.checks[0].count)) : 'Not yet'),
          h('td', {}, d.warning ? `${HOURS[d.warning.hour]}` : 'None'),
          h('td', {}, d.outcome ? [words(d.outcome.count), h('span', { class: 'ahead-note' }, `${d.outcome.empty} empty, ${d.outcome.waiting} waiting`)] : 'Not yet'),
          h('td', {}, d.acted.length ? [...new Set(d.acted.flatMap((x) => x.done))].map((x) => AHEAD_DONE[x]).join('. ') : d.warning ? 'Nothing recorded' : '')))))),
      h('p', { class: 'meta' }, 'The count is kept for 10, 11, 12 and 1 p.m. "At 2 p.m." is clean empty beds with a nurse, less patients still waiting. A warning with beds to spare at 2 p.m. may have been wrong, or answered in time. "Up to" means nobody had checked nurse cover that day. Earlier days with nothing entered are left out.'));
  }

  function draw() {
    if (!rec) return;
    const a = aheadAt(rec, Date.now(), { live: true });
    el.dataset.state = a.state;
    const [big, small] = headline(a);
    // Read out only when the words change, not once a minute.
    if (said !== `${big} ${small}`) { said = `${big} ${small}`; answer.replaceChildren(h('p', { class: 'ahead-big', 'data-test': 'ahead-big' }, big), h('p', { class: 'ahead-small' }, small)); }
    const out = a.state === 'past' ? [] : leftOut(a);
    const short = a.wardsShort.map((id) => shortWard(wards.find((w) => w.id === id)));
    setKids(body,
      a.state === 'past' ? null : h('table', { class: 'ahead-sum' }, h('tbody', {},
        line('', 'Empty beds with a nurse', a.empty, 'ahead-empty', a.toClean ? `${a.toClean} still to be cleaned` : null),
        line('+', 'Leaving in time for the bed to be cleaned', a.leaving, 'ahead-leaving'),
        line('−', 'Waiting for a ward bed', a.waiting, 'ahead-waiting', a.heldNoNurse ? `${a.heldNoNurse} held a bed with no nurse` : null),
        line('−', 'Usual new patients before 2 p.m.', a.usual.count ?? '?', 'ahead-usual')),
      h('tfoot', {}, h('tr', {}, h('td', { class: 'ahead-sign' }, '='), h('th', { scope: 'row' }, a.count == null ? 'Before new patients' : a.state === 'if-staffed' ? 'Beds to spare, at most' : 'Beds to spare'), h('td', { class: 'ahead-n', 'data-test': 'ahead-total' }, String(a.count ?? a.before).replace('-', '−'))))),
      out.length ? h('div', { 'data-test': 'ahead-left-out' }, h('p', { class: 'ahead-sub' }, 'Not counted:'), h('ul', { class: 'ahead-list' }, out.map((x) => h('li', {}, x)))) : null,
      a.state === 'past' ? null : h('p', { class: 'meta', 'data-test': 'ahead-fit' }, `The whole hospital except maternity. A free bed may not suit the patient waiting.${short.length ? ` More patients waiting than beds on: ${short.join(', ')}.` : ''}`),
      a.state === 'past' ? null : a.nurseCoverCheckedAt ? h('p', { class: 'meta', 'data-test': 'ahead-cover' }, `Nurse cover checked at ${siteHHMM(a.nurseCoverCheckedAt)}.`)
        : h('div', { class: 'ahead-cover', 'data-test': 'ahead-cover' }, h('p', {}, 'Nurse cover has not been checked today. Ask each ward, and open a bed below to mark "No nurse".'),
          may(role, 'ospeli_beds_nurse_cover_checked') ? h('button', { type: 'button', class: 'btn btn-ghost btn-small', 'data-test': 'cover-checked', 'data-cmd': 'ospeli_beds_nurse_cover_checked',
            onclick: () => run('ospeli_beds_nurse_cover_checked', {}, 'Nurse cover checked.') }, 'Every ward is checked') : null));
    drawHow(a); drawAct(a); drawLog();
    foot.textContent = `Counted at ${siteHHMM(Date.now())}. Ospeli does not alert anyone: open this page to see the count.`;
  }
  // update reads the log again; the board draws the card with the rest of the page (draw).
  function update(events) { rec = aheadRecord(bedEntities, wards, events, offset); }
  async function refresh() { update(await core.events()); draw(); }
  log.addEventListener('toggle', drawLog);
  return { el, update, draw };
}

// ---- the waiting list: add a patient, take one off ----
export const mayAdd = (role) => may(role, 'ospeli_beds_request');
export const mayTakeOff = (role) => may(role, 'ospeli_beds_request_cancel');

export function openAdd(ctx, dialog, wards, { ward = '' } = {}) {
  const sel = h('select', { id: 'add-ward', 'data-test': 'add-ward' }, new Option('Any ward', ''), wards.map((w) => new Option(w.name, w.id)));
  sel.value = ward;
  const say = h('p', { class: 'ahead-say', role: 'alert', 'data-test': 'add-say' });
  const go = h('button', { type: 'button', class: 'btn', 'data-test': 'add-save', 'data-cmd': 'ospeli_beds_request' }, 'Add to the waiting list');
  const close = h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => dialog.close() }, 'Close');
  let again = false; let busy = false;
  sel.addEventListener('change', () => { again = false; go.textContent = 'Add to the waiting list'; say.textContent = ''; });
  go.addEventListener('click', async () => {
    if (busy) return;
    busy = true;
    try {
      const r = await ctx.run('ospeli_beds_request', { wardId: sel.value || null, ...(again ? { again: true } : {}) });
      dialog.replaceChildren(h('h2', { id: 'bed-dlg-h' }, `${r.label} is on the waiting list`),
        h('p', { 'data-test': 'added' }, 'Write ', h('b', {}, r.label), ' beside the patient\'s name on your own list. Ospeli keeps no names.'),
        h('div', { class: 'actions bed-actions' }, h('button', { type: 'button', class: 'btn', onclick: () => dialog.close() }, 'Done')));
      dialog.querySelector('button').focus();
    } catch (err) {
      if (err.detail?.confirm === 'again') { again = true; say.textContent = `${err.message} If this is another patient, tap again.`; go.textContent = 'Yes, add another patient'; }
      else if (err.code) say.textContent = `Not added. ${err.message}`;
      else { console.error(err); say.textContent = 'Not added. Try again.'; }
    } finally { busy = false; }
  });
  dialog.replaceChildren(h('h2', { id: 'bed-dlg-h' }, 'Add a patient who needs a bed today'),
    h('p', {}, 'Check the list first. A patient the emergency department has already added is on it: do not add them again.'),
    h('div', { class: 'field' }, h('label', { for: 'add-ward' }, 'Ward needed'), sel), say, h('div', { class: 'actions bed-actions' }, go, close));
  dialog.showModal();
}

export function openTakeOff(ctx, dialog, encounter, label) {
  const sel = h('select', { id: 'off-reason', 'data-test': 'off-reason' }, new Option('Choose a reason', ''), Object.entries(OFF_LIST_REASONS).map(([id, word]) => new Option(word, id)));
  const say = h('p', { class: 'ahead-say', role: 'alert' });
  const go = h('button', { type: 'button', class: 'btn', 'data-test': 'off-save', 'data-cmd': 'ospeli_beds_request_cancel', onclick: async () => {
    if (!sel.value) { say.textContent = 'Choose a reason first.'; sel.focus(); return; }
    go.disabled = true;
    try { await ctx.run('ospeli_beds_request_cancel', { encounter, reason: sel.value }); dialog.close(); ctx.toast(`${label} is off the waiting list.`); } catch (err) {
      say.textContent = err.code ? `Not saved. ${err.message}` : 'Not saved. Try again.'; if (!err.code) console.error(err);
    } finally { go.disabled = false; }
  } }, 'Take off the list');
  dialog.replaceChildren(h('h2', { id: 'bed-dlg-h' }, `Take ${label} off the waiting list`),
    h('p', {}, 'This cannot be undone. If it was a mistake, add the patient again and they get a new number.'),
    h('div', { class: 'field' }, h('label', { for: 'off-reason' }, 'Reason'), sel), say,
    h('div', { class: 'actions bed-actions' }, go, h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => dialog.close() }, 'Keep on the list')));
  dialog.showModal();
}

// Who was taken off today, so a mistake can be seen.
export function takenOffToday(events, now, offset, label) {
  const day = dayStart(now, offset);
  return events.filter((e) => e.type === 'bed.request-cancelled' && Date.parse(e.at) >= day).map((e) => `${label(e.subject)} (${(OFF_LIST_REASONS[e.data?.reason] || 'no reason').toLowerCase()})`);
}

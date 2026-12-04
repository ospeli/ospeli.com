// Critical care capacity: the screens. Every read and write goes through ctx.run, the same commands
// an agent would use, so the page works the same on a site's own server.
//   #/critical-care/unit       Update unit (charge nurse; phone first): one card per bed, referrals waiting, beds held for admissions expected
//   #/critical-care/stepdown   Step-down tracker: patients ready to step down, hours waiting, ward asked for
//   #/critical-care/board      Critical care board (manager; 1280 px): counts, measures, guide
//   #/critical-care/planned    Planned admissions: Coming later
// Operations only: the clinical team decides admission and readiness; Ospeli records the time.
import { h, setKids, fmtWait, moduleStyle, redrawOnChange } from '../ui.js';
import { roleById } from '../../core/model.js';
import { roundPercent } from '../../core/percent.js';
import { commandByName } from '../../core/commands.js';
import { proposalsCard } from '../proposals.js';
import { CODE_KIND } from './logic.js';
import { SITE_LIST_WORDS } from '../../core/codes.js';

const TITLES = { unit: 'Update unit', stepdown: 'Step-down tracker', board: 'Critical care board', planned: 'Planned admissions' };
function screensFor(role) {
  if (role === 'cc-nic') return ['unit', 'stepdown', 'board', 'planned'];
  if (role === 'bed-manager') return ['stepdown', 'board', 'unit', 'planned'];
  return ['board', 'stepdown', 'unit', 'planned'];
}
const can = (role, cmd) => !!commandByName(cmd)?.roles.includes(role);
const roleNames = (cmd) => (commandByName(cmd)?.roles || []).map((r) => roleById(r)?.name || r).join(', ');
const offline = () => document.documentElement.dataset.site === 'offline';
const hhmm = (iso, off) => new Date(Date.parse(iso) + off * 60e3).toISOString().slice(11, 16);
// A time from an earlier day says so: "since 18:40" at 13:00 reads as later today.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
function whenSince(iso, now, off) {
  const local = (t) => new Date(Date.parse(t) + off * 60e3);
  const a = local(iso); const n = local(now);
  const days = Math.round((Date.UTC(n.getUTCFullYear(), n.getUTCMonth(), n.getUTCDate()) - Date.UTC(a.getUTCFullYear(), a.getUTCMonth(), a.getUTCDate())) / 864e5);
  if (days <= 0) return hhmm(iso, off);
  if (days === 1) return `yesterday ${hhmm(iso, off)}`;
  return `${a.getUTCDate()} ${MONTHS[a.getUTCMonth()]} ${hhmm(iso, off)}`;
}
const pct = (v, n, d) => (v == null ? 'None yet' : `${roundPercent(v * 100, n, d)}%`);
const hrs = (v) => (v == null ? 'None yet' : `${v.toFixed(1)} h`);
const DECIDES = 'The clinical team decides; Ospeli records the time.';

// What a person opened or picked stays when the page is drawn again.
const ui = { open: null, picks: {} };
const toggle = (key) => { ui.open = ui.open === key ? null : key; ui.picks = {}; };

export async function render(el, ctx) {
  await moduleStyle('critical-care');
  const screens = screensFor(ctx.role);
  const screen = screens.includes(ctx.rest[0]) ? ctx.rest[0] : screens[0];
  const head = h('div', { class: 'page-head' }, h('div', {}, h('p', { class: 'eyebrow' }, 'Critical care capacity'), h('h1', {}, TITLES[screen])));
  const tabs = h('nav', { class: 'cc-tabs', 'aria-label': 'Critical care' },
    screens.map((s) => h('a', { href: `#/critical-care/${s}`, 'data-screen': s, 'aria-current': s === screen ? 'page' : null }, s === 'planned' ? `${TITLES[s]} (coming later)` : TITLES[s])));
  const body = h('div', { class: 'cc-body' });
  const props = proposalsCard(ctx, { describe: describeProposal, match: (p) => p.command.startsWith('ospeli_critcare_') });
  const root = h('div', { class: 'mod-critical-care cc', 'data-screen': screen, 'data-role': ctx.role }, head, tabs, props.el, body);
  el.append(root);
  let busy = false;
  let last = [null, null];
  // A pick or an opened form draws again from what was read last (nothing is saved until the person taps Save).
  root.addEventListener('cc-redraw', () => draw(...last));
  const view = { async load() {
    if (screen === 'planned') { draw(null, null); return; }
    const [board, measures] = await Promise.all([ctx.run('ospeli_critcare_board', { limit: 100 }), screen === 'board' || screen === 'stepdown' || screen === 'unit' ? ctx.run('ospeli_critcare_measures', { days: 30 }) : null]);
    draw(board, measures);
    await props.load();
  } };
  async function act(cmd, input, words) {
    if (busy) return null;
    busy = true;
    try {
      const out = await ctx.run(cmd, input);
      ui.open = null; ui.picks = {};
      ctx.toast(out?.status === 'proposed' ? 'Sent as a proposal: a person decides.' : words);
      return out;
    } catch (err) { ctx.toast(`Not saved. ${err.message}`); return null; } finally { busy = false; await view.load(); }
  }
  function draw(b, m) {
    last = [b, m];
    const kids = [];
    if (offline()) kids.push(h('p', { class: 'card notice cc-offline', role: 'status' }, 'No connection: note the time on paper and enter it when back in signal.'));
    if (screen === 'unit') kids.push(...unitScreen(ctx, b, m, act));
    if (screen === 'stepdown') kids.push(...stepdownScreen(ctx, b, m, act));
    if (screen === 'board') kids.push(...boardScreen(ctx, b, m, act));
    if (screen === 'planned') kids.push(...plannedScreen());
    setKids(body, ...kids);
    root.dataset.drawn = String(Number(root.dataset.drawn || 0) + 1);
  }
  await view.load();
  const off = redrawOnChange(ctx, () => view.load());
  const tick = setInterval(() => view.load(), 60e3); // keep the waits fresh
  return () => { off(); clearInterval(tick); };
}

function describeProposal(p) {
  const i = p.input || {};
  const who = i.code ? `Patient ${String(i.code).replace(/^pc-0*/, 'P')}` : '';
  const bed = i.bedId ? `Bed ${Number(String(i.bedId).slice(-2))}` : '';
  switch (p.command) {
    case 'ospeli_critcare_set_staffed': return `${bed}: mark ${i.staffed ? 'staffed' : 'not staffed'}`;
    case 'ospeli_critcare_close_bed': return `${bed}: close`;
    case 'ospeli_critcare_reopen_bed': return `${bed}: reopen`;
    case 'ospeli_critcare_admit': return `${who}: in ${bed}`;
    case 'ospeli_critcare_mark_ready': return `${who}: ready to step down (record the team's decision)`;
    case 'ospeli_critcare_withdraw_ready': return `${who}: withdraw ready`;
    case 'ospeli_critcare_ward_bed_asked': return `${who}: ward bed asked for`;
    case 'ospeli_critcare_ward_bed_offered': return `${who}: ward bed offered`;
    case 'ospeli_critcare_record_left': return `${who}: left the unit`;
    case 'ospeli_critcare_hold_bed': return `${who}: hold ${bed} (admission expected)`;
    case 'ospeli_critcare_release_hold': return `${who}: release the held bed`;
    case 'ospeli_critcare_end_referral': return `${who}: referral ended without a bed here`;
    default: return null;
  }
}

const btn = (label, cmd, onclick, { cls = 'btn', test = null, disabled = false } = {}) => h('button', { class: cls, type: 'button', ...(cmd ? { 'data-cmd': cmd } : {}), ...(test ? { 'data-test': test } : {}), disabled: disabled || offline(), onclick }, label);
const chip = (label, picked, onclick, test = null) => h('button', { class: `chip-btn${picked ? ' picked' : ''}`, type: 'button', 'aria-pressed': picked ? 'true' : 'false', ...(test ? { 'data-test': test } : {}), onclick }, label);
const redraw = (e) => e.currentTarget.dispatchEvent(new CustomEvent('cc-redraw', { bubbles: true }));
function choices(key, picks, onPick) {
  return h('div', { class: 'cc-choices', role: 'group' }, Object.entries(picks).map(([id, word]) => chip(word, ui.picks[key] === id, (e) => { ui.picks[key] = id; onPick?.(id); redraw(e); }, `pick-${id}`)));
}
const countsLine = (c, readyN, waitingN) => h('p', { class: 'cc-counts-line', 'data-test': 'counts-line' },
  `Open ${c.open} · Staffed ${c.staffed} · Occupied ${c.occupied} · Free and staffed ${c.staffedFree}${c.held ? ` · Held for an admission expected ${c.held}` : ''}${c.occupiedNotStaffed ? ` · Occupied, not staffed ${c.occupiedNotStaffed}` : ''} · Waiting for a bed ${waitingN} · Ready to step down ${readyN}`);
// Undo shows only to a role that may undo that step: the undo command and the step's own command.
const mayUndo = (role, u) => !!u && can(role, 'ospeli_critcare_undo') && can(role, u.command);
const undoBtn = (u, act, what) => (u ? btn(`Undo: ${what}`, 'ospeli_critcare_undo', () => act('ospeli_critcare_undo', { seq: u.seq }, 'Undone. The step and the undo both stay in the record.'), { cls: 'btn btn-ghost btn-small', test: 'undo' }) : null);
const UNDO_WHAT = { 'critcare.bed-staffed': 'staffed', 'critcare.bed-unstaffed': 'not staffed', 'critcare.bed-closed': 'closed', 'critcare.bed-reopened': 'reopened', 'critcare.admitted': 'in this bed',
  'critcare.ready': 'ready', 'critcare.ready-withdrawn': 'ready withdrawn', 'critcare.ward-bed-asked': 'ward bed asked', 'critcare.ward-bed-offered': 'ward bed offered', 'critcare.left': 'left the unit', 'critcare.referral-ended': 'ended',
  'critcare.bed-held': 'bed held', 'critcare.hold-released': 'hold released' };
// "Expected by 14:30", and "late" once that time has passed (a fact about the clock, nothing clinical).
const expectedWords = (b, iso) => (iso ? `expected by ${whenSince(iso, b.asOf, b.offsetMinutes)}${Date.parse(iso) < Date.parse(b.asOf) ? ' (now late)' : ''}` : 'expected');

// ---------------------------------------------------------------- Update unit (phone)
function unitScreen(ctx, b, m, act) {
  const out = [h('p', { class: 'cc-decides' }, DECIDES), countsLine(b.counts, b.ready.length, b.referrals.length)];
  const mayBed = can(ctx.role, 'ospeli_critcare_set_staffed');
  const mayAdmit = can(ctx.role, 'ospeli_critcare_admit');
  if (!mayBed && !mayAdmit) out.push(h('p', { class: 'card notice' }, `Read only for your role. ${roleNames('ospeli_critcare_admit')} update the unit.`));
  // Referrals waiting for a bed.
  const refs = h('section', { class: 'section', 'data-test': 'referrals' }, h('h2', {}, `Waiting for a bed (${b.referrals.length})`));
  if (can(ctx.role, 'ospeli_codes_open')) {
    const k = 'new-ref';
    if (ui.open === k) {
      refs.append(h('div', { class: 'card cc-form', 'data-test': 'new-referral' }, h('p', { class: 'cc-label' }, 'Where did the referral come from?'), choices('origin', b.picks.from),
        h('p', { class: 'meta', 'data-test': 'site-list' }, SITE_LIST_WORDS),
        btn(ui.picks.origin ? `Add referral from ${b.picks.from[ui.picks.origin].toLowerCase()}` : 'Pick where it came from first', 'ospeli_codes_open',
          () => act('ospeli_codes_open', { kind: CODE_KIND, service: ui.picks.origin, source: ui.picks.origin === 'other-hospital' ? 'transfer-in' : 'referral' }, 'Referral added: waiting for a bed.'), { test: 'save-referral', disabled: !ui.picks.origin }),
        btn('Cancel', null, (e) => { toggle(k); redraw(e); }, { cls: 'btn btn-ghost' })));
    } else refs.append(btn('New referral', null, (e) => { toggle(k); redraw(e); }, { test: 'new-referral-open' }));
  }
  const free = b.beds.filter((x) => !x.closed && !x.code);
  const mayHold = can(ctx.role, 'ospeli_critcare_hold_bed');
  const list = h('ul', { class: 'cc-rows' });
  for (const r of b.referrals) {
    const k = `ref:${r.code}`;
    const li = h('li', { class: 'card cc-row', 'data-code': r.code }, h('p', { class: 'cc-row-head' }, h('b', {}, r.label), ` · from ${r.fromWord.toLowerCase()} · waiting ${fmtWait(r.waitMinutes)}`),
      r.heldBedId ? h('p', { class: 'cc-held-line', 'data-test': 'held' }, `${r.heldBedWord} held · ${expectedWords(b, r.expectedAt)}`) : null);
    // Into a bed: an empty open bed not held for someone else.
    const into = free.filter((x) => !x.heldFor || x.heldFor === r.code);
    if (mayAdmit || can(ctx.role, 'ospeli_critcare_end_referral')) {
      if (ui.open === k) {
        li.append(h('p', { class: 'cc-label' }, 'Into which bed?'), into.length ? choices('bed', Object.fromEntries(into.map((x) => [x.id, `${x.word}${x.heldFor ? ' (held)' : ''}${x.staffed ? '' : ' (not staffed)'}`]))) : h('p', {}, 'No open empty bed.'),
          btn(ui.picks.bed ? `In ${b.beds.find((x) => x.id === ui.picks.bed).word}` : 'Pick a bed', 'ospeli_critcare_admit', () => act('ospeli_critcare_admit', { code: r.code, bedId: ui.picks.bed }, `${r.label} is in the unit.`), { test: 'save-admit', disabled: !ui.picks.bed || !mayAdmit }),
          h('p', { class: 'cc-label' }, 'Or: ended without a bed here'), choices('end', b.picks.endReasons),
          btn(ui.picks.end ? `Save: ${b.picks.endReasons[ui.picks.end].toLowerCase()}` : 'Pick how it ended', 'ospeli_critcare_end_referral', () => act('ospeli_critcare_end_referral', { code: r.code, reason: ui.picks.end }, `${r.label}: referral ended.`), { cls: 'btn btn-ghost', test: 'save-end', disabled: !ui.picks.end }),
          btn('Close', null, (e) => { toggle(k); redraw(e); }, { cls: 'btn btn-ghost' }));
      } else li.append(btn('Give a bed or end', null, (e) => { toggle(k); redraw(e); }, { cls: 'btn btn-ghost', test: 'referral-open' }));
    }
    if (mayHold) li.append(holdForm(b, r, into.filter((x) => !x.heldFor), act));
    if (mayUndo(ctx.role, r.undo) && /^critcare\.(bed-held|hold-released)$/.test(r.undo.type)) li.append(h('div', { class: 'cc-acts' }, undoBtn(r.undo, act, UNDO_WHAT[r.undo.type])));
    list.append(li);
  }
  if (!b.referrals.length) refs.append(h('p', { class: 'meta' }, 'Nobody is waiting for a bed.'));
  refs.append(list);
  // One card per bed.
  const beds = h('section', { class: 'section', 'data-test': 'beds' }, h('h2', {}, 'Beds'));
  const grid = h('ul', { class: 'cc-beds' });
  for (const x of b.beds) grid.append(bedCard(ctx, b, x, act));
  beds.append(grid);
  // Left or ended in the last 12 hours, for Undo.
  const recent = b.recent.filter((r) => mayUndo(ctx.role, r.undo));
  const rec = recent.length ? h('section', { class: 'section', 'data-test': 'recent' }, h('h2', {}, 'Just saved'),
    h('ul', { class: 'cc-rows' }, recent.map((r) => h('li', { class: 'card cc-row' }, h('p', {}, `${r.label}: ${r.state === 'left' ? `left the unit: ${(r.destinationWord || 'other').toLowerCase()}` : (r.reasonWord || 'ended').toLowerCase()}`), undoBtn(r.undo, act, UNDO_WHAT[r.undo.type]))))) : null;
  // Who is waiting for a bed comes first: a waiting patient must not sit below eight bed cards.
  // The charge nurse's measure for held beds, worked out again from the record.
  const hm = m?.kpis.find((x) => x.id === 'cc-hold');
  const meas = hm ? h('section', { class: 'section' }, h('h2', {}, 'Measure, last 30 days'), h('ul', { class: 'cc-kpis', 'data-test': 'unit-kpis' },
    h('li', { class: 'card cc-kpi', 'data-kpi': hm.id }, h('p', { class: 'cc-kpi-name' }, hm.name), h('p', { class: 'cc-kpi-value' }, hrs(hm.value)),
      h('p', { class: 'meta' }, `${hm.n} admissions into a held bed. Holds ended unused: ${hm.released}. Held now: ${hm.heldNow}.`),
      h('details', { class: 'cc-more' }, h('summary', {}, 'How it is worked out'), h('p', {}, hm.definition), h('p', {}, `Leaves out: ${hm.leavesOut}`), h('p', {}, `Source: ${hm.source}`), h('p', {}, hm.targetText))))) : null;
  out.push(refs, beds, ...(rec ? [rec] : []), ...(meas ? [meas] : []), h('p', { class: 'card notice cc-planned' }, 'This hospital\'s bed board has no critical care unit yet, so the unit\'s beds are kept on this page.'));
  return out;
}

// Admissions expected: hold an empty bed for a waiting referral, with when the patient is expected; or release it.
function holdForm(b, r, beds, act) {
  if (r.heldBedId) {
    const k = `release:${r.code}`;
    if (ui.open !== k) return btn('Release the held bed', null, (e) => { toggle(k); redraw(e); }, { cls: 'btn btn-ghost', test: 'release-open' });
    return h('div', { class: 'cc-form', 'data-test': 'release-form' }, h('p', { class: 'cc-label' }, `Release ${r.heldBedWord}: why?`), choices('release', b.picks.releaseReasons),
      btn(ui.picks.release ? `Release: ${b.picks.releaseReasons[ui.picks.release].toLowerCase()}` : 'Pick a reason', 'ospeli_critcare_release_hold', () => act('ospeli_critcare_release_hold', { code: r.code, reason: ui.picks.release }, `${r.heldBedWord} released. ${r.label} is still waiting.`), { cls: 'btn btn-ghost', test: 'save-release', disabled: !ui.picks.release }),
      btn('Cancel', null, (e) => { toggle(k); redraw(e); }, { cls: 'btn btn-ghost' }));
  }
  const k = `hold:${r.code}`;
  if (ui.open !== k) return btn('Hold a bed (admission expected)', null, (e) => { toggle(k); redraw(e); }, { cls: 'btn btn-ghost', test: 'hold-open' });
  const pickedBed = ui.picks.holdBed && b.beds.find((x) => x.id === ui.picks.holdBed);
  const ready = pickedBed && ui.picks.holdIn;
  return h('div', { class: 'cc-form', 'data-test': 'hold-form' }, h('p', { class: 'cc-label' }, 'Hold which bed?'),
    beds.length ? choices('holdBed', Object.fromEntries(beds.map((x) => [x.id, `${x.word}${x.staffed ? '' : ' (not staffed)'}`]))) : h('p', {}, 'No open empty bed to hold.'),
    h('p', { class: 'cc-label' }, 'Expected when?'), choices('holdIn', b.picks.holdIn),
    btn(ready ? `Hold ${pickedBed.word}: ${b.picks.holdIn[ui.picks.holdIn].toLowerCase()}` : 'Pick a bed and when', 'ospeli_critcare_hold_bed',
      () => act('ospeli_critcare_hold_bed', { code: r.code, bedId: ui.picks.holdBed, expectedInMinutes: Number(ui.picks.holdIn) }, `${pickedBed.word} held for ${r.label}.`), { test: 'save-hold', disabled: !ready }),
    btn('Cancel', null, (e) => { toggle(k); redraw(e); }, { cls: 'btn btn-ghost' }));
}

function bedCard(ctx, b, x, act) {
  const off = b.offsetMinutes;
  const state = x.closed ? `Closed: ${x.reasonWord}` : x.code ? `${x.label} · since ${whenSince(x.since, b.asOf, off)}` : x.heldFor ? `Held for ${x.heldLabel} · ${expectedWords(b, x.expectedAt)}` : 'Free';
  const warn = x.code && !x.staffed;
  const li = h('li', { class: `card cc-bed${x.closed ? ' cc-closed' : ''}${warn ? ' cc-warn' : ''}`, 'data-bed': x.id },
    h('p', { class: 'cc-bed-head' }, h('b', {}, x.word), h('span', { class: 'cc-state' }, state)),
    warn ? h('p', { class: 'cc-warn-line' }, 'Occupied, not staffed') : null);
  if (x.readyAt) li.append(h('p', { class: 'cc-ready-line' }, `Ready to step down since ${whenSince(x.readyAt, b.asOf, off)}${x.wardId ? ` · ward bed asked: ${wardName(b, x.wardId)}` : ''}${x.offeredWardId ? ` · offered: ${wardName(b, x.offeredWardId)}` : ''}`));
  const mine = (cmd) => can(ctx.role, cmd);
  const acts = h('div', { class: 'cc-acts' });
  if (!x.closed && mine('ospeli_critcare_set_staffed')) {
    acts.append(btn(x.staffed ? 'Staffed: Yes' : 'Staffed: No', 'ospeli_critcare_set_staffed', () => act('ospeli_critcare_set_staffed', { bedId: x.id, staffed: !x.staffed }, `${x.word}: ${x.staffed ? 'not staffed' : 'staffed'}.`),
      { cls: `btn cc-staffed ${x.staffed ? 'cc-yes' : 'cc-no'}`, test: 'staffed' }));
  }
  const k = `bed:${x.id}`;
  if (x.code) {
    if (!x.readyAt && mine('ospeli_critcare_mark_ready')) acts.append(btn('Ready to step down (team decision)', 'ospeli_critcare_mark_ready', () => act('ospeli_critcare_mark_ready', { code: x.code }, `${x.label}: ready to step down.`), { test: 'ready' }));
    if (x.readyAt && mine('ospeli_critcare_withdraw_ready')) acts.append(btn('Withdraw ready', 'ospeli_critcare_withdraw_ready', () => act('ospeli_critcare_withdraw_ready', { code: x.code }, `${x.label}: ready withdrawn.`), { cls: 'btn btn-ghost', test: 'withdraw' }));
    if (mine('ospeli_critcare_record_left')) {
      if (ui.open === k) {
        const dest = ui.picks.dest;
        const ready = dest && (dest !== 'ward' || ui.picks.ward) && (dest !== 'transfer-out' || ui.picks.why);
        const words = dest === 'ward' && ui.picks.ward ? `to ${b.wards.find((w) => w.id === ui.picks.ward)?.name}` : dest ? `: ${b.picks.destinations[dest].toLowerCase()}` : '';
        li.append(h('div', { class: 'cc-form', 'data-test': 'left-form' }, h('p', { class: 'cc-label' }, 'Left the unit: where to?'), choices('dest', b.picks.destinations, () => { ui.picks.ward = null; ui.picks.why = null; }),
          dest === 'ward' ? choices('ward', Object.fromEntries(b.wards.map((w) => [w.id, w.name]))) : null,
          dest === 'transfer-out' ? choices('why', b.picks.transferReasons) : null,
          btn(ready ? `Save: left${dest === 'ward' ? ' ' : ''}${words}` : 'Pick where to', 'ospeli_critcare_record_left', () => act('ospeli_critcare_record_left', { code: x.code, destination: dest, ...(dest === 'ward' ? { wardId: ui.picks.ward } : {}), ...(dest === 'transfer-out' ? { reason: ui.picks.why } : {}) }, `${x.label} left the unit. ${x.word} is free.`), { test: 'save-left', disabled: !ready }),
          btn('Cancel', null, (e) => { toggle(k); redraw(e); }, { cls: 'btn btn-ghost' })));
      } else acts.append(btn('Left the unit', null, (e) => { toggle(k); redraw(e); }, { cls: 'btn btn-ghost', test: 'left-open' }));
    }
    if (x.readyAt && mine('ospeli_critcare_ward_bed_asked')) li.append(askWard(b, x, act));
  } else if (!x.closed && !x.heldFor && mine('ospeli_critcare_close_bed')) {
    if (ui.open === k) {
      li.append(h('div', { class: 'cc-form' }, h('p', { class: 'cc-label' }, 'Close this bed: why? (A bed with no staff stays open: mark it not staffed.)'), choices('close', b.picks.closeReasons),
        btn(ui.picks.close ? `Close: ${b.picks.closeReasons[ui.picks.close].toLowerCase()}` : 'Pick a reason', 'ospeli_critcare_close_bed', () => act('ospeli_critcare_close_bed', { bedId: x.id, reason: ui.picks.close }, `${x.word} closed.`), { test: 'save-close', disabled: !ui.picks.close }),
        btn('Cancel', null, (e) => { toggle(k); redraw(e); }, { cls: 'btn btn-ghost' })));
    } else acts.append(btn('Close bed', null, (e) => { toggle(k); redraw(e); }, { cls: 'btn btn-ghost', test: 'close-open' }));
  } else if (x.closed && mine('ospeli_critcare_reopen_bed')) acts.append(btn('Reopen', 'ospeli_critcare_reopen_bed', () => act('ospeli_critcare_reopen_bed', { bedId: x.id }, `${x.word} reopened.`), { test: 'reopen' }));
  if (mayUndo(ctx.role, x.undo)) acts.append(undoBtn(x.undo, act, UNDO_WHAT[x.undo.type]));
  li.append(acts);
  return li;
}

const wardName = (b, id) => b.wards.find((w) => w.id === id)?.name || id;

// The ward's offer: the patient flow coordinator found a ward bed. The ward is picked, never chosen in advance.
function offerWard(b, r, act) {
  const k = `offer:${r.code}`;
  if (ui.open !== k) return btn('Ward bed offered', null, (e) => { toggle(k); redraw(e); }, { test: 'offer-open' });
  return h('div', { class: 'cc-form', 'data-test': 'offer-form' }, h('p', { class: 'cc-label' }, 'Which ward offered a bed?'), choices('offerWard', Object.fromEntries(b.wards.map((w) => [w.id, w.name]))),
    btn(ui.picks.offerWard ? `Save: bed offered on ${wardName(b, ui.picks.offerWard)}` : 'Pick a ward', 'ospeli_critcare_ward_bed_offered', () => act('ospeli_critcare_ward_bed_offered', { code: r.code, wardId: ui.picks.offerWard }, `${r.label}: ward bed offered.`), { test: 'save-offer', disabled: !ui.picks.offerWard }),
    btn('Cancel', null, (e) => { toggle(k); redraw(e); }, { cls: 'btn btn-ghost' }));
}

function askWard(b, x, act) {
  const k = `ward:${x.code}`;
  if (ui.open !== k) return btn(x.wardId ? 'Ask another ward' : 'Ward bed asked for', null, (e) => { toggle(k); redraw(e); }, { cls: 'btn btn-ghost', test: 'ward-open' });
  return h('div', { class: 'cc-form' }, h('p', { class: 'cc-label' }, 'Which ward was asked?'), choices('askWard', Object.fromEntries(b.wards.map((w) => [w.id, w.name]))),
    btn(ui.picks.askWard ? 'Save: ward bed asked for' : 'Pick a ward', 'ospeli_critcare_ward_bed_asked', () => act('ospeli_critcare_ward_bed_asked', { code: x.code, wardId: ui.picks.askWard }, 'Ward bed asked for.'), { test: 'save-ward', disabled: !ui.picks.askWard }),
    btn('Cancel', null, (e) => { toggle(k); redraw(e); }, { cls: 'btn btn-ghost' }));
}

// ---------------------------------------------------------------- Step-down tracker
function stepdownScreen(ctx, b, m, act) {
  const lim = b.picks.stepDownLimitHours;
  const out = [h('p', { class: 'cc-decides' }, `${DECIDES} Longest wait first. Over ${lim} hours is marked (an example setting, not a standard).`)];
  const list = h('ul', { class: 'cc-rows', 'data-test': 'stepdown' });
  for (const r of b.ready) {
    const ward = r.wardId ? b.wards.find((w) => w.id === r.wardId)?.name || r.wardId : null;
    const li = h('li', { class: `card cc-row${r.overLimit ? ' cc-over' : ''}`, 'data-code': r.code },
      h('p', { class: 'cc-row-head' }, h('b', {}, r.label), ` · ${r.bedWord} · waiting ${fmtWait(r.waitMinutes)}`, r.overLimit ? h('span', { class: 'pill cc-over-pill' }, `Over ${lim} h`) : null),
      h('p', { class: 'meta' }, ward ? `Ward bed asked for: ${ward} at ${whenSince(r.wardAskedAt, b.asOf, b.offsetMinutes)}` : 'No ward bed asked for yet'),
      r.offeredAt ? h('p', { class: 'cc-offered', 'data-test': 'offered' }, `Ward bed offered: ${wardName(b, r.offeredWardId)} at ${whenSince(r.offeredAt, b.asOf, b.offsetMinutes)}`) : null);
    const acts = h('div', { class: 'cc-acts' });
    if (r.wardId && !r.offeredAt && can(ctx.role, 'ospeli_critcare_ward_bed_offered')) acts.append(offerWard(b, r, act));
    if (can(ctx.role, 'ospeli_critcare_ward_bed_asked')) acts.append(askWard(b, { code: r.code, wardId: r.wardId }, act));
    if (mayUndo(ctx.role, r.undo)) acts.append(undoBtn(r.undo, act, UNDO_WHAT[r.undo.type]));
    li.append(acts);
    list.append(li);
  }
  out.push(b.ready.length ? list : h('p', { class: 'meta', 'data-test': 'stepdown' }, 'Nobody is waiting to step down.'));
  out.push(h('p', { class: 'meta' }, 'The patient flow coordinator finds the ward bed on the bed board. This list does not book a bed there.'));
  // The coordinator's own measure, worked out again from the record.
  const wo = m?.kpis.find((x) => x.id === 'cc-ward-offer');
  if (wo) out.push(h('section', { class: 'section' }, h('h2', {}, 'Measure, last 30 days'), h('ul', { class: 'cc-kpis', 'data-test': 'stepdown-kpis' },
    h('li', { class: 'card cc-kpi', 'data-kpi': wo.id }, h('p', { class: 'cc-kpi-name' }, wo.name), h('p', { class: 'cc-kpi-value' }, hrs(wo.value)),
      h('p', { class: 'meta' }, `${wo.n} ward beds offered. Asked for, no offer yet: ${wo.waiting}.`),
      h('details', { class: 'cc-more' }, h('summary', {}, 'How it is worked out'), h('p', {}, wo.definition), h('p', {}, `Leaves out: ${wo.leavesOut}`), h('p', {}, `Source: ${wo.source}`), h('p', {}, wo.targetText))))));
  return out;
}

// ---------------------------------------------------------------- Critical care board (manager)
function boardScreen(ctx, b, m, act) {
  const c = b.counts;
  const stat = (label, v, test, warn = false) => h('div', { class: `stat${warn ? ' cc-warn' : ''}`, 'data-test': test }, h('b', {}, String(v)), h('span', {}, label));
  const out = [h('div', { class: 'cc-stats' }, stat('open', c.open, 'open'), stat('staffed', c.staffed, 'staffed'), stat('occupied', c.occupied, 'occupied'), stat('free and staffed', c.staffedFree, 'free'),
    stat('occupied, not staffed', c.occupiedNotStaffed, 'occupied-not-staffed', c.occupiedNotStaffed > 0), stat('ready to step down', b.ready.length, 'ready'), stat('waiting for a bed', b.referrals.length, 'waiting'), stat('closed', c.closed, 'closed'))];
  out.push(h('p', { class: 'meta' }, 'Right now. The measures below are averages over the last 30 days.'));
  // Measures.
  const k = Object.fromEntries(m.kpis.map((x) => [x.id, x]));
  const occ = k['cc-occupancy']; const sd = k['cc-step-down-delay']; const oh = k['cc-out-of-hours']; const ta = k['cc-turned-away']; const bw = k['cc-bed-wait'];
  const tile = (x, value, more) => h('li', { class: 'card cc-kpi', 'data-kpi': x.id }, h('p', { class: 'cc-kpi-name' }, x.name), h('p', { class: 'cc-kpi-value' }, value), more ? h('p', { class: 'meta' }, more) : null,
    h('details', { class: 'cc-more' }, h('summary', {}, 'How it is worked out'), h('p', {}, x.definition), h('p', {}, `Leaves out: ${x.leavesOut}`), h('p', {}, `Source: ${x.source}`), h('p', {}, x.targetText)));
  out.push(h('section', { class: 'section' }, h('h2', {}, 'Measures, last 30 days'), h('ul', { class: 'cc-kpis', 'data-test': 'kpis' },
    tile(occ, pct(occ.value), h('span', { class: occ.staffedValue > 1 ? 'cc-coral' : '' }, `Over staffed beds: ${pct(occ.staffedValue)}${occ.staffedValue > 1 ? '. Over 100% means patients were in beds without staff.' : ''}`)),
    tile(sd, hrs(sd.value), `${sd.n} moves to a ward timed; ${sd.overLimit} over ${b.picks.stepDownLimitHours} h; ${sd.noReady} with no "ready" recorded (left out).`),
    tile(oh, pct(oh.value, oh.numerator, oh.denominator), `${oh.numerator} of ${oh.denominator} moves to a ward.`),
    tile(ta, pct(ta.value, ta.numerator, ta.denominator), `${ta.numerator} turned away of ${ta.denominator}. Transfers out for no bed or no staff: ${ta.transfersOut}.`),
    tile(bw, hrs(bw.value), `${bw.n} admissions.`))));
  // Guide.
  const g = b.guide;
  const guide = h('section', { class: 'section card', 'data-test': 'guide' }, h('h2', {}, `Guide: ${g.on ? 'on' : 'off'}`),
    h('p', { class: 'meta' }, 'Two fixed rules that suggest. A person decides. With the guide off everything else works the same.'));
  if (g.on) {
    if (!g.suggestions.length) guide.append(h('p', {}, 'Nothing to suggest now.'));
    for (const s of g.suggestions) {
      guide.append(h('div', { class: 'cc-sugg', 'data-rule': s.rule }, h('p', {}, h('b', {}, s.words)),
        s.codes ? h('p', {}, s.codes.map((x) => `${x.label} ${fmtWait(x.waitMinutes)}`).join(' · ')) : null,
        s.recent && !s.silent ? h('p', {}, `Last 30 days ${s.recent.numerator} of ${s.recent.denominator}; the 30 days before ${s.before.numerator} of ${s.before.denominator}.`) : null,
        h('p', { class: 'meta' }, `Basis: ${s.basis}`)));
    }
  }
  guide.append(h('details', { class: 'cc-more' }, h('summary', {}, 'The rules and their basis'), ...g.rules.map((r) => h('p', {}, h('b', {}, r.words), ' ', r.basis))));
  if (can(ctx.role, 'ospeli_critcare_guide_set')) guide.append(btn(g.on ? 'Switch the guide off' : 'Switch the guide on', 'ospeli_critcare_guide_set', () => act('ospeli_critcare_guide_set', { on: !g.on }, `Guide ${g.on ? 'off' : 'on'}.`), { cls: 'btn btn-ghost', test: 'guide-switch' }));
  else guide.append(h('p', { class: 'meta' }, `${roleNames('ospeli_critcare_guide_set')} can switch the guide on or off.`));
  out.push(guide);
  // Beds at a glance.
  out.push(h('section', { class: 'section' }, h('h2', {}, 'Beds by state'), h('ul', { class: 'cc-glance' }, b.beds.map((x) => h('li', { class: `cc-glance-bed${x.closed ? ' cc-closed' : ''}${x.code && !x.staffed ? ' cc-warn' : ''}` },
    h('b', {}, x.word), h('span', {}, x.closed ? 'Closed' : x.code ? (x.readyAt ? 'Ready to step down' : 'Occupied') : x.heldFor ? 'Held' : 'Free'), h('span', {}, x.closed ? '' : x.staffed ? 'Staffed' : 'Not staffed'))))));
  out.push(h('p', { class: 'meta cc-note' }, b.note));
  return out;
}

function plannedScreen() {
  return [h('p', { class: 'card notice cc-planned', 'data-test': 'coming-later' }, 'Coming later: beds booked for planned surgery today and tomorrow, confirmed or at risk. This needs the theatres module. No numbers are shown until it is built.')];
}

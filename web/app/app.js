// Ospeli app shell: storage, the department chip, the dock and routing (navigation v2:
// ospeli/ospeli docs/design/navigation-v2.md). The role is set under Me (modules/me.js).
import { keepClearOfDock } from './modules/dock-clear.js';
import { Core, STORED_NEWER, STORED_UNREADABLE } from './core/core.js';
import { openStorage } from './core/db.js';
import { roleById, POLYCLINIC_ROLES, PILOT_ROLES } from './core/model.js';
import { MODULES, moduleById, parseRoute, NOT_AT_EXAMPLE, notHereAt } from './modules/registry.js';
import { renderSoon, renderNotHere, renderNotInVersion } from './modules/soon.js';
import { startSyntheticHospital, currentHour, setupUnfinished, EXAMPLES, siteShape, sitePilot } from './core/example-site.js';
import { installDialogTapGuard, h } from './modules/ui.js';
import { DEPARTMENTS, departmentById, departmentShort, departmentForRole, ME_PAGES, ROLE_GROUPS } from './modules/departments.js';
import { installRibbon } from './modules/ribbon.js';
import { suggestSetup } from './core/setup.js';
import { firstExample, linkOpen, linkWants, fromPublicPage, onlyLooked, needsLook, LOOK_STORE, FIRST_OPEN, FIRST_FILES, firstWalksFile, plainOpen } from './modules/first-open.js';
import { coldOpenHash } from './modules/role-home.js';
import { practiceList, addPracticePatients } from './modules/practice.js';
import { setSiteClock, siteOffsetMinutes, siteHHMM, siteDate } from './core/site-clock.js';
import { clockJumpWatch, clockJumpWords, CLOCK_JUMP_ACTION, clockJumpDetail } from './core/clock-jump.js';

const $ = (sel) => document.querySelector(sel);
// The commands (core/command-registry.js, with every module's own and the shared ones) are most of the
// app's code. They load when first used, and right after the first screen at the latest, not before
// the app's first line runs (first open on a cheap phone, swarm 4 Dec): on a slow processor, reading
// them beside the storage only slows both. Every use waits for them. So do the agents' proposals (modules/proposals.js) and the
// example hospital's history (core/generator.js), which load the commands too.
// Before "ready" only the core's commands and the groups the first screen runs come in; the rest
// (every module's pack and the shared commands) right after it, and html[data-commands="all"] says
// they are in (loadRest; pilot-1 cold-start gate, panel 16 Dec item 3). A command run sooner waits
// for its own group (runCommand), so nothing answers differently.
let commands = null;
let commandsLoading = null;
// On a busy phone the browser can drop one of these module fetches, even one the service worker
// answers from the saved release (ospeli/ospeli#449: "Ospeli could not start" after a reload, 1 in 3
// on the test runner). One dropped file must not stop the app: ask twice more before giving up, and
// a later use asks afresh. The pause is a real one (the page's own clock may be stood still in tests).
const COMMANDS_TRIES = 3;
// How many times this page asked for the command files before giving up (0: it never gave up).
// Kept beside the start-again mark, so a start that needed a fresh page says how hard this page
// tried first; some browsers ask the network once and fail the later tries themselves (#449).
let commandsTriesFailed = 0;
async function importCommands() {
  for (let tries = 1; ; tries += 1) {
    try { return await import('./core/command-registry.js'); } catch (err) {
      if (tries >= COMMANDS_TRIES) { commandsTriesFailed = tries; throw err; }
      await new Promise((resolve) => { setTimeout(resolve, 200 * tries); });
    }
  }
}
const loadCommands = () => (commandsLoading ||= importCommands().then((m) => { commands = m; return m; }, (err) => { commandsLoading = null; throw err; }));
// The rest of the commands, after "ready". A dropped file is asked for twice more, as above; when every
// try fails the app opens itself afresh once (#449), as it does for a failed start.
async function loadRest() {
  for (let tries = 1; ; tries += 1) {
    try { await commands.loadAllCommands(); document.documentElement.dataset.commands = 'all'; return; } catch (err) {
      // No connection (the phone lost it just after opening, before the release is saved on it): the
      // rest cannot come in now, and opening the app afresh would put the browser's own "no internet"
      // page in its place. Asked for again once the connection is back (#86 flaky at 390 px, 17 Dec).
      if (navigator.onLine === false) { window.addEventListener('online', () => loadRest(), { once: true }); return; }
      if (tries >= COMMANDS_TRIES) { commandsTriesFailed = tries; console.error(err); startAgainOnce(err); return; }
      await new Promise((resolve) => { setTimeout(resolve, 200 * tries); });
    }
  }
}
const main = $('#main');
keepClearOfDock(main);
let cleanup = null;
let toastTimer = null;
let routeToken = 0;

// A short message over the hospital row of the top bar. `ms`: how long it shows (a brief note after
// a tap on the walk ribbon shows for less, #182 item 12).
// In practice nothing is saved, so no message may say it was (ospeli/ospeli#377): each one starts
// "Practice:", "recorded" becomes "done", and it ends "Not saved." unless it says so already.
export function practiceWords(msg) {
  if (/^Practice\b/.test(msg)) return msg;
  const body = String(msg).replace(/^Saved\b\s*/, 'Logged ').replace(/\brecorded\b/gi, 'done').replace(/\s+$/, '');
  return `Practice: ${body}${/[.!?]$/.test(body) ? '' : '.'}${/not saved/i.test(body) ? '' : ' Not saved.'}`;
}
// A change kept on the phone to send later (core/site.js QUEUED) is not lost: whatever screen it was
// made on, the message says it is kept, never "Not saved" (#351 item 4).
const keptWords = (msg) => String(msg).replace(/^Not saved\. Waiting to send: kept on this device /, 'Not sent yet: kept on this phone ');
export function toast(said, ms = 3200) {
  const t = $('#toast'); const msg = keptWords(said);
  t.textContent = document.documentElement.dataset.practice === 'on' ? practiceWords(msg) : msg;
  placeToast(t);
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

// Issue #229: the data badge ("Made-up data") is the one sign that the figures are example data, so
// a message never covers it. A message that fits on one line beside the badge (over the hospital's
// name) sits there, in the row; on a wide screen one that fits in two lines beside the badge without
// leaving the top bar sits there too; a longer one sits just under the badge, across the whole row,
// so it still fits in two lines (issue #37). Measured each time, for every message.
const TOAST_GAP = 8;
function placeToast(t) {
  const row = t.parentElement; const badge = $('#synthetic-badge');
  Object.assign(t.style, { left: '', right: '', top: '', maxWidth: '', whiteSpace: '' });
  if (!row || !badge || !badge.getClientRects().length || !row.getClientRects().length) return;
  const r = row.getBoundingClientRect(); const b = badge.getBoundingClientRect();
  const before = b.left - r.left - TOAST_GAP; const after = r.right - b.right - TOAST_GAP;
  t.style.whiteSpace = 'nowrap';
  const wide = t.getBoundingClientRect().width;
  t.style.whiteSpace = '';
  if (wide <= Math.max(before, after)) {
    Object.assign(t.style, before >= after ? { left: '0px', right: 'auto', maxWidth: `${before}px` } : { left: 'auto', right: '0px', maxWidth: `${after}px` });
    return;
  }
  // A wide screen has room beside the badge for a longer message in two lines, still inside the top
  // bar, so it covers nothing in the page (the top of Now on a first open, design audit 28 Nov, #37).
  Object.assign(t.style, before >= after ? { left: '0px', right: 'auto', maxWidth: `${before}px` } : { left: 'auto', right: '0px', maxWidth: `${after}px` });
  const bar = t.closest('.topbar');
  if (bar && t.getBoundingClientRect().bottom <= bar.getBoundingClientRect().bottom) return;
  Object.assign(t.style, { left: '0px', right: '0px', top: `${b.bottom - r.top + 4}px`, maxWidth: '' });
}

// Issue #52, in navigation v2: the Journey page says where an agent's proposal is waiting for this
// role (a count on the module's chip), and the dock's Journey item carries the total. Redrawn after
// every page change (a role change routes too) and whenever a proposal is made or decided.
let countToken = 0;
function countTag(a, n, words) {
  let tag = a.querySelector('.nav-count');
  if (!n) { tag?.remove(); return; }
  if (!tag) { tag = document.createElement('span'); tag.className = 'nav-count'; a.append(tag); }
  tag.textContent = String(n);
  tag.setAttribute('aria-label', words);
}
async function showWaiting(ctx) {
  const token = ++countToken;
  // Counted from the whole event log only: boot calls this again once it is in.
  if (!ctx.core.historyComplete) return;
  const { waitingDecisions, proposalWords } = await import('./modules/proposals.js');
  const { modules, total } = await waitingDecisions(ctx);
  if (token !== countToken) return;
  for (const a of document.querySelectorAll('#main .journey a[data-module]')) {
    const n = modules.find((x) => x.id === a.dataset.module)?.count || 0;
    countTag(a, n, `${proposalWords(n)} waiting for your decision`);
  }
  countTag($('#dock [data-dock="journey"]'), total, `${proposalWords(total)} waiting for your decision`);
}

// The role (job title) is set under Me (modules/me.js calls this). The same role chosen again
// changes nothing: no event, and the page is not drawn again under the person's hands (issue #95).
async function setRole(ctx, to, { why = null, say = null } = {}) {
  // A role a person chose (not one a department gave) is theirs: a department chosen later keeps it (#177 item 6).
  if (why !== 'department' && roleById(to)) { ctx.roleChosen = true; if (ctx.roleGiven && !ctx.site) { ctx.roleGiven = false; await ctx.core.setMeta(ROLE_GIVEN, false); } }
  if (!roleById(to) || to === ctx.role || ctx.site) return;
  const from = ctx.role;
  ctx.role = to;
  document.documentElement.dataset.role = to;
  await ctx.core.setMeta('role', to);
  await ctx.core.record(to, 'role.changed', null, why ? { from, to, why } : { from, to });
  toast(say || `Role: ${roleById(to).name}`);
  route(ctx);
}

// The department chip and its sheet (navigation v2). The department is where a person works; it
// is kept on this device. A first open asks for it; the chip changes it at any time.
function showDepartment(ctx) {
  const d = departmentById(ctx.department);
  $('#dept-name').textContent = d ? departmentShort(d) : 'Department';
  $('#dept-btn').setAttribute('aria-label', d ? `Department: ${d.name}. Change department` : 'Choose your department');
  if (d) document.documentElement.dataset.department = d.id; else delete document.documentElement.dataset.department;
}
// `walk`: "Walk a visit now" on the first-open sheet (#187 item 1): the department is set and the
// page drawn is Before you walk, the same place the homepage's "Try a walk" opens, in one tap.
async function setDepartment(ctx, id, { walk = false } = {}) {
  const d = departmentById(id);
  if (!d) return;
  if (walk && location.hash !== WALK_HASH) history.pushState(null, '', WALK_HASH);
  const from = ctx.department;
  // #464: a role a department or the example gave (nobody chose it under Me) follows the chip to a
  // department it does not belong to, the same way the first-open sheet gives it: the two agree.
  const firstRole = !ctx.site && (!ctx.roleChosen || (ctx.roleGiven && !(ROLE_GROUPS[d.id] || []).includes(ctx.role)));
  // On a first open one message says what happened, the role included (#166 item 4).
  const said = firstRole && roleById(d.role) ? `${departmentShort(d)}. Role set to ${roleById(d.role).name}; change it under Me` : `Department: ${departmentShort(d)}`;
  // Chosen: the first-open sheet does not ask again on the next open (#464).
  if (ctx.firstAsk) { ctx.firstAsk = false; firstAskDone(ctx); }
  if (id !== from) {
    ctx.department = id;
    showDepartment(ctx);
    await ctx.saveDepartment(id, from);
    toast(said);
  }
  // A device where nobody has chosen a role yet starts with the department's usual one, so an
  // imaging department does not open as a ward nurse (UX review 22 Nov, finding 1). It is changed under Me.
  ctx.roleChosen = true;
  if (firstRole && !ctx.roleGiven) { ctx.roleGiven = true; await ctx.core.setMeta(ROLE_GIVEN, true); }
  if (firstRole && d.role !== ctx.role) { await setRole(ctx, d.role, { why: 'department', say: said }); return; }
  if (firstRole) await ctx.core.setMeta('role', ctx.role);
  if (id !== from || walk) route(ctx);
}
// Welcome setup (modules/welcome.js, core/setup.js): the three answers set this phone in one go.
// A person's own tap on "Open my first page"; never an agent's (there is no command for it).
// Where the phone holds the other example site, that site is loaded in its place first, as on the
// Data page; the page says so beside the button. Then the job's first page opens.
async function applySetup(ctx, answers, { byLink = false } = {}) {
  const s = suggestSetup(answers);
  if (ctx.site || s.step !== 'ready') return false;
  firstAskDone(ctx); // the three answers include where the person works (#464)
  const { core } = ctx;
  const place = s.place.id; const department = s.department.id; const role = s.role.id;
  // A clinic's own setup (P23) is neither example: choosing either loads it in place of the own setup.
  const have = (await core.getMeta('generator'))?.example || ((await core.getMeta('own-site', null)) ? 'own' : 'hospital');
  const note = { place, department, role, firstPage: s.ready.firstPage.id, ...(byLink ? { byLink: true } : {}) };
  if (have !== place) {
    main.innerHTML = `<p class="loading">Loading ${s.place.site} (example data)…</p>`;
    await core.reset(role);
    const { loadSyntheticHospital } = await import('./core/generator.js');
    const res = await loadSyntheticHospital(core, { end: currentHour(), example: place });
    await core.record(role, 'data.synthetic-loaded', null, { seed: res.meta.seed, end: res.meta.end, ...(res.meta.example ? { example: res.meta.example } : {}) });
    await core.setMeta('role', role);
    await core.setMeta('department', department);
    await core.record(role, 'setup.finished', null, note);
    history.replaceState(null, '', `#/${s.ready.firstPage.id}`);
    location.reload();
    return true;
  }
  const from = ctx.department; const was = ctx.role;
  ctx.roleChosen = true; ctx.roleGiven = false; ctx.firstAsk = false;
  await core.setMeta(ROLE_GIVEN, false);
  if (department !== from) { ctx.department = department; showDepartment(ctx); await ctx.saveDepartment(department, from); }
  ctx.role = role;
  document.documentElement.dataset.role = role;
  await core.setMeta('role', role);
  if (role !== was) await core.record(role, 'role.changed', null, { from: was, to: role, why: 'setup' });
  await core.record(role, 'setup.finished', null, note);
  const to = `#/${s.ready.firstPage.id}`;
  if (location.hash === to) route(ctx); else location.hash = to;
  return true;
}
// Pilot pack P23 (ospeli/ospeli#360): a clinic's own setup, from the Welcome page's four steps
// (core/own-setup.js). A person's own tap on "Finish setup"; there is no command for it, so never an
// agent's. Everything on this phone is replaced (the Welcome page asks first where a person entered
// anything), the clinic's places are stored, and the rest goes through the same commands a clinic
// manager uses: the weekly clinic pattern in opening hours, this week's clinics from it, and the
// long-wait limit of the clinic queue (P9). The data is the site's own, so it is not marked synthetic.
// Then the clinic queue opens, for the role the phone had before (#420): a receptionist's phone stays
// the receptionist's, with Call in. The long-wait setting and the clinics stay the Outpatient manager's
// (#394); the setup.finished row is the role the phone keeps, with `settingsAs` naming the manager (#495:
// a trail that named the manager on a receptionist's or nurse's phone was a wrong record).
// A phone whose role the clinic does not have (a ward role) opens as the Outpatient manager.
async function applyOwnSetup(ctx, answers, { phoneRole = null } = {}) {
  const own = await import('./core/own-setup.js');
  const problem = own.ownProblem(answers);
  if (problem) throw new Error(problem);
  if (ctx.site || ctx.core.practice) return false;
  const { core } = ctx;
  const a = own.ownAnswers(answers);
  const role = 'outpatient-manager'; // who sets a clinic up: the role that plans clinics and sets the limit
  const roles = own.OWN_PILOT ? PILOT_ROLES : POLYCLINIC_ROLES; // the pilot release keeps a pilot role only
  const keep = roles.includes(ctx.role) ? ctx.role : role; // who uses this phone afterwards (#420)
  // #420 (r12): the clinic lead's own phone, picked on the last step ("Who uses this phone?").
  const after = roles.includes(phoneRole) ? phoneRole : keep;
  // #383 r5: the phone opens where its role starts, as a cold open does: a cleaner's on My team's
  // jobs, a stores assistant's on Stores; the clinic roles on the clinic queue, as before.
  const home = roleById(after)?.home;
  const landing = home && roleById(after).startsOnHome && home !== 'clinics' ? home : 'clinics';
  const name = own.ownName(a.sites);
  main.replaceChildren(h('p', { class: 'loading', 'data-setup': '' }, `Setting up ${name}…`));
  await core.reset(role);
  // #439: a set-up taken from another phone's weekly file keeps that phone's offset, so both phones'
  // places are the same and their weekly files combine.
  const offsetMinutes = Number.isInteger(answers.offsetMinutes) ? answers.offsetMinutes : -new Date(core.now()).getTimezoneOffset();
  ctx.role = role; ctx.roleChosen = true;
  document.documentElement.dataset.role = role;
  await core.setMeta('role', role);
  await own.writeOwnSetup(core, a, { offsetMinutes, run: ctx.run });
  await core.setMeta('department', 'outpatients');
  await core.record(after, 'setup.finished', null, { own: true, settingsAs: role, sites: a.sites.length, days: a.days, opens: a.opens, closes: a.closes, clinics: a.clinics, ...(a.clinicTimes ? { clinicTimes: a.clinicTimes } : {}), ...(a.places ? { places: a.places } : {}), waitLimit: a.waitLimit, firstPage: landing });
  if (after !== role) await core.setMeta('role', after);
  history.replaceState(null, '', landing === 'clinics' ? '#/clinics/queue' : `#/${landing}`);
  location.reload();
  return true;
}
const WALK_HASH = '#/process/walk';
// On a first open (no department yet) each department has a second way out beside it, "Walk a visit
// now" (#187 item 1). Not when the page is already the walk (the homepage's "Try a walk"), where the
// department alone goes there, and not when the department is changed later from the chip.
// `first` (#431): a new phone whose example site gave it a department (Example Polyclinic: Outpatients)
// is still asked, once, as a first open: the same sheet, the walk beside each department and the
// setup line. "Not now" keeps the department it was given, so the clinic queue under it stays (P1).
function openDepartments(ctx, { first = false } = {}) {
  const sheet = $('#dept-sheet');
  const asking = first || !ctx.department;
  const chosen = first ? null : ctx.department;
  const offerWalk = asking && parseRoute(location.hash).id !== 'process';
  delete sheet.dataset.picked;
  if (asking) sheet.dataset.asking = first ? 'first' : 'true'; else delete sheet.dataset.asking;
  $('#dept-sheet').classList.toggle('has-walk', offerWalk);
  const given = first ? departmentById(ctx.department) : null;
  const keep = given ? ` "Not now" keeps ${departmentShort(given)}.` : '';
  $('#dept-why').textContent = offerWalk
    ? `Tap your department to see its pages. Or tap "Walk a visit now" beside it to time one patient's visit straight away.${keep} You can change the department at any time at the top of the screen.`
    : `Ospeli shows your department's pages and words first.${keep} You can change this at any time at the top of the screen.`;
  const pickIt = (id, how) => { sheet.dataset.picked = 'true'; sheet.close(); setDepartment(ctx, id, how); };
  $('#dept-list').replaceChildren(...DEPARTMENTS.map((d) => {
    const pick = h('button', { type: 'button', class: `dept-opt${d.id === chosen ? ' is-on' : ''}`, 'data-dept': d.id,
      'aria-pressed': String(d.id === chosen), onclick: () => pickIt(d.id) },
    h('span', { class: 'dept-opt-name' }, d.name), h('span', { class: 'dept-opt-hint' }, d.hint),
    d.id === chosen ? h('span', { class: 'dept-opt-on' }, 'Chosen') : null);
    if (!offerWalk) return pick;
    return h('div', { class: 'dept-row' }, pick,
      h('button', { type: 'button', class: 'dept-walk', 'data-dept-walk': d.id, 'aria-label': `Walk a visit now, in ${d.name}`,
        onclick: () => pickIt(d.id, { walk: true }) }, 'Walk a visit now'));
  }));
  // A first open also offers the three-question setup (Adoption lead, 5 Dec 2026): one line above the list.
  const setup = $('#dept-setup');
  if (setup) { setup.hidden = !asking || !!ctx.site; setup.onclick = () => { sheet.dataset.picked = 'true'; sheet.close(); }; }
  if (!sheet.open) sheet.showModal();
}
// #431: a first-open sheet closed without an answer ("Not now", Escape, a tap outside it) is kept on
// this device, so it does not open by itself again; the department chip still opens it.
const NOT_NOW = 'department-not-now';
// #464: a new phone's first-open sheet asks again on every open until it is answered: a department
// chosen, or closed by a person ("Not now", Escape, a tap outside it). A reload is not an answer.
// Kept in localStorage, written at once, so a reload straight after an answer never asks again.
const FIRST_ASK = 'ospeli-department-first-ask';
function firstAskSet() { try { localStorage.setItem(FIRST_ASK, '1'); } catch { /* blocked: asked once, as before */ } }
// Not in practice: a department chosen there is thrown away with it.
function firstAskDone(ctx) { if (ctx.core.practice) return; try { localStorage.removeItem(FIRST_ASK); } catch { /* blocked */ } }
function firstAskPending() { try { return localStorage.getItem(FIRST_ASK) === '1'; } catch { return false; } }
// #464: the role on this phone was given by a department or the example (true), not chosen under Me.
const ROLE_GIVEN = 'role-given';
// The sheet opens by itself only on a first open: a new phone's once, or a device with no department
// whose person has not said "Not now". Never over the Welcome page, which asks the same thing.
async function askDepartment(ctx, { first = false } = {}) {
  if (first && !(ctx.firstAsk === 'again' && parseRoute(location.hash).id === 'welcome')) { openDepartments(ctx, { first: true }); return; }
  if (ctx.department || parseRoute(location.hash).id === 'welcome') return;
  if ((await ctx.core.getMeta(NOT_NOW, null)) === true) return;
  openDepartments(ctx);
}
function buildShell(ctx) {
  showDepartment(ctx);
  document.documentElement.dataset.role = ctx.role;
  $('#dept-btn').addEventListener('click', () => openDepartments(ctx));
  // A tap on the dimmed page behind the sheet closes it, as Escape does.
  // The answer is kept in the tap itself, before close(): the dialog's own "close" event comes a task
  // later, and a reload in between asked again (main run 48806330020, first-open-431 at 360x740).
  $('#dept-sheet').addEventListener('click', (e) => { if (e.target === e.currentTarget) { notNow(e.currentTarget); e.currentTarget.close(); } });
  // The same, said in words (#294): a tap outside the sheet closed it, and nothing told you.
  $('#dept-sheet [data-test="dept-close"]').addEventListener('click', () => { notNow($('#dept-sheet')); $('#dept-sheet').close(); });
  // Escape closes it too: kept when its "close" event comes. Once only: asking is cleared on the first.
  $('#dept-sheet').addEventListener('close', (e) => notNow(e.currentTarget));
  function notNow(sheet) {
    if (sheet.dataset.picked || !sheet.dataset.asking) return;
    // A new phone kept as it was given: its role is its own from here on, as after a reload.
    if (sheet.dataset.asking === 'first') ctx.roleChosen = true;
    delete sheet.dataset.asking;
    ctx.firstAsk = false;
    firstAskDone(ctx);
    // Marked on the page once it is kept, so a reload straight after cannot race the save (and a test can wait for it).
    Promise.resolve(ctx.core.setMeta(NOT_NOW, true)).then(() => { document.documentElement.dataset.deptNotNow = 'kept'; }, () => { /* asked again next time */ });
 
  }
  // A dialog that closes with nothing to go back to (it opened by itself, or the page was redrawn under it)
  // hands the focus to the page's heading, never to the top of the document (30 reviews, 25 Dec 2026).
  document.addEventListener('close', (e) => { if (e.target?.tagName === 'DIALOG') setTimeout(focusPage, 0); }, true);
  // "Sun 22 Nov · 21:00" in the device's own date form; on a narrow phone the day's name gives way.
  const tick = () => {
    // The site's own clock, not the phone's time zone (#370; core/site-clock.js).
    const now = Date.now();
    $('#top-time').replaceChildren(h('span', { class: 'top-day' }, `${siteDate(now, { weekday: 'short' })} `),
      h('span', { class: 'top-date' }, siteDate(now, { day: 'numeric', month: 'short' })), ' · ', h('span', { class: 'top-clock' }, siteHHMM(now)));
  };
  tick();
  setInterval(tick, 20000);
  redrawClock = tick;
  // #501 item 4: the phone's clock put back by 5 min or more: one line in the top bar until tapped away.
  const jumped = clockJumpWatch();
  setInterval(() => {
    const min = jumped();
    if (!min) return;
    // Written to this phone's log with the last tap on it, so Clinic day can mark a wait that ran across it.
    if (roleById(ctx.role)) ctx.core.recordAs({ type: 'human', role: ctx.role }, CLOCK_JUMP_ACTION, null, clockJumpDetail(min, ctx.core.lastEvent?.seq)).catch(() => {});
    let bar = document.querySelector('[data-test="clock-jump"]');
    if (!bar) {
      bar = h('div', { class: 'site-bar clock-jump', 'data-test': 'clock-jump' }, h('span', { role: 'status' }),
        ' ', h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'clock-jump-ok', onclick: () => { bar.hidden = true; fitTop(); } }, 'Got it'));
      $('.topbar').append(bar);
    }
    bar.firstChild.textContent = clockJumpWords(min, siteHHMM(Date.now()));
    bar.hidden = false;
    fitTop();
  }, 20000);
  // The walk ribbon (issue #179): a running walk shows on every page but the walk itself.
  ctx.ribbon = installRibbon(ctx, { toast });
  showPractice(ctx);
  showLook(ctx);
}

// The menu column starts under the top bar, which is taller while a line shows in it (the site's
// status, practice).
function fitTop() {
  if (document.querySelector('.topbar > .site-bar:not([hidden]), .topbar > .practice-bar:not([hidden])')) document.documentElement.style.setProperty('--top', `${$('.topbar').offsetHeight}px`);
  else document.documentElement.style.removeProperty('--top');
}

// Practice mode (ospeli/ospeli#343), switched on and off under Me. In practice the core saves
// nothing (core/core.js startPractice) and a connected device sends nothing (core/site.js run); a
// mango line in the top bar says so on every page. Leaving practice, or closing the app, throws the
// practice taps away; the role and department chosen before practice come back.
function showPractice(ctx) {
  const on = ctx.core.practice;
  let bar = document.querySelector('[data-test="practice-bar"]');
  if (!bar && on) {
    bar = h('div', { class: 'practice-bar', 'data-test': 'practice-bar' },
      h('span', { role: 'status' }, 'Practice: nothing is saved.'),
      h('button', { type: 'button', class: 'btn btn-ghost practice-leave', 'data-test': 'practice-leave', onclick: () => setPractice(ctx, false) }, 'Leave', h('span', { class: 'practice-word' }, ' practice')),
      // #381: the role's list of things to try, under the line (hidden for a role with none).
      h('details', { class: 'practice-list', 'data-test': 'practice-list', hidden: true }));
    $('.topbar').append(bar);
  }
  if (bar) bar.hidden = !on;
  if (on) document.documentElement.dataset.practice = 'on'; else delete document.documentElement.dataset.practice;
  fitTop();
}

// Practice ends by itself (ospeli/ospeli#381): after 15 minutes with no tap the phone asks "Still
// practising?"; with no answer in 2 more minutes it leaves practice, throwing the practice taps away,
// so a receptionist who started practice and then served real patients loses at most those minutes.
const PRACTICE_IDLE_MS = 15 * 60e3;
const PRACTICE_ASK_MS = 2 * 60e3;
function practiceIdle(ctx) {
  let idleTimer = null; let askTimer = null;
  const dlg = h('dialog', { class: 'sheet practice-idle', 'data-test': 'practice-idle', 'aria-labelledby': 'practice-idle-h' });
  const close = () => { clearTimeout(askTimer); askTimer = null; if (dlg.open) dlg.close(); };
  const leave = () => { stop(); setPractice(ctx, false, 'Practice ended: no tap for 17 minutes. Nothing from practice was kept.'); };
  const ask = () => {
    if (!ctx.core.practice) return;
    dlg.replaceChildren(
      h('h2', { id: 'practice-idle-h' }, 'Still practising?'),
      h('p', {}, 'No tap for 15 minutes. Practice ends in 2 minutes if nobody answers, and nothing from practice is kept.'),
      h('div', { class: 'actions' },
        h('button', { type: 'button', class: 'btn', 'data-test': 'practice-keep', onclick: () => { close(); arm(); } }, 'Keep practising'),
        h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'practice-idle-leave', onclick: () => { close(); leave(); } }, 'Leave practice')));
    if (!dlg.isConnected) document.body.append(dlg);
    if (!dlg.open) dlg.showModal();
    askTimer = setTimeout(() => { close(); leave(); }, PRACTICE_ASK_MS);
  };
  const arm = () => { clearTimeout(idleTimer); idleTimer = setTimeout(ask, PRACTICE_IDLE_MS); };
  const tapped = () => { if (!askTimer) arm(); }; // while asking, only an answer counts
  dlg.addEventListener('cancel', (e) => { e.preventDefault(); close(); arm(); }); // Escape: keep practising
  const EVENTS = ['pointerdown', 'keydown'];
  for (const ev of EVENTS) document.addEventListener(ev, tapped, true);
  function stop() { clearTimeout(idleTimer); close(); for (const ev of EVENTS) document.removeEventListener(ev, tapped, true); dlg.remove(); }
  arm();
  return stop;
}

async function setPractice(ctx, on, endWords = 'Practice ended. Nothing from practice was kept.') {
  if (on) {
    const from = { role: ctx.role, department: ctx.department, roleGiven: ctx.roleGiven };
    await ctx.historyDone; // a first visit's own trail entries are real: written before practice begins
    if (!(await ctx.core.startPractice())) return;
    ctx.practiceFrom = from;
    // #381: practice patients (codes only) on today's clinic, for a role with something to try there.
    try { await addPracticePatients(ctx.core, ctx.role); } catch (err) { console.warn('practice patients', err); }
    ctx.practiceStop = practiceIdle(ctx);
  } else {
    if (!(await ctx.core.endPractice())) return;
    ctx.practiceStop?.(); ctx.practiceStop = null;
    // The page drawn in practice shows practice patients and taps that are now thrown away: take it
    // off screen at once, so none of it can be read or tapped while the page is drawn again below
    // (a page with more to read, such as the Clinic queue's past days, #454, takes longer to draw).
    main.replaceChildren();
    const from = ctx.practiceFrom;
    ctx.practiceFrom = null;
    if (from) {
      ctx.role = from.role; ctx.department = from.department; ctx.roleGiven = from.roleGiven;
      document.documentElement.dataset.role = ctx.role;
      showDepartment(ctx);
    }
  }
  showPractice(ctx);
  ctx.practiceListStop?.(); ctx.practiceListStop = null;
  const box = document.querySelector('[data-test="practice-list"]');
  if (on && box) ctx.practiceListStop = practiceList(ctx.core, ctx.role, box, { onChange: fitTop });
  else if (box) box.hidden = true;
  fitTop();
  // Starting needs no message: the line in the top bar says it. Ending does, as the line goes.
  if (!on) toast(endWords);
  route(ctx);
}
// Which dock item a page belongs to: its own, or Journey for a module page reached from there.
function dockFor(id, rest) {
  if (id === 'home') return 'home';
  if (id === 'process') return rest[0] === 'walk' ? 'walk' : 'maps';
  if (id === 'me' || id === 'welcome' || ME_PAGES.includes(id)) return 'me';
  return 'journey';
}

installDialogTapGuard(); // issue #147: a quick extra tap never falls through a closed dialog

// Issue #108 part 1: a new release took over while this page was open (sw.js). The files already
// loaded are the old ones and the next page's file would be a new one, so the next change of page
// starts the app again on the new release, before any new module is loaded. Nothing is lost:
// what a person saved is in storage.
let newRelease = false;
if (navigator.serviceWorker?.controller) navigator.serviceWorker.addEventListener('controllerchange', () => { newRelease = true; });

// A page's own code is fetched the first time the page opens. Until the app has saved itself on
// this device (the service worker, a few seconds after a first open), a page opened with no
// connection cannot be fetched: the browser refuses it (a TypeError) or, on a poor connection,
// never answers. Either way the page says so in plain words with "Try again", never an endless
// "Loading…" (design audit, 28 Nov). A page whose code arrives late is drawn when it arrives.
const PAGE_WAIT_MS = 8000;
class PageNotSaved extends Error {}
function loadPage(mod, late) {
  let timer;
  const loading = mod.load();
  const gaveUp = new Promise((_, no) => { timer = setTimeout(() => { loading.then(late, () => {}); no(new PageNotSaved('no answer')); }, PAGE_WAIT_MS); });
  return Promise.race([loading.catch((err) => { throw err instanceof TypeError ? new PageNotSaved(err.message) : err; }), gaveUp]).finally(() => clearTimeout(timer));
}
function notSaved(page, mod, ctx) {
  const again = h('button', { type: 'button', class: 'btn page-again', 'data-test': 'page-again',
    onclick: (e) => {
      e.currentTarget.disabled = true; e.currentTarget.textContent = 'Trying…';
      // A browser may remember that a page's code failed to load and not ask for it again until the
      // app is opened afresh, so with a connection "Try again" opens the app again on this page.
      // With no connection it only asks again: opening afresh could lose an app not yet saved here.
      if (navigator.onLine) location.reload(); else route(ctx);
    } }, 'Try again');
  page.replaceChildren(h('div', { class: 'card notice page-not-saved', 'data-test': 'page-not-saved', role: 'status' },
    h('h2', {}, mod.name),
    h('p', {}, 'This page is not saved on this device yet. Connect once, then open it again.'),
    h('p', { class: 'actions' }, again, ' ', h('a', { class: 'btn btn-ghost', href: '#/home' }, 'Go to Now'))));
}

async function route(ctx) {
  if (newRelease) { location.reload(); return; }
  const { id, rest } = parseRoute(location.hash);
  const mod = moduleById(id);
  const at = dockFor(id, rest);
  const exact = { home: 'home', journey: 'journey', me: 'me' }[id] === at || (id === 'process' && (at === 'walk' || !rest.length));
  for (const a of document.querySelectorAll('#dock a')) {
    if (a.dataset.dock === at) a.setAttribute('aria-current', exact ? 'page' : 'true'); else a.removeAttribute('aria-current');
  }
  if (typeof cleanup === 'function') { try { cleanup(); } catch { /* ignore */ } }
  cleanup = null;
  // Render off-screen, then swap in only if no newer navigation started meanwhile, so two
  // quick route changes can never stack two pages in <main>.
  const token = ++routeToken;
  // A page that fills cards in after it is on screen (Now, #427) hands over a promise for them.
  const countedBefore = ctx.counted;
  const page = document.createElement('div');
  page.className = 'page';
  document.title = `${mod.name} · Ospeli`;
  let pageCleanup = null;
  try {
    // An example site, or a clinic's own setup shaped like one (pilot pack P23, #360).
    // The pilot release (registry.js PILOT_MODULES): a page outside it says so, never breaks.
    const [shape, pilot] = await Promise.all([siteShape(ctx.core), sitePilot(ctx.core)]);
    const notHere = notHereAt(shape, pilot)[mod.id];
    if (pilot && notHere) renderNotInVersion(page, mod, notHere);
    else if (notHere) renderNotHere(page, mod, (await ctx.core.getMeta('generator', null))?.hospital || (await ctx.core.getMeta('own-site', null))?.name, notHere);
    else if (mod.load) {
      const view = await loadPage(mod, () => { if (token === routeToken && document.querySelector('[data-test="page-not-saved"]')) route(ctx); });
      pageCleanup = await view.render(page, { ...ctx, ...trackRuns(ctx.run), rest, pilot, toast, setRole: (to) => setRole(ctx, to), setUp: (answers, how) => applySetup(ctx, answers, how), setUpOwn: (answers, opts) => applyOwnSetup(ctx, answers, opts), setPractice: (on) => setPractice(ctx, on) });
    } else {
      renderSoon(page, mod);
    }
  } catch (err) {
    // A page left while it loaded (another page, or a role change, started meanwhile) is thrown
    // away below: what went wrong for it is not this page's error (issue #95).
    if (token !== routeToken) return;
    if (err instanceof PageNotSaved) notSaved(page, mod, ctx);
    else {
      console.error(err);
      page.innerHTML = '<div class="card notice"><h2>Something went wrong</h2><p>This page could not load. Your data is safe. Try again, or go back to <a href="#/home">Now</a>.</p></div>';
    }
  }
  if (token !== routeToken) {
    if (typeof pageCleanup === 'function') { try { pageCleanup(); } catch { /* ignore */ } }
    return;
  }
  cleanup = pageCleanup;
  main.replaceChildren(...page.childNodes);
  // The page is drawn off screen, so anything it lays out by measuring (the Result's step numbers)
  // is placed now, in this task, on the page as it is on screen, before any frame shows it (#354).
  window.dispatchEvent(new Event('ospeli:shown'));
  // Which page is on screen now, and how many have been drawn: for the shell's styles and for tests
  // that must wait for a page to be drawn before they act.
  document.documentElement.dataset.route = `#/${[id, ...rest].join('/')}`;
  // "Drawn" means settled, as "ready" does: a page that fills cards in after its first frame is
  // counted as drawn once they are filled, so nothing that waits for a drawn page finds it still
  // reading (ospeli/ospeli#437). The page itself is on screen now either way; a page left meanwhile
  // is not counted (the next one is).
  const drawnNow = () => {
    if (token === routeToken) document.documentElement.dataset.drawn = String(Number(document.documentElement.dataset.drawn || 0) + 1);
  };
  if (ctx.counted && ctx.counted !== countedBefore) Promise.resolve(ctx.counted).then(drawnNow, drawnNow);
  else drawnNow();
  showWaiting(ctx);
  ctx.ribbon?.refresh();
  if (ctx.routed) main.focus({ preventScroll: true });
  ctx.routed = true;
  window.scrollTo(0, 0);
}

// What the person's own commands are doing, for pages that redraw when the data changes
// (modules/ui.js redrawOnChange): how many changes are being saved now, and two counters that say
// whether a read started after the last change was saved. Counters, not clock times: two things
// in the same millisecond still have an order. Each page gets its own (route() below), so a change
// still being saved by the page a person has just left is never taken for the new page's own.
function trackRuns(run) {
  const flow = { writing: 0, writeDoneAt: 0, readStartedAt: 0, n: 0 };
  const tracked = (name, input) => {
    if (!commands) return loadCommands().then(() => tracked(name, input));
    // The card of agents' suggestions sits on many pages and reads and saves by itself; the page
    // around it does not redraw itself after it. So its commands are not counted, and the page
    // redraws when one of them changes the data.
    if (String(name).startsWith('ospeli_proposals_')) return run(name, input);
    if (commands.commandByName(name)?.kind === 'read') { flow.readStartedAt = ++flow.n; return run(name, input); }
    flow.writing += 1;
    const done = () => { flow.writing -= 1; flow.writeDoneAt = ++flow.n; };
    let p;
    try { p = Promise.resolve(run(name, input)); } catch (err) { p = Promise.reject(err); }
    return p.then((out) => { done(); return out; }, (err) => { done(); throw err; });
  };
  return { run: tracked, flow };
}

// The badge says only what the stored data shows, never more (issue #5).
let redrawClock = null; // the top bar's clock, once the shell is built
async function showSynthetic(core) {
  const badge = $('#synthetic-badge');
  const synthetic = (await core.getMeta('synthetic', null)) === true;
  const sites = await core.listEntities('site');
  // One clock on screen, the site's (#370): read here, where the sites are read at start and again
  // whenever the places change (an example loaded, a clinic's own setup); the top bar follows at once.
  setSiteClock(siteOffsetMinutes(sites));
  redrawClock?.();
  const empty = sites.length === 0;
  badge.classList.toggle('badge-synthetic', synthetic);
  badge.classList.toggle('badge-warn', !synthetic && !empty);
  badge.textContent = synthetic ? 'Made-up data' : empty ? 'No data loaded' : 'Not marked made-up';
  // Never a hospital's name beside "No data loaded" (issue #62).
  const name = $('.hospital-name');
  if (name) name.hidden = empty;
  // The example site's own name (Example General Hospital or Example Polyclinic).
  // On a first visit the places are stored before the events and the generator's note (two-part
  // first open), so the name is read from the site the example stored, until the note is there (#324).
  const gen = await core.getMeta('generator', null);
  const site = gen?.hospital || sites.find((x) => x.hospital)?.hospital;
  if (name && site) name.textContent = site;
  const poly = gen ? gen.example === 'polyclinic' : site === EXAMPLES.polyclinic.name;
  badge.title = synthetic ? `This is a fictional ${poly ? 'polyclinic' : 'hospital'}. Every name and number is generated.`
    : empty ? 'Nothing is loaded on this device.' : 'The data on this device is not marked as made up. This build is for made-up data only.';
}

// Tests that pin the clock read the example as the generator makes it at that hour: a test runner may
// set window.__OSPELI_GENERATE__ before the app loads (tests/e2e/helpers.mjs), on a loopback address only.
function generateAsked() {
  return window.__OSPELI_GENERATE__ === true && ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
}

// Test hook (issue #16): only when a test runner set the flag before any page script ran, and
// only on a loopback address. Never on ospeli.com or a hospital's server name.
function testHookAllowed() {
  return window.__OSPELI_TEST__ === true && ['127.0.0.1', 'localhost', '[::1]'].includes(location.hostname);
}

// The door for people (issue #64): the screens claim it and keep the key here, in module scope,
// so a page script that imports the core modules cannot make a change recorded as a person.
// End-to-end tests (local address, flag set before the app loads) leave it unclaimed, so they
// can still set up data as a person from the page; tests/e2e/page-script-person-64 checks the
// claimed door without the flag. This is not a security boundary (see core/commands.js).
let peopleDoor;
function screensDoor() {
  // Called once the commands are in (loadCommands): the door is theirs (first open on a cheap phone, #303).
  if (peopleDoor === undefined) peopleDoor = testHookAllowed() ? null : commands.claimPeopleDoor();
  return peopleDoor ? { door: peopleDoor } : {};
}

// commands({ forAgents: true }) for an agent: only the commands it may call, leaving out the people-only
// ones (agentsMayCall: false; #61 point 5). With no argument, every command, as before. An option the
// page does not know is refused, never dropped: a misspelt forAgents would list the people-only ones.
function commandsFor(list, options) {
  if (options === undefined) return list();
  const example = '{ forAgents: true }';
  const refuse = (message) => {
    throw commands ? new commands.CommandError('invalid-input', message, { allowed: ['forAgents'] }) : Object.assign(new Error(message), { code: 'invalid-input' });
  };
  if (options === null || typeof options !== 'object' || Array.isArray(options)) refuse(`The argument must be an object of options, for example ${example}.`);
  const unknown = Object.keys(options).filter((k) => k !== 'forAgents');
  if (unknown.length) refuse(`Unknown option${unknown.length > 1 ? 's' : ''}: ${unknown.map((k) => String(k).slice(0, 40)).join(', ')}. The only option is forAgents, for example ${example}.`);
  if (options.forAgents !== undefined && typeof options.forAgents !== 'boolean') refuse(`forAgents must be true or false, for example ${example}.`);
  const all = list();
  return options.forAgents ? all.filter((c) => c.agentsMayCall) : all;
}

// Opened from a site's own server (tools/ospeli-server marks the page): this device shows that
// site's information and sends every change to it. The role is the one chosen for this device
// at the server. Nothing is loaded into the browser from the made-up hospital.
const ON_SITE_SERVER = !!document.querySelector('meta[name="ospeli-site-server"]');

async function bootOnSite() {
  const { listCommands, describeCommand } = await loadCommands();
  const { MirrorAdapter, SiteLink } = await import('./core/site.js');
  const { renderConnect } = await import('./modules/connect.js');
  const mirror = new MirrorAdapter(await openStorage('ospeli-site'));
  const link = new SiteLink({ mirror });
  let who = await link.session();
  if (who.needsCode) {
    await mirror.wipe({ all: true }); // nothing from an earlier connection stays on a device that must ask again
    document.documentElement.dataset.site = 'connect'; // one task on this screen: no menu, no role, no badge
    document.documentElement.dataset.ready = 'connect';
    who = await renderConnect(main, link);
    main.innerHTML = '<p class="loading">Opening Ospeli…</p>';
    delete document.documentElement.dataset.site;
  }
  const remembered = await mirror.get('meta', 'site-device');
  if (who.offline) {
    if (!remembered?.value || !(await mirror.syncState())) {
      main.innerHTML = '<div class="card notice" data-test="site-unreachable"><h2>Not connected</h2><p>This device cannot reach Ospeli on your site right now. Check the Wi-Fi, then try again.</p><p class="actions"><button class="btn" type="button" id="site-retry">Try again</button></p></div>';
      $('#site-retry').addEventListener('click', () => location.reload());
      document.documentElement.dataset.ready = 'offline';
      return;
    }
    who = { device: remembered.value };
  } else {
    await mirror.put('meta', { id: 'site-device', value: who.device });
  }
  await link.countWaiting(); // changes kept on this device from before, still to send (#325)
  const core = await Core.open({ adapter: mirror });
  link.core = core;
  // A change kept from before that the site turns down while the page opens: held until the status
  // line is up, then said, so it never goes from the outbox unseen (#325).
  const early = [];
  const offEarly = link.onState((s) => { if (s.reason === 'not-sent') early.push(s); });
  if (link.connected) await link.pull();
  const ctx = { core, role: who.device.role, storage: 'site', routed: false, site: link, device: who.device, roleChosen: true };
  screensDoor(); // changes go to the server; a page script cannot make one on this copy as a person (#64)
  ctx.run = (name, input) => link.run(name, input, ctx.role, screensDoor()); // the door: for a practice change, run here (#343)
  // The department is this device's own setting: kept on the device, never sent to the site.
  // It starts as the department the device's role works in, so nothing is asked here.
  const keptDept = (await mirror.get('meta', 'device-department'))?.value;
  ctx.department = departmentById(keptDept) ? keptDept : departmentForRole(ctx.role);
  ctx.saveDepartment = (id) => core.setMeta('device-department', id); // through the core: one chosen in practice goes with it (#343)
  let siteStorage = '';
  ctx.storageText = () => siteStorage;
  // Agents do not come in through the page here: they use their own key over the site's API.
  const api = {
    version: '0.4.0',
    commands: (options) => commandsFor(listCommands, options),
    describe: (name) => describeCommand(name),
    allCommands: async () => { await commands.loadAllCommands(); return listCommands(); },
    run: async () => { throw new Error('On a site server, an agent uses its own key over the API (GET /api/v1/whoami). The page has no agent door.'); },
  };
  if (testHookAllowed()) api.core = core;
  Object.defineProperty(window, 'ospeli', { value: Object.freeze(api), writable: false, configurable: false, enumerable: true });
  await showSynthetic(core);
  core.onChange(({ kind }) => { if (kind === 'reset' || kind === 'entities') showSynthetic(core); });
  core.onChange(({ kind }) => { if (kind === 'proposals' || kind === 'reset') showWaiting(ctx); });

  // The role was chosen for this device at the server, so there is nothing to pick here.
  const fixed = document.createElement('span');
  fixed.className = 'role-fixed';
  fixed.dataset.test = 'device-role';
  fixed.textContent = roleById(ctx.role).name;
  $('#top-search').after(fixed);

  const bar = document.createElement('p');
  bar.className = 'site-bar';
  bar.setAttribute('role', 'status');
  bar.dataset.test = 'site-status';
  $('.topbar').append(bar); // in the top bar, which stays on screen while the page scrolls
  const hhmm = siteHHMM;
  const showLink = ({ connected, reason, message } = { connected: link.connected }) => {
    if (reason === 'needs-code') { location.reload(); return; }
    document.documentElement.dataset.site = connected ? 'connected' : 'offline';
    // Changes kept on this device until the connection is back (#325), counted in plain words.
    const waiting = link.waiting ? `Waiting to send: ${link.waiting}.` : '';
    bar.hidden = connected && !waiting;
    bar.dataset.waiting = String(link.waiting);
    bar.textContent = connected ? waiting : `Not connected. You see the information from ${link.lastAt ? hhmm(link.lastAt) : 'the last time this device was connected'}. Changes are kept on this device and sent when the connection is back.${waiting ? ` ${waiting}` : ''}`;
    fitTop();
    siteStorage = connected ? `Connected. Changes are saved · ${who.device.label}` : `Not connected · ${who.device.label}`;
    const line = $('#storage-status');
    if (line && !core.practice) line.textContent = siteStorage;
    // A change whose answer was lost was found saved at the server (#192 point 3): say so, so it is not made twice.
    if (reason === 'saved-after-all') toast('Saved after all.');
    // A change kept on this device was turned down when it reached the site (#325).
    if (reason === 'not-sent') toast(`A change made with no connection was not saved: ${message}`);
  };
  link.onState(showLink);
  offEarly();
  showLink();
  for (const s of early) showLink({ connected: link.connected, reason: 'not-sent', message: s.message });
  buildShell(ctx);
  window.addEventListener('hashchange', () => route(ctx));
  // A connected device opens on its role's own screen: the job is one tap away, not a menu away.
  if (!location.hash || location.hash === '#/') history.replaceState(null, '', `#/${roleById(ctx.role).home}`);
  await route(ctx);
  document.documentElement.dataset.ready = 'true';
  loadRest();
  // Keep the copy fresh while the page is in view, and at once when the device comes back.
  setInterval(() => { if (document.visibilityState === 'visible') link.pull(); }, 4000);
  window.addEventListener('online', () => link.pull());
  window.addEventListener('offline', () => link.recheck());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') link.pull(); });
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => { /* the app still works online */ });
  }
}

// Issue #87: a browser can clear a site's storage by itself (low space, long disuse). The app
// keeps a small marker outside its database, in localStorage and in Cache Storage: only the time
// the data was last seen here, nothing from the data. If the database comes back empty while a
// marker is still there, the data was cleared and the app says so. A wipe of every kind of
// storage at once cannot be told from a first visit.
const MARKER_KEY = 'ospeli-device-marker';
const MARKER_URL = './__device-marker';
async function readMarker() {
  const found = [];
  try { found.push(JSON.parse(localStorage.getItem(MARKER_KEY))); } catch { /* blocked or not JSON */ }
  try {
    const hit = await (await caches.open(MARKER_KEY)).match(MARKER_URL);
    if (hit) found.push(await hit.json());
  } catch { /* no Cache Storage here */ }
  const times = found.map((m) => m?.lastSeen).filter((x) => typeof x === 'string' && !Number.isNaN(Date.parse(x))).sort();
  return times.length ? { lastSeen: times.at(-1) } : null;
}
async function writeMarker(lastSeen) {
  const body = JSON.stringify({ lastSeen });
  try { localStorage.setItem(MARKER_KEY, body); } catch { /* blocked */ }
  try { await (await caches.open(MARKER_KEY)).put(MARKER_URL, new Response(body, { headers: { 'Content-Type': 'application/json' } })); } catch { /* no Cache Storage here */ }
}
function focusPage() {
  // The focus can still be on a button of the dialog just closed (its "Not now"): the browser moves it
  // to the body a moment later, so that is nothing to go back to either (reviews-30 flaky on CI, 29 Dec).
  const a = document.activeElement;
  if (a && a !== document.body && !a.closest('dialog:not([open])')) return;
  if (document.querySelector('dialog[open]')) return;
  const main = document.getElementById('main');
  const to = [...main.querySelectorAll('h1')].find((x) => x.getClientRects().length) || main;
  if (!to.hasAttribute('tabindex')) to.setAttribute('tabindex', '-1');
  to.focus({ preventScroll: true });
}
const dayAndTime = (iso) => new Date(iso).toLocaleString(undefined, { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
// The notice sits in the top bar, in the page (not a toast), until a person closes it. It is read
// first (#166 item 8): it takes the focus, and what would open over it (the department sheet on a
// device that lost its department too) waits until it is closed: `then` runs on its OK.
// Answers whether the notice is showing.
async function showDataLost(core, { then = null } = {}) {
  const lost = await core.getMeta('data-lost', null);
  if (!lost || document.querySelector('[data-test="data-lost"]')) return !!lost;
  const bar = document.createElement('div');
  bar.className = 'site-bar device-notice';
  bar.setAttribute('role', 'alert');
  bar.dataset.test = 'data-lost';
  bar.tabIndex = -1;
  const text = document.createElement('span');
  text.textContent = `The browser cleared the data saved on this device. It was last here on ${dayAndTime(lost.lastSeen)}. A fresh example copy was loaded; anything entered on this device before is gone.`;
  const ok = document.createElement('button');
  ok.type = 'button'; ok.className = 'btn btn-ghost'; ok.textContent = 'OK';
  const top = () => document.documentElement.style.setProperty('--top', `${$('.topbar').offsetHeight}px`);
  ok.addEventListener('click', async () => {
    await core.setMeta('data-lost', null);
    bar.remove();
    document.documentElement.style.removeProperty('--top');
    main.focus();
    if (then) then();
  });
  bar.append(text, ok);
  $('.topbar').append(bar);
  top();
  return true;
}

// Marks for the speed report (ospeli/ospeli#153): where a load's time goes. Only names and times;
// read with performance.getEntriesByType('mark'). Nothing is sent anywhere.
const mark = (name) => { try { performance.mark(`ospeli:${name}`); } catch { /* no marks here */ } };
// The brand font, held back by boot.js on a phone with no saved release (cold-start gate): asked for
// once the storage is open, or on a new phone with the pre-made example once its first screen is
// drawn, so the font's files do not share the slow line with the first screen's own.
const fontsNow = () => { delete document.documentElement.dataset.fonts; };

// Whether this tab shows the example kept apart (LOOK_STORE). Per tab, so another tab stays on the phone's own.
const LOOK_KEY = 'ospeli-look-tab';
function lookOn() { try { return sessionStorage.getItem(LOOK_KEY) === '1'; } catch { return false; } }
function setLook(on) { try { if (on) sessionStorage.setItem(LOOK_KEY, '1'); else sessionStorage.removeItem(LOOK_KEY); } catch { /* blocked: a reload opens the phone's own data */ } }
// Back to what this phone holds. replace(): the example is not a step to go back to.
function leaveLook(hash) { setLook(false); history.replaceState(null, '', hash); location.reload(); }
// Timing a visit, setting up a clinic, and export, import or reset are always about the phone's own data,
// never the example's: these pages open there, whichever way they are reached.
const OWN_ONLY = /^#\/?(process\/walk|welcome|data)(?=[/?]|$)/;
function leaveToWalk(ctx) {
  if (!ctx.look || !OWN_ONLY.test(location.hash)) return false;
  leaveLook(location.hash);
  return true;
}
function showLook(ctx) {
  if (!ctx.look) return;
  $('.topbar').append(h('div', { class: 'practice-bar look-bar', 'data-test': 'look-bar' },
    h('span', { role: 'status' }, 'An example. Your own data is unchanged.'),
    h('button', { type: 'button', class: 'btn btn-ghost practice-leave', 'data-test': 'look-leave', 'aria-label': 'Leave the example', onclick: () => leaveLook('#/home') }, 'Leave')));
  fitTop();
}
// Nobody has done anything on this phone's example but open it by a public link (first-open.js onlyLooked).
// A phone opened plainly is not one of these: the person answered, or waved away, where they work.
async function onlyOpened(core, unfinished, made) {
  return !unfinished && !!made && fromPublicPage(window) && !(await core.getMeta('own-site', null))
    && (await core.getMeta('link-open', null)) === true && (await core.getMeta(ROLE_GIVEN, null)) !== false
    && onlyLooked(await core.auditLog()) && !(await (await import('./modules/welcome.js')).heldOnPhone({ core }));
}

async function boot() {
  mark('files-read');
  if (ON_SITE_SERVER) { fontsNow(); return bootOnSite(); }
  // The first page's own file is asked for now, while storage opens and the example site is made,
  // not after (ospeli/ospeli#153). route() below gets the same file from the browser's module map.
  // A plain address (no page in it) is settled once the storage is open: a new phone at Example
  // Polyclinic opens on the clinic queue, not Now (cold-start gate), so its file is asked for then.
  const asked = !['', '#', '#/'].includes(location.hash);
  if (asked) moduleById(parseRoute(location.hash).id)?.load?.().catch(() => { /* route() reports it */ });
  // This tab shows the example kept apart from the phone's own data (LOOK_STORE) until the person goes back
  // to their own, or follows another public link, which is judged again from the phone's own data.
  let look = !fromPublicPage(window) && lookOn() && !OWN_ONLY.test(location.hash);
  if (!look) setLook(false);
  let adapter = await openStorage(look ? LOOK_STORE : 'ospeli');
  let core = await Core.open({ adapter });
  mark('storage-open');
  // First run on this device: load the synthetic example site, Example Polyclinic (#324).
  // If an earlier setup was interrupted, start it again so the site is never half loaded.
  let unfinished = await setupUnfinished(core);
  let made = await core.getMeta('generator', null);
  let looked = await onlyOpened(core, unfinished, made); let remake = false;
  if (!look && !looked && !unfinished && adapter.kind === 'indexeddb' && fromPublicPage(window)
    && (made || await core.getMeta('firstRunDone')) // a phone with nothing on it yet gets the example as its own first open
    && needsLook(window, { shape: await siteShape(core), maps: ((await core.getMeta('process-maps', null))?.maps || []).filter((m) => m.example === true).map((m) => m.id), notUsed: NOT_AT_EXAMPLE, empty: !(await core.listEntities('site')).length })) {
    const own = adapter; core.channel?.close(); // this tab stops following the phone's own data
    adapter = await openStorage(LOOK_STORE); core = await Core.open({ adapter });
    if (adapter.kind === 'indexeddb') {
      look = true; setLook(true); await own.close?.();
      unfinished = await setupUnfinished(core); made = await core.getMeta('generator', null);
      looked = !unfinished && !!made; // whatever was tapped in it is the example's, never the person's own
      // Emptied, changed or more than a day old: a fresh example, so the link always shows what it promises.
      const good = made && Date.parse(currentHour()) - Date.parse(made.end) < 24 * 3600e3 && onlyLooked(await core.auditLog());
      if (!unfinished && !good) { await core.reset(); made = null; looked = false; remake = true; }
    } else { adapter = own; core = await Core.open({ adapter }); }
  }
  const firstRunDone = await core.getMeta('firstRunDone');
  // 25 Dec 2026, 30 reviews: a visitor who opened the example by one public link and now follows another.
  // Only where the phone holds an example, and its trail shows that nobody has done anything on it but
  // open it by a link (onlyLooked): no entry, no imported walk, no job picked, no setting changed. Then
  // the example this link needs is loaded in its place, and the page opens for a job that uses it.
  const swap = looked && !!linkWants(window, made.example || 'hospital');
  const jobHere = looked && !swap ? linkOpen(window, made.example || 'hospital') : null;
  const jobFor = jobHere && ((await core.getMeta('role')) !== jobHere.role || (await core.getMeta('department')) !== jobHere.department) ? jobHere : null;
  if (swap) await core.reset();
  const emptyStore = swap || remake || (!firstRunDone && (await core.listEntities('site')).length === 0);
  // An empty database with a marker left behind: the browser cleared it (issue #87). A reset a
  // person chose keeps "firstRunDone", so it never lands here.
  const marker = adapter.kind === 'indexeddb' && !look && emptyStore && !swap && !unfinished ? await readMarker() : null;
  // #480: a first open by a link to a hospital page (a device with nothing on it) opens on the hospital.
  // So does a link followed while an earlier first open was still being set up and was left: that one is
  // started again, on the example this link needs. A phone still to be asked where it works is asked, and
  // one that already has a job keeps it on a plain reload.
  const again = unfinished && (look || !firstAskPending()) && (fromPublicPage(window) || !(await core.getMeta('role', null)));
  const example = emptyStore || again ? firstExample(window, NOT_AT_EXAMPLE) : firstExample(window);
  // A plain new phone opens on the example's own first page (#324), not under the department sheet.
  // A device whose browser cleared its data gets the same first open, whatever page the reload was on
  // (#433): the example's own department and job, never an app-wide default the site does not have.
  const byLink = (emptyStore || again) && !marker ? linkOpen(window, example) : jobFor;
  const opens = byLink || (emptyStore && !unfinished && (plainOpen(location.hash) || marker) ? FIRST_OPEN[example] : null);
  // A new phone's first screen: its files asked for together (cold-start gate).
  const firstFiles = opens && !byLink && FIRST_FILES[example] ? [...FIRST_FILES[example]] : [];
  // The pre-made walks for this hour, right after the example's file (core/example-premade.js premadeWalks).
  if (firstFiles.length) firstFiles.splice(1, 0, firstWalksFile(example, currentHour()));
  // boot.js asks a likely new phone for the same files before the app's own have arrived.
  const askedEarly = (href) => [...document.head.querySelectorAll('link[href]')].some((l) => l.getAttribute('href') === href);
  for (const href of firstFiles) {
    if (!href || askedEarly(href)) continue;
    const json = href.endsWith('.json');
    if (json && generateAsked()) continue;
    const l = document.createElement('link'); l.href = href;
    // The example's file is read with fetch() (core/example-premade.js), which takes this one.
    if (json) Object.assign(l, { rel: 'preload', as: 'fetch', crossOrigin: 'anonymous' });
    else if (href.endsWith('.css')) Object.assign(l, { rel: 'preload', as: 'style' }); else l.rel = 'modulepreload';
    document.head.append(l);
  }
  if (!asked) moduleById(parseRoute(opens && plainOpen(location.hash) ? `#/${opens.page}` : location.hash).id)?.load?.().catch(() => { /* route() reports it */ });
  // First open on a cheap phone (swarm 4 Dec): Now is drawn before the event log is read, or on a
  // first visit before the example hospital's events are made; the log comes in right after (see
  // Core.beginHistory). A count that needs the log says it is still counting until then.
  // Settles once the loader below has done everything, its trail entries included (ospeli/ospeli#303).
  let historyDone = Promise.resolve();
  let premadeNow = false;
  if (unfinished || emptyStore) {
    // Pilot-1 cold-start gate (panel 16 Dec item 3): Example Polyclinic comes pre-made, one file moved
    // to this week (core/example-premade.js), so a new phone reads no module's pack for it. Asked for
    // first, so it arrives while the places are stored and the first screen is drawn. If the file
    // cannot be read, the generator makes it as before.
    const premade = example === 'polyclinic' && !generateAsked()
      ? import('./core/example-premade.js').then((m) => { const started = m.startPremade({ end: currentHour(), example }); return started.file.then(() => ({ m, started })); }).catch(() => null) : null;
    premadeNow = !!premade;
    // data-setup: boot.js's 15-second line then says it is still setting up, not to check the connection (#285).
    main.innerHTML = `<p class="loading" data-setup>Setting up ${EXAMPLES[example].name} (made-up data)…</p>`;
    if (unfinished) await core.reset();
    await startSyntheticHospital(core, { example });
    // Said on the first screen, so set before it is drawn; the trail entry comes with the events.
    if (marker) {
      await core.setMeta('history-replaced', { at: core.now(), by: 'storage-cleared' });
      await core.setMeta('data-lost', { at: core.now(), lastSeen: marker.lastSeen });
    }
    const end = currentHour();
    let loaded;
    historyDone = new Promise((resolve) => { loaded = resolve; });
    core.beginHistory(async () => {
      try {
        const made = await premade;
        if (made) await made.m.finishPremadeExample(core, { end, example, started: made.started });
        else {
          const { finishSyntheticHospital } = await import('./core/generator.js');
          await finishSyntheticHospital(core, { end, example });
        }
        if (unfinished) await core.record('system', 'setup.restarted', null, { reason: 'previous setup did not finish' });
        if (marker) await core.record('system', 'data.lost', null, { cause: 'browser storage cleared', lastSeen: marker.lastSeen });
      } finally { loaded(); }
    });
  } else {
    core.beginHistory(() => adapter.getAll('events'), { stored: true });
  }
  if (opens) {
    await core.setMeta('department', opens.department);
    await core.setMeta('role', opens.role);
    // A link that named a page is not asked where it works, now or on the next open.
    if (!byLink) firstAskSet();
    await core.setMeta('link-open', byLink ? true : null);
    await core.setMeta(ROLE_GIVEN, true);
    await core.record(opens.role, 'department.changed', null, { from: null, to: opens.department, why: 'first-open' });
    // A reload after a wipe stays on the page it was on (#433); a plain first open goes to the example's own page.
    if (plainOpen(location.hash)) history.replaceState(null, '', `#/${opens.page}`);
  }
  if (!premadeNow) fontsNow();
  if (firstRunDone !== true) await core.setMeta('firstRunDone', true);
  // The pre-made example is moved and stored while the first screen's files are still arriving, not
  // once that screen first reads the log (cold-start gate). After the first open's own trail entry,
  // so the trail reads in the same order. The generator's example still starts on the first read.
  if (premadeNow) core.startHistory();
  // Not waited for: only the next open reads it (issue #87).
  if (adapter.kind === 'indexeddb' && !look) writeMarker(core.now());
  const [saved, savedDept, givenMark] = await Promise.all([core.getMeta('role'), core.getMeta('department'), core.getMeta(ROLE_GIVEN, null)]);
  // #467 (about #464): a phone set up before the mark has none either way. Settled once, with no guess
  // past this: its role counts as given (follows the chip) only if it IS the usual role of the
  // department it was last on; any other role counts as the person's own choice and is kept.
  let given = givenMark;
  if (givenMark === null && !opens && roleById(saved) && departmentById(savedDept)) {
    given = departmentById(savedDept).role === saved;
    await core.setMeta(ROLE_GIVEN, given);
  }
  // #464: opened again before the first-open sheet was answered: it asks again, as on the first open.
  const firstAsk = opens ? !byLink : !look && firstAskPending() && departmentById(savedDept) ? 'again' : false;
  const ctx = { core, look, role: roleById(saved) ? saved : 'ward-nurse', storage: adapter.kind, routed: false,
    roleChosen: !!roleById(saved) && !firstAsk, roleGiven: given === true, firstAsk, department: departmentById(savedDept) ? savedDept : null };
  // Pilot pack P15: opened again with no page in the address, a job with its own first screen at this
  // example site (the clinic receptionist's queue) lands there; every other job on Now, as before.
  const cold = opens ? null : coldOpenHash(await siteShape(core), ctx.role, location.hash, await sitePilot(core));
  if (cold) history.replaceState(null, '', cold);
  // Now hands over a promise that settles once the counts it drew before the event log came in are
  // filled in from the whole log; "ready" waits for it (first open on a cheap phone, swarm 4 Dec).
  ctx.setCounted = (p) => { ctx.counted = p; };
  // The audit trail's own count on Now: on a first visit the example hospital's trail entries are
  // written after its events are stored, so Now counts the trail again then; "ready" waits for that
  // too, so a page ready on a first visit shows what a page drawn with the whole log shows (#303).
  ctx.historyDone = historyDone;
  ctx.setTrailCounted = (p) => { ctx.trailCounted = p; };
  // The department is a setting of this device. Like a change of role it goes in the audit trail
  // (who works where is not something that happened to a patient, so it is not in the event log).
  ctx.saveDepartment = async (id, from) => {
    await core.setMeta('department', id);
    await core.record(ctx.role, 'department.changed', null, { from: from || null, to: id });
  };
  // People act through the same commands an agent would (backlog A2).
  // The door for people is claimed as soon as the commands are in (screensDoor, issue #64).
  ctx.run = async (name, input) => (await loadCommands()).runCommand(core, name, input, { type: 'human', role: ctx.role }, screensDoor());
  // Whether the walk commands are in yet (core/core-process.js): until then the walk ribbon reads whether a
  // walk is in progress before it asks for them (pilot-1 cold-start gate; modules/ribbon.js).
  ctx.walksIn = () => !!commands && commands.commandByName('ospeli_walks_get')?.stub !== true;
  // Read-and-propose API for browser agents: they act as a named agent for a role, are
  // audited as agents, need agent access switched on, and can only propose changes.
  // The core itself stays in module scope (issue #16): a page script cannot reach the event
  // log, the audit trail or the agent switches except through the commands. End-to-end tests
  // get the core only on a local address with a flag set before the app loads.
  const api = {
    version: '0.4.0',
    // Every command is listed once html[data-commands="all"], just after "ready" (loadRest); before
    // that, commands() lists the groups already in and describe() answers null for one not in yet.
    // commands({ forAgents: true }) leaves out the people-only ones (#61 point 5).
    // allCommands() waits for every group and lists them all. An agent whose command is not in yet
    // waits for it in run(), with the same answer or refusal as when everything is in.
    commands: (options) => commandsFor(() => (commands ? commands.listCommands() : []), options),
    describe: (name) => (commands ? commands.describeCommand(name) : null),
    allCommands: async () => { await loadCommands(); await commands.loadAllCommands(); return commands.listCommands(); },
    // The third argument holds { agent, role, dryRun } and nothing else. An option this door does
    // not know is refused, never dropped: an agent that asks for a dry run and misspells it must
    // not write to a person's queue (issue #101).
    // The fourth argument says why the agent asks and what made the proposal (#81):
    // { reason, source, reasonNotAName }, checked by the core like the input.
    run: async (name, input = {}, options = {}, why = {}) => {
      const { CommandError, runCommand } = await loadCommands();
      const allowed = ['agent', 'role', 'dryRun'];
      const example = '{ agent: "your-agent-name", role: "bed-manager", dryRun: true }';
      if (options === null || typeof options !== 'object' || Array.isArray(options)) {
        throw new CommandError('invalid-input', `The third argument must be an object of options, for example ${example}.`, { allowed });
      }
      const unknown = Object.keys(options).filter((k) => !allowed.includes(k));
      if (unknown.length) {
        throw new CommandError('invalid-input', `Unknown option${unknown.length > 1 ? 's' : ''}: ${unknown.map((k) => String(k).slice(0, 40)).join(', ')}. The options are ${allowed.join(', ')}, for example ${example}. Nothing was run.`, { allowed });
      }
      if (options.dryRun !== undefined && typeof options.dryRun !== 'boolean') {
        throw new CommandError('invalid-input', `dryRun must be true or false, for example ${example}. Nothing was run.`, { allowed });
      }
      if (why === null || typeof why !== 'object' || Array.isArray(why)) {
        throw new CommandError('invalid-input', 'The fourth argument must be an object, for example { reason: "Bed has been free longest", source: { kind: "rule", ruleId: "free-longest" } }. Nothing was run.');
      }
      const whyUnknown = Object.keys(why).filter((k) => !['reason', 'source', 'reasonNotAName'].includes(k));
      if (whyUnknown.length) throw new CommandError('invalid-input', `The fourth argument may hold only reason, source and reasonNotAName; not ${whyUnknown.map((k) => String(k).slice(0, 40)).join(', ')}. Nothing was run.`);
      const { agent = 'browser-agent', role = ctx.role, dryRun = false } = options;
      return runCommand(core, name, input, { type: 'agent', agent, role }, { ...(dryRun ? { dryRun: true } : {}), reason: why.reason, source: why.source, reasonNotAName: why.reasonNotAName === true });
    },
  };
  if (testHookAllowed()) api.core = core;
  Object.defineProperty(window, 'ospeli', { value: Object.freeze(api), writable: false, configurable: false, enumerable: true });
  await showSynthetic(core);
  core.onChange(({ kind }) => { if (kind === 'reset' || kind === 'entities') showSynthetic(core); });
  core.onChange(({ kind }) => { if (kind === 'proposals' || kind === 'reset') showWaiting(ctx); });

  // Ask the browser to keep this site's data, and say what it answered (issue #87).
  // Asked now and answered by "ready"; the first screen does not wait for the answer.
  let storageText = adapter.kind !== 'indexeddb' ? 'Not saved: this browser blocks storage' : 'Saved on this device. The browser may clear it: export a backup.';
  const keeping = adapter.kind !== 'indexeddb' ? null : Promise.resolve().then(() => navigator.storage?.persist?.())
    .then((kept) => { if (kept) storageText = 'Saved on this device'; }, () => { /* not kept */ });
  ctx.storageText = () => storageText;
  const lostShown = await showDataLost(core, { then: () => askDepartment(ctx, { first: !!firstAsk }) });
  buildShell(ctx);
  // "Skip to content" goes to the page that is open: its address (#main) is not a page of the app.
  $('.skip')?.addEventListener('click', (e) => { e.preventDefault(); const m = $('#main'); m.setAttribute('tabindex', '-1'); m.focus(); m.scrollIntoView(); });
  window.addEventListener('hashchange', () => { if (!leaveToWalk(ctx)) route(ctx); });
  mark('shell-drawn');
  await route(ctx);
  mark('now-drawn'); // the first useful screen is on the phone (scripts/first-open.mjs)
  fontsNow();
  // Navigation v2: a first open asks where the person works, not their job title. A new phone at
  // Example Polyclinic is asked too, over its clinic queue, with no "Role set to" message (#431).
  // A device whose browser cleared its data: the notice is read first, the sheet opens after it.
  if (lostShown) document.querySelector('[data-test="data-lost"]')?.focus();
  // Not over the Welcome page: it asks the same thing as its second question, and a person who
  // opened a setup link must see that page, not a sheet on top of it.
  else await askDepartment(ctx, { first: !!firstAsk });
  // Then the event log, after the screen has been painted. "ready" once every count is drawn.
  await new Promise((resolve) => requestAnimationFrame(() => setTimeout(resolve, 0)));
  // The log and the commands together: the storage reads while the commands are read in.
  const commandsIn = loadCommands();
  await core.startHistory();
  mark('full');
  await commandsIn;
  screensDoor(); // the screens hold the door for people from here on (#64)
  showWaiting(ctx);
  // A Now drawn again meanwhile (a department chosen) hands over its own promise: wait for the latest.
  for (let seen; ctx.counted && ctx.counted !== seen;) { seen = ctx.counted; await seen; }
  mark('counted');
  // On a first visit the example events are still being stored a part at a time; "ready" means
  // they are all stored, so a reload from here on never sets the example hospital up again.
  await core.historyStored();
  await historyDone;
  for (let seen; ctx.trailCounted && ctx.trailCounted !== seen;) { seen = ctx.trailCounted; await seen; }
  await keeping;
  document.documentElement.dataset.ready = 'true';
  mark('ready');
  loadRest();
  // Agent refusals counted on this phone but not yet in the audit trail are written now (#50 item 2).
  commands.flushRefusals(core).catch(() => { /* nothing to show a person: the Agents screen still counts them */ });

  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => { /* the app still works online */ });
  }
}

// #449: in some browsers a module file that failed to arrive stays failed for the life of the page,
// so reading it again (importCommands) cannot help; the test runner's browser is one. The app then
// opens itself afresh once, which reads every file again. Never twice within a minute: a second
// failure says so in plain words, as before. A real phone with no signal and the app not yet saved
// lands on boot.js's own "did not open" line after the reload.
const START_AGAIN_KEY = 'ospeli-start-again';
function startAgainOnce(err) {
  if (!(err instanceof TypeError) || !/module|import/i.test(String(err.message))) return false;
  if (navigator.onLine === false) return false; // afresh with no connection: the browser's error page, not the app
  try {
    const last = Number(sessionStorage.getItem(START_AGAIN_KEY) || 0);
    const now = Date.now();
    if (last && Math.abs(now - last) < 60000) return false;
    sessionStorage.setItem(`${START_AGAIN_KEY}-tries`, String(commandsTriesFailed));
    sessionStorage.setItem(START_AGAIN_KEY, String(now));
  } catch { return false; }
  location.reload();
  return true;
}
boot().catch((err) => {
  console.error(err);
  fontsNow();
  // This phone's data was saved by a newer version of Ospeli, or cannot be read (#226): nothing was
  // written, and the core's own words say what to do.
  if (err?.name === STORED_NEWER || err?.name === STORED_UNREADABLE) {
    main.innerHTML = `<div class="card notice" role="alert" data-test="stored-data"><h2>${err.name === STORED_NEWER ? 'Update Ospeli' : 'Ospeli could not start'}</h2><p></p></div>`;
    main.querySelector('p').textContent = err.message;
    return;
  }
  if (startAgainOnce(err)) return;
  // With no connection on a first open, the app's files are not on the phone yet (#86 lead read).
  const why = navigator.onLine === false
    ? 'This phone has no connection, and Ospeli needs one the first time it opens. Connect, then reload the page.'
    : 'Reload the page. If this keeps happening, your browser may be blocking storage.';
  // role="alert", as boot.js's and the stored-data card's: read out at once (reliability lane, 28 Dec).
  main.innerHTML = `<div class="card notice" role="alert" data-test="boot-failed"><h2>Ospeli could not start</h2><p>${why}</p></div>`;
});

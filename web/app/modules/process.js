// Process maps (backlog PM1): map a process step by step and role by role, see where the time
// goes, and try a change in a Proposed version beside Today. Every control runs a named command
// (core/commands.js: ospeli_maps_list, ospeli_maps_get, ospeli_maps_suggest, ospeli_maps_create, map.step.*, ospeli_maps_try_suggestion,
// ospeli_maps_hide_suggestion, ospeli_maps_reset_proposed, ospeli_maps_guide_set, ospeli_maps_agree), the same ones an agent would.
// Walk mode (backlog PM2): #/process/walk is the walk in progress (modules/walk.js); a finished walk
// opens here as a map whose times are shown in whole minutes (modules/result-words.js) and labelled as measured on one walk.
// Deep link: #/process/<mapId>. The guide is rule-based, says why, and has an off switch.
// A map made from a walk has two tabs (walk-first week, crew night 3): Result (#/process/<mapId>),
// the one-screen answer with the bars, the step table and Print, Copy, CSV and Share
// (modules/result-view.js); and Edit map (#/process/<mapId>/edit), the step list, the guide and
// Today / Proposed. A map typed by hand has no tabs.
import { h } from './ui.js';
import { fmtMinutes, EXAMPLES } from '../core/processmap.js';
import { WALK_VOCAB, ROLE_NOT_SET, NO_ROLE_YET, roleGiven, roleWords, stepsInSeconds, PLANNED_WAIT_RULE, NOT_ALWAYS_WASTE, WALK_BASIS, RANGE_BASIS, timesWords, waitBeyondPace, PACE_CHECK_WORDS } from '../core/walk.js';
import { renderWalk, aimShort } from './walk.js';
import { minWords, waitWords as stepTime, waitAmount, longestAmount, rangeWords, fromCoreSpan, spanOf, totalSpan, longestOneWalk, oneWalkTop, oneWalkParts, withHoldUp, withWalksHoldUps, WAITING_DEF, longestWalks, NO_LONG_WAIT, SAME_RULE, guideTitle, rangeBasisWords, hotWords } from './result-words.js';
import { proposalsCard } from './proposals.js';
import { departmentById } from './departments.js';
import { ROUNDING_WORDS } from '../core/durations.js';
import { siteDate, siteHHMM } from '../core/site-clock.js';
import { visitWordsBlock, visitTimes, WAIT_TO_BE_SEEN, DOOR_TO_DOOR } from '../core/visit-words.js';
import { recordsOf, resultModel, barsCard, placeBars, tableCard, extrasCard, actionsRow, summaryOf, compareCard, changeBox, longestLine } from './result-view.js';
import { paceCard } from './result-pace.js';
import { resultActionCard } from './result-action.js';
import { ourWayCard } from './our-way.js';
import { runChart } from './result-run.js';
import { chartPoints, markAt, CHART_FROM } from './result-chart.js';
import { recordFromSteps, walkItems, walksDatesText, stepSpans, walksLongest, changeHeadline, guideAfterChange, waitBeforeOf, againLines, sourceLine, lookLine, oneWalkShare, oneWalkTotals, walkWaiting, walkWaitSec, visitItems, stoodTop, walksHoldUps, infoHandsOnLine } from './result-data.js';

const ROLE_COLOURS = ['#0A9396', '#EE9B00', '#E0583E', '#0B2F4E', '#94D2BD', '#7A5C9E', '#3E7CB1', '#A0522D', '#5B8C5A', '#C2185B'];
const SOURCE_TEXT = {
  discharge: 'From the decision to go home to the bed being ready again.',
  fault: 'From a nurse finding broken equipment to it being back in service.',
  ed: 'From arrival at the emergency department to a ward bed.',
};
const phone = () => window.matchMedia('(max-width: 640px)').matches;

// #334: what an interruption is. The walk follows the patient or item, so the time a step stood
// still is waiting for them (core/walk.js keeps it inside the step's waiting, interruptedWaitSec).
const INTERRUPTION_DEF = 'An interruption is a step marked “Step held up” and then carried on. The walk follows the patient or item, so the time the step stood still counts as waiting, whatever staff were doing; the table says it on the step\'s row. Local definition.';
// A first walk's list step it did not tap (#467 item 6), as the Result's walk 1 column says it.
const NOT_TIMED_1 = 'not timed on walk 1';

export async function render(el, ctx) {
  const { core } = ctx;
  // #/process/<mapId>/edit/<stepId>: Edit map opened at that step ("Name this step" on the Result tab).
  const atStep = ctx.rest[1] === 'edit' && /^[A-Za-z0-9-]{1,80}$/.test(ctx.rest[2] || '') ? ctx.rest[2] : null;
  // #/process/<mapId>/edit/<stepId>/role: the same, at the step's role ("Add the role" on the Result tab, #182 item 25).
  const atRole = !!atStep && ctx.rest[3] === 'role';
  const ui = { mapId: ctx.rest[0] || null, version: 'today', view: phone() ? 'list' : 'map', editing: atStep, busy: false, waitOpen: null, tab: ctx.rest[1] === 'edit' ? 'edit' : 'result' };
  const body = h('div', { 'data-test': 'process-body' });
  // T: how a time reads on the map in view (minutes, or seconds for a map made from a walk).
  let T = fmtMinutes; let todayView = []; let walkOff = null; let walkNow = null;
  // On a map made from a walk: the step or steps with the longest wait, when it reaches the floor
  // and the clock did not move. Null on other maps, which ring the biggest wait as before.
  let hotIds = null; let walkedNow = false;
  // A first walk's list steps not tapped (#467 item 6): from its record's notTimed. "Not timed on walk 1", never "added by hand".
  let notTimedNow = new Set();
  // On a map with two or more walks, in its walks version: each step's range across the walks, by step id.
  let rangeOf = null; let rangeNow = null;
  // The same, from the walks' own records (#182 item 22): counted on the walks where the step happened.
  let spansOf = null;
  // The step form when it opens inside the step list, at the step it changes.
  let editorNow = null;
  const isHot = (a, s) => (hotIds ? hotIds.includes(s.id) : a.biggestWaitStepId === s.id);
  // What the first version is called: "Today", or "This walk" on a map made from one walk.
  let NOW = 'Today';
  const props = proposalsCard(ctx, {
    match: (p) => p.command.startsWith('ospeli_maps_'),
    describe: (p) => {
      const what = {
        // Issue #106: the title the agent gave and the example's own name, so two proposals can be told apart.
        'ospeli_maps_create': `${EXAMPLES[p.input.from] ? `Start a map from the example "${EXAMPLES[p.input.from].title}"` : 'Start a blank map'}${p.input.title ? ` called "${p.input.title}"` : ''}`, 'ospeli_maps_step_add': `Add step "${p.input.name}"`, 'ospeli_maps_step_update': `Change step ${p.input.stepId}`,
        'ospeli_maps_step_move': `Move step ${p.input.stepId} ${p.input.direction}`, 'ospeli_maps_step_remove': `Remove step ${p.input.stepId}`,
        'ospeli_maps_try_suggestion': `Try in What if: ${p.input.suggestionId}`, 'ospeli_maps_hide_suggestion': `Hide suggestion ${p.input.suggestionId}`,
        'ospeli_maps_reset_proposed': 'Reset What if',
      }[p.command] || p.command;
      return `${p.input.mapId ? `${p.input.mapId}: ` : ''}${what}`;
    },
  });
  const guideBtn = h('button', { type: 'button', class: 'chip-btn guide-switch', 'data-test': 'guide-switch', 'data-cmd': 'ospeli_maps_guide_set', 'aria-pressed': 'true' }, 'Guide: On');
  const guideHome = h('div', { class: 'guide-head' }, guideBtn, h('span', { class: 'meta' }, 'People decide; Ospeli suggests.'));
  const pageHead =
    h('div', { class: 'page-head' },
      h('div', {},
        h('p', { class: 'eyebrow' }, 'Process maps'),
        h('h1', {}, 'See where the time goes'),
        h('p', {}, 'Walk a visit and get a timed map, or map how work flows step by step and role by role. Changes you try go into a What if version; Today stays as it is.')),
      guideHome);
  el.append(pageHead, props.el, body);

  let list = { maps: [], examples: [], guideOn: true };
  const run = async (name, input) => {
    if (ui.busy) return null;
    ui.busy = true;
    try { return await ctx.run(name, input); } catch (err) { ctx.toast(`Not saved. ${err.message}`); return null; } finally { ui.busy = false; }
  };

  guideBtn.addEventListener('click', async () => {
    const out = await run('ospeli_maps_guide_set', { on: !list.guideOn });
    if (out) { ctx.toast(out.guideOn ? 'Guide on.' : 'Guide off. Maps, times and editing all still work.'); await draw(); }
  });

  async function create(from) {
    const out = await run('ospeli_maps_create', { from });
    if (out) { location.hash = `#/process/${out.mapId}`; }
  }

  // "Walk the next patient": the repeat walk of a walked map (ospeli_walks_start with mapId, on the
  // before-you-walk points of modules/walk.js). The main button wherever a walked map is shown.
  // The walk's own word (ospeli/ospeli#220): a pharmacy walks the next prescription, a laboratory the next
  // sample. A map with no department, or a department with no word of its own, keeps "patient".
  const nextWord = (department) => WALK_VOCAB[department]?.thing || 'patient';
  const nextPatientBtn = (mapId, label, department = null) => h('a', { class: 'btn walk-again', href: `#/process/walk/${mapId}`, 'data-test': 'walk-again', ...(label ? { 'aria-label': label } : {}) }, `Walk the next ${nextWord(department)}`);

  // Walk mode entry: first on the page. A walk in progress (a reload, a phone handed over) is offered again.
  // repeatFirst: a walked map of this department is listed above, so a new map is the second choice.
  function walkCard(repeatFirst = false) {
    if (walkNow) {
      return h('section', { class: 'card walk-card', 'aria-labelledby': 'walkcard-h', 'data-test': 'walk-card' },
        h('h2', { id: 'walkcard-h' }, 'Walk in progress'),
        h('p', {}, `${walkNow.title} · ${walkNow.steps.length} ${walkNow.steps.length === 1 ? 'step' : 'steps'} saved. The clock is still running.`),
        h('div', { class: 'form-actions' },
          h('a', { class: 'btn', href: '#/process/walk', 'data-test': 'walk-continue' }, 'Continue walk'),
          h('button', { type: 'button', class: 'btn btn-ghost', 'data-cmd': 'ospeli_walks_discard', 'data-test': 'walk-card-delete',
            onclick: async () => { if (!window.confirm('Delete this walk? Its times are not kept.')) return; if (await run('ospeli_walks_discard', {})) { ctx.toast('Walk deleted.'); draw(); } } }, 'Delete walk')));
    }
    return h('section', { class: 'card walk-card', 'aria-labelledby': 'walkcard-h', 'data-test': 'walk-card' },
      h('h2', { id: 'walkcard-h' }, repeatFirst ? 'Walk a different visit' : 'Walk it and time it'),
      h('p', {}, repeatFirst ? `For another kind of visit, start a new map. To time the same visit again, use “Walk the next ${nextWord(ctx.department)}” on its map above.`
        : 'Follow one visit with your phone and time each step as it happens. Finish, and you get a timed map. No names, no patient details. Works with no connection.'),
      // One tap opens the before-you-walk points (modules/walk.js); the walk and its clock start there.
      // "Start a new map" says so to the walk screen (?map=new), which then leads with a new map, not this one (walk-one-map).
      h('a', { class: `btn walk-start${repeatFirst ? ' btn-ghost' : ''}`, href: repeatFirst ? '#/process/walk?map=new' : '#/process/walk', 'data-test': 'walk-start' }, repeatFirst ? 'Start a new map' : 'Start a walk'));
  }

  function chooser(withHeading) {
    return h('section', { class: 'card map-chooser', 'aria-labelledby': 'chooser-h', 'data-test': 'map-chooser' },
      h('h2', { id: 'chooser-h' }, withHeading),
      h('p', { class: 'meta' }, 'Walk a visit, open an example to see how it works, or start a blank map for your own process. Lanes use your own words, from a small clinic to a large hospital.'),
      h('div', { class: 'chooser-grid' },
        list.examples.map((e) => h('button', { type: 'button', class: 'choice', 'data-cmd': 'ospeli_maps_create', 'data-from': e.from, onclick: () => create(e.from) },
          h('b', {}, e.title), h('span', {}, SOURCE_TEXT[e.from] || 'An example process.'), h('span', { class: 'tag' }, 'Example'))),
        h('button', { type: 'button', class: 'choice blank', 'data-cmd': 'ospeli_maps_create', 'data-from': 'blank', onclick: () => create('blank') },
          h('b', {}, 'Blank map'), h('span', {}, 'Describe your own process, step by step.'))));
  }

  async function draw() {
    if (walkOff) { walkOff(); walkOff = null; }
    if (guideBtn.parentNode !== guideHome) guideHome.prepend(guideBtn);
    walkNow = (await ctx.run('ospeli_walks_get', {})).walk;
    const walking = ui.mapId === 'walk';
    // During a walk the screen holds the walk and nothing else.
    pageHead.hidden = walking; props.el.hidden = walking;
    if (walking) { walkOff = await renderWalk(body, ctx, ctx.rest[1] || null); return; }
    list = await ctx.run('ospeli_maps_list', { limit: 200 });
    guideBtn.setAttribute('aria-pressed', String(list.guideOn));
    guideBtn.textContent = `Guide: ${list.guideOn ? 'On' : 'Off'}`;
    const have = () => list.maps.some((m) => m.id === ui.mapId);
    if (ui.mapId && !have() && ctx.historyDone) {
      // A first open by a link to a map: the example's maps come in with its walks, so wait for them once.
      await ctx.core.historyReady(); await ctx.historyDone;
      list = await ctx.run('ospeli_maps_list', { limit: 200 });
    }
    if (ui.mapId && !have()) ui.mapId = null;
    headFor();
    if (!ui.mapId) {
      // A walked map is walked again from its own row: the next patient goes onto the same map
      // (UX review 23 Nov: "Start a walk" made a new map that nobody linked to the first).
      const walkedMaps = list.maps.filter((m) => m.walk && m.steps);
      const deptOf = new Map(await Promise.all(walkedMaps.map(async (m) => [m.id, (await ctx.run('ospeli_maps_get', { mapId: m.id, format: 'short' })).walk?.department || null])));
      // A walked map of this department (or one walked before departments were kept) comes first.
      const here = walkedMaps.some((m) => !deptOf.get(m.id) || !ctx.department || deptOf.get(m.id) === ctx.department);
      const mapsBox = list.maps.length ? h('section', { class: 'section', 'aria-labelledby': 'maps-h' },
        h('h2', { id: 'maps-h' }, 'Your maps'),
        h('ul', { class: 'map-list' }, list.maps.map((m) => h('li', { class: m.walk && m.steps ? 'is-walked' : null },
          h('a', { href: `#/process/${m.id}`, 'data-test': 'map-link' }, h('b', {}, m.title),
            h('span', { class: 'meta' }, m.walk && m.walkCount > 1 ? `${m.steps} steps · ${m.walkCount} walks`
              : m.walk ? `${m.steps} steps · ${stepTime(m.elapsedSecToday)} start to finish · measured on one walk`
              : `${m.steps} steps · ${fmtMinutes(m.elapsedToday)} start to finish${m.elapsedProposed !== m.elapsedToday ? ` · What if ${fmtMinutes(m.elapsedProposed)}` : ''}`)),
          m.walk && m.steps && !walkNow ? nextPatientBtn(m.id, `${m.title}: walk the next ${nextWord(deptOf.get(m.id))} on the same ${m.steps} steps`, deptOf.get(m.id)) : null)))) : null;
      const card = walkCard(here && !walkNow);
      body.replaceChildren(...[here && !walkNow ? mapsBox : card, here && !walkNow ? card : mapsBox, chooser(list.maps.length ? 'Start another map' : 'No maps yet')].filter(Boolean));
      return;
    }
    await drawMap();
  }
  // On a phone, an open map starts at its title: the page heading is kept for screen readers only.
  const headFor = () => pageHead.classList.toggle('on-map', !!ui.mapId && ui.mapId !== 'walk');

  async function drawMap() {
    const m = await ctx.run('ospeli_maps_get', { mapId: ui.mapId });
    const walked = !!m.walk;
    // A walked map: the Result tab always reads the walks themselves, never a what-if.
    const tab = walked ? ui.tab : null;
    if (tab === 'result') { ui.version = 'today'; ui.editing = null; }
    const sugg = await ctx.run('ospeli_maps_suggest', { mapId: ui.mapId, version: ui.version });
    // Two or more walks of one step list (issue #124 item 1): the map reads as a range, lowest to
    // highest, in whole minutes, with no percentage. One walk reads as before.
    const rg = walked ? m.range : null;
    const multi = !!rg && rg.count > 1;
    T = walked ? minWords : fmtMinutes;
    NOW = multi ? 'The walks' : walked ? 'This walk' : 'Today';
    // A walked map says "measured" only where that is true: on the walk version, and only while
    // no time was changed by hand and no step was added by hand (a step walk 1 did not time was not, #467 item 6).
    notTimedNow = new Set(walked ? (await recordsOf(core, m))?.find((r) => r.id === m.walk.id)?.notTimed || [] : []);
    const byHand = walked && m.today.steps.some((x) => x.edited || (x.waitSec == null && x.workSec == null && !notTimedNow.has(x.id)));
    const measuredView = walked && ui.version === 'today';
    // The device's own date format (issue #41) on the site's clock, the one the top bar shows (#370).
    const day = (iso) => siteDate(iso, { weekday: 'short', day: 'numeric', month: 'short' });
    // 24-hour, as the top bar writes the time (ospeli/ospeli#465 item 4): one form on the walk's pages.
    const clock = (iso) => siteHHMM(iso);
    // A walk's day and start time, or nothing when the record has no start time (an imported or older one, #242).
    const whenOf = (iso) => (Number.isFinite(Date.parse(iso)) ? `${day(iso)}, ${clock(iso)}` : '');
    const statsOf = (part) => (walked ? part.statsSec : part.stats);
    const inView = (list) => (walked ? stepsInSeconds(list) : list);
    todayView = inView(m.today.steps);
    const v = m[ui.version]; const t = statsOf(m.today);
    const steps = inView(v.steps); const a = statsOf(v);
    const roles = [...new Set([...m.today.steps, ...m.proposed.steps].map((s) => s.role))];
    const colour = (r) => ROLE_COLOURS[Math.max(0, roles.indexOf(r)) % ROLE_COLOURS.length];
    const isP = ui.version === 'proposed';
    // What a version is called in "Our way since … from …" (#389). The version a change is tried in is
    // "What if" on screen, not "Proposed", which an agent's proposal uses (#182 item 25).
    const wayLabel = (ver) => (ver === 'proposed' ? 'What if' : multi ? 'the walks' : walked ? 'this walk' : 'Today');
    walkedNow = walked;
    const moved = walked && !!m.walk.clockMoved;
    const top = walked && !moved ? oneWalkTop(steps) : [];
    hotIds = walked ? top.map((x) => x.id) : null;
    const rangeView = multi && measuredView;
    rangeOf = rangeView ? new Map(rg.steps.map((x) => [x.stepId, x])) : null; rangeNow = rangeView ? rg : null;
    // On the walks version the ring goes to every step that was a walk's longest wait.
    if (rangeView) hotIds = rg.longest.map((l) => l.stepId).filter(Boolean);
    const first = multi ? rg.walks[0] : null;
    // "Walk the next patient" (walk 2 of 3): the walk and its clock start on the before-you-walk points.
    const nextNo = walked ? rg.count + 1 : 0;
    const againBtn = walked && !walkNow && m.today.steps.length ? h('div', { class: 'walk-again-box' },
      nextPatientBtn(m.id, null, m.walk?.department || null),
      h('p', { class: 'meta', 'data-test': 'walk-again-note' }, `Walk ${nextNo}${nextNo <= rg.aim ? ` of ${rg.aim} to ${rg.aimUpTo}` : ''} on the same steps.${nextNo <= rg.aim ? ` ${aimShort}` : ''} ${core.practice ? 'Practice: not saved.' : 'Saved on this device only.'}`)) : null; // in practice nothing is kept (site faults, 28 Dec)

    const seg = (id, label, on, onclick, extra = {}) => h('button', { type: 'button', class: 'chip-btn', 'aria-pressed': String(on), 'data-test': id, onclick, ...extra }, label);
    // The walks' own records, for the Result tab's bars, table, CSV and the "at" in the headline.
    // One walk: its stored record too, for what only it holds (the reason for the wait under way at Finish, #467 item 4).
    const records = walked ? (multi ? await recordsOf(core, m) : null) || (multi ? null : [recordFromSteps(stepsInSeconds(m.today.steps), m.walk, (await recordsOf(core, m))?.[0])]) : null;
    // A step done again, on its own line on the first result of one walk (night 6 item 1). With two or
    // more walks the line is under the bars (result-view.js), so the first bar stays on the first screen.
    const againLine = records && !multi ? againLines(m.today.steps, records) : null;
    // Said in "How to read this" when it applies (night 6 review): what a redo's time is, and what "from the list" means.
    const againAny = !!(records && againLines(m.today.steps, records));
    const namesAny = !!(records && sourceLine(m.today.steps, records, m.walk?.department || null));
    const night6Notes = () => [
      momentWords ? h('li', { 'data-test': 'read-moment' }, momentWords) : null,
      againAny ? h('li', { 'data-test': 'read-again' }, 'Done again: a step timed a second time on the same visit. Its hands-on time after the first time is part of the hands-on above. The walk does not say why; ask the people who did it.') : null,
      namesAny ? h('li', { 'data-test': 'read-names' }, '“From the list”: the step the department\'s example list offered next, kept without the person walking choosing it. The role comes with the list step in the same way. On the step table such a name or role is underlined with dashes. Check those names and roles in Edit map.') : null,
      // What one walk cannot show (#170 point 6): on every walked map, so also on paper (the box opens for print).
      records ? h('li', { 'data-test': 'look-line' }, lookLine(records.length, m.walk?.department || null)) : null];
    // Moments (Builder, 29 Nov): one tap, no hands-on time. Said once in "How to read this" (crew night 15).
    const momentAny = !!(records && records.some((r) => r.steps.some((x) => x.moment))) || m.today.steps.some((x) => x.moment);
    const clockAny = !!(records && records.some((r) => r.steps[0]?.moment && !(r.steps[0].waitSec > 0)));
    const momentWords = momentAny ? `A moment, such as “Arrived” or “Left department”, is one tap: it has no hands-on time, only the wait before it.${clockAny ? ' Where a walk began with the patient arriving, the clock started at that tap, so that row has no wait.' : ''}` : null;
    const againEl = () => (againLine ? h('p', { class: 'wa-line', 'data-test': 'result-again' }, againLine) : null);
    // Once a change is marked with walks on both sides, no screen gives one range across it (#189 night 5
    // item 1): Edit map's step ranges, ring and guide read the walks after the change, as the headline does.
    const lo = rangeView && records && records.length === rg.walks.length ? walksLongest(m.today.steps, records, rg) : null;
    const mark = rangeView && Number.isInteger(m.changeAfterWalk) && m.changeAfterWalk > 0 ? Math.min(m.changeAfterWalk, rg.count) : 0;
    const split = mark && lo ? changeHeadline({ list: m.today.steps, records, rg, afterWalk: mark }) : null;
    const inStep = (w) => w.usable !== false && (!split || w.n > mark);
    spansOf = lo ? stepSpans(m.today.steps, records, rg.walks.map(inStep)) : null;
    if (split) { rangeNow = walksLongest(m.today.steps, records, rg, rg.walks.filter(inStep).map((w) => w.n)); hotIds = rangeNow.longest.map((l) => l.stepId).filter(Boolean); }
    const dept = walked && m.walk.department ? departmentById(m.walk.department)?.name || null : null;
    // The header line of the Result tab: department, walks and dates, in the device's own format.
    const dates = (() => {
      if (!walked) return '';
      if (!multi) return `Walked ${day(m.walk.startedAt)}, started ${clock(m.walk.startedAt)}`;
      // First to last start; a walk with no start time is left out, and with none nothing is said (#242).
      return walksDatesText(rg.walks);
    })();
    const tabs = walked ? tabList(m.id) : null;
    // A finished walk's map can be renamed here (SIM-1, ospeli/ospeli#484): the walk's own "Rename this walk"
    // is gone once it is finished, and the site lead names each map after its site (for example
    // "Morning clinic visit, Main site") so two sites' maps stay apart when the week is combined (#444).
    const renameBit = () => {
      const word = walked ? 'walk' : 'map';
      // Beside "← All maps", on the line it already takes: the Result keeps its first screen (#484).
      if (!ui.renaming) return h('button', { type: 'button', class: 'linkish map-rename-line', 'data-test': 'map-rename', onclick: async () => { ui.renaming = { text: m.title, looks: null }; await drawMap(); document.getElementById('map-rename-in')?.focus(); } }, `Rename this ${word}`);
      const save = async (form, extra = {}) => {
        const title = (form.querySelector('input')?.value || '').trim();
        if (!title || title === m.title) { ui.renaming = null; drawMap(); return; }
        ui.renaming = { text: title, looks: null };
        try {
          await ctx.run('ospeli_maps_rename', { mapId: m.id, title, ...extra });
          ui.renaming = null; ctx.toast(`Named ${title}.`);
        } catch (err) {
          if (err.detail?.confirm === 'notAName') ui.renaming = { text: title, looks: err.detail.looksLike };
          else ctx.toast(`Not saved. ${err.message}`);
        }
        await drawMap();
      };
      const r = ui.renaming;
      return h('form', { class: 'map-rename', 'data-test': 'map-rename-form', onsubmit: (e) => { e.preventDefault(); save(e.currentTarget); } },
        h('label', { for: 'map-rename-in' }, `What is this ${word} of?`),
        h('input', { id: 'map-rename-in', maxlength: '80', autocomplete: 'off', value: r.text, oninput: (e) => { ui.renaming.text = e.target.value; } }),
        r.looks ? h('div', { class: 'name-question', role: 'alert', 'data-test': 'name-question' },
          h('p', {}, h('b', {}, `Is “${r.looks}” a person's name?`)),
          h('p', {}, 'Name the place or service instead, for example Outpatient CT.'),
          h('div', { class: 'form-actions' },
            h('button', { type: 'button', class: 'btn', onclick: async () => { ui.renaming.looks = null; await drawMap(); document.getElementById('map-rename-in')?.focus(); } }, 'Change it'),
            h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'name-keep', onclick: (e) => save(e.currentTarget.closest('form'), { notAName: true }) }, 'Not a name. Save it'))) : null,
        h('div', { class: 'form-actions' },
          r.looks ? null : h('button', { type: 'submit', class: 'btn', 'data-cmd': 'ospeli_maps_rename', 'data-test': 'map-rename-save' }, 'Save name'),
          h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => { ui.renaming = null; drawMap(); } }, 'Cancel')));
    };
    const head = tab === 'result' ? h('div', { class: 'map-head result-head' },
      h('div', {},
        h('a', { href: '#/process', class: 'back' }, '← All maps'), ui.renaming ? null : ' ', ui.renaming ? null : renameBit(),
        h('h2', { id: 'map-h', 'data-test': 'map-title' }, m.title),
        ui.renaming ? renameBit() : null,
        h('p', { class: 'walk-when', 'data-test': 'result-header' },
          h('span', { class: 'chip walk-badge', 'data-test': 'walk-badge' }, multi ? `${rg.count} walks` : byHand ? 'One walk, changed by hand' : 'Measured on one walk'),
          dept ? h('span', { class: 'rh-bit', 'data-test': 'result-dept' }, ` ${dept}${dates ? ' ·' : ''}`) : null, dates ? ` ${dates}` : null)),
      tabs) : h('div', { class: 'map-head' },
      h('div', {},
        h('a', { href: '#/process', class: 'back' }, '← All maps'),
        h('h2', { id: 'map-h', 'data-test': 'map-title' }, `${m.title} · ${isP ? 'What if' : NOW}`),
        multi ? h('p', { class: 'walk-when' }, h('span', { class: 'chip walk-badge', 'data-test': 'walk-badge' }, !measuredView ? 'What-if, not measured' : `${rg.count} walks`),
          !measuredView ? ` From walk 1's times (${day(first.startedAt)}, ${clock(first.startedAt)})` : null)
        : walked ? h('p', { class: 'walk-when' }, h('span', { class: 'chip walk-badge', 'data-test': 'walk-badge' }, !measuredView ? 'What-if, not measured' : byHand ? 'One walk, changed by hand' : 'Measured on one walk'),
          ` Walked ${day(m.walk.startedAt)}, started ${clock(m.walk.startedAt)}`) : null,
        m.start ? h('p', { class: 'meta' }, `Starts when: ${m.start}`) : null),
      tabs,
      h('div', { class: 'chips', role: 'group', 'aria-label': 'Version' },
        seg('v-today', NOW, !isP, () => { ui.version = 'today'; ui.editing = null; drawMap(); }),
        seg('v-proposed', m.changed ? 'What if (changed)' : 'What if', isP, () => { ui.version = 'proposed'; ui.editing = null; drawMap(); })));

    const stat = (val, label, was, better) => h('div', { class: 'pm-stat' }, h('b', {}, val), h('span', {}, label),
      isP && was != null && was !== val ? h('span', { class: `was${better ? ' better' : ''}` }, `${NOW.toLowerCase()}: ${was}`) : null);
    // Waiting share (local definition), as a whole percent: result-data.js oneWalkShare. A paused walk's
    // share is worked out from the seconds (#218), over the time seen; a walk never paused, from the
    // whole minutes shown beside it while both are said in minutes (#189 night 5 item 6).
    const waitShare = (x) => oneWalkShare({ wait: x.wait, work: x.work, elapsed: x.elapsed, notSeen: extra.notSeen });
    // On a walked map: waiting a person marked planned or required (still waiting), and time not seen (paused).
    const extrasOf = (list) => ({ planned: list.reduce((n, x) => n + (x.plannedWait ? x.wait || 0 : 0), 0), notSeen: list.reduce((n, x) => n + (x.waitNotSeenSec || 0) + (x.workNotSeenSec || 0), 0) });
    const extra = walked ? extrasOf(steps) : { planned: 0, notSeen: 0 };
    // A walked map opens with the answer (walk-first week, night 2): the longest wait first, then
    // start to finish and waiting, then the main button; every caveat and definition is gathered
    // in one "How to read this", one tap away. Whole minutes (modules/result-words.js); the exact
    // seconds stay in data-sec.
    const walkWord = (w) => `Walk ${w.n}${whenOf(w.startedAt) ? `: ${whenOf(w.startedAt)}` : ''}${w.clockMoved ? ' · the phone\'s clock changed, left out' : w.stoppedEarly ? ' · stopped early, left out of the totals' : ''}`;
    const partOf = (r) => (r.n < rg.count ? ` (${r.n} of ${rg.count} walks)` : '');
    // The reason a person recorded on the walk for that wait follows it, in its own words (#189 night 5 item 4).
    const headline = (w, none, sec = null, reason = null) => h('p', { class: 'wa-head', 'data-test': 'walk-longest', ...(w ? {} : { 'data-none': 'true' }), ...(w && sec != null ? { 'data-sec': String(sec) } : {}) },
      w ? [h('b', {}, w.lead), w.text, reason ? ['. ', h('span', { class: 'wa-reason', 'data-test': 'walk-reason-said' }, reason)] : null] : none);
    // What the map says about its own steps (rule of 21 Nov: unnamed, interrupted and hand-edited steps are said).
    const stepFacts = (list) => {
      const unnamed = list.filter((x) => x.role === 'Not set' || /^Step \d+$/.test(x.name)).length;
      const stopped = rangeView ? 0 : list.filter((x) => x.interrupted || x.interruptions).length;
      const edited = list.filter((x) => x.edited).length; const added = list.filter((x) => x.waitSec == null && x.workSec == null && !notTimedNow.has(x.id)).length;
      const notTimed = list.filter((x) => notWalked1(x)).length;
      const bits = [unnamed ? `${unnamed} ${unnamed === 1 ? 'step has' : 'steps have'} no name or role yet` : null, stopped ? `${stopped} ${stopped === 1 ? 'step was' : 'steps were'} interrupted` : null,
        edited ? `${edited} ${edited === 1 ? 'step\'s time was' : 'steps\' times were'} changed by hand` : null, added ? `${added} ${added === 1 ? 'step was' : 'steps were'} added by hand, not timed` : null,
        notTimed ? `${notTimed} list ${notTimed === 1 ? 'step was' : 'steps were'} not timed on walk 1` : null].filter(Boolean);
      return bits.length ? `${bits.join('; ')}. Each is marked on its step below.` : null;
    };
    const anyPartly = (sp) => sp && (sp.partly || sp.maxAtLeast);
    const readThis = (items) => h('details', { class: 'read-this', 'data-test': 'read-this' },
      h('summary', {}, 'How to read this'),
      h('ul', {}, items.filter(Boolean).map((x) => (typeof x === 'string' ? h('li', {}, x) : x))),
      visitWordsBlock(h));
    // Steps after the visit are timed, on their own clock: the note says so where the map has one (Domain lead, 28 Nov).
    const lastWords = (m.today?.steps || []).some((x) => x.afterVisit) ? 'Steps after the visit are timed apart and are not in the totals. Nothing after them is recorded.' : 'Time after the last step is not recorded.';
    const walkNoteText = rangeView
      ? `Same step list, one bar per walk. This is what happened on ${rg.count} visits, not how the process usually runs. ${lastWords}${rg.walks.some((w) => w.guidanceSeen === false) ? ' The before-you-walk points were not confirmed for every walk.' : ''}`
      : walked ? `Times from ${multi ? 'walk 1' : 'one walk'} on ${day(m.walk.startedAt)}, started ${clock(m.walk.startedAt)}. This is what happened once, not how the process usually runs. ${lastWords}${byHand ? ' Some times or steps were changed by hand after the walk.' : ''}${m.walk.guidanceSeen === false ? ' The before-you-walk points were not confirmed for this walk.' : ''}` : '';
    const walkNote = (inside) => h(inside ? 'li' : 'p', { class: inside ? 'walk-note' : 'meta notice walk-note', 'data-test': 'walk-note' }, walkNoteText);
    let rangeAnswer = null;
    // "How to read this": on the Result tab, after the table; it holds every caveat and definition.
    let readBox = null;
    // The same caveats the guide's own notes repeat (#182 item 13): said once, here.
    const limits = 'People may work differently when someone is watching, and work that ran at the same time as another step is not recorded. Steps are timed, never people.';
    const tableWords = 'The table shows each step walk by walk: the wait before the step, then the hands-on time. A step not on the list stays on its own walk; a step done again shows each time on its own. Time a step stood still after an interruption is not in its wait: it is said on the step\'s row.';
    if (rangeView) {
      const tot = { elapsed: totalSpan(rg, 'elapsed'), wait: totalSpan(rg, 'wait'), work: totalSpan(rg, 'work') };
      // Each walk's longest wait by the wait before the step (#180 point 2), from the walks' records.
      // A step that stood still at least as long as a walk's longest wait is named after it (#430).
      const lw = withWalksHoldUps(lo ? longestWalks(lo) : longestWalks(rg, records), lo ? walksHoldUps(m.today.steps, records, lo) : []);
      // The longest of the walks' waiting totals (#430): "No wait of 30 seconds" is never said beside 30 s or more without why.
      const most = { sec: Math.max(0, ...(records || []).map((r, k) => (rg.walks[k]?.usable === false ? 0 : walkWaiting(m.today.steps, r).sec))) };
      const plannedLong = (records || []).some((r) => visitItems(m.today.steps, r).some((x) => x.planned && x.waitBeforeSec >= 30));
      // Once a change is marked with walks on both sides, the answer never mixes them (#189 night 5 item 1).
      const sideTot = (after) => spanOf(rg.walks.filter((w) => w.complete && (w.n > mark) === after).map((w) => [w.elapsedSec, false]));
      const sideCount = (sp) => (sp.n ? ` (${sp.n} ${sp.n === 1 ? 'walk' : 'walks'})` : '');
      const partly = anyPartly(tot.wait) || anyPartly(tot.work) || rg.steps.some((x) => x.wait.maxAtLeast || x.work.maxAtLeast);
      rangeAnswer = h('section', { class: 'card walk-answer', 'data-test': 'walk-answer', 'aria-label': 'What these walks showed' },
        ...(split ? [
          split.none ? h('p', { class: 'wa-head', 'data-test': 'walk-longest', 'data-none': 'true' }, split.text) : headline(split, null, null, split.reason),
          split.before ? h('p', { class: 'wa-line wa-before', 'data-test': 'walk-before-change' }, split.before) : null,
          split.few ? h('p', { class: 'wa-line wa-few', 'data-test': 'walk-few' }, split.few) : null,
          // The sides name different steps: the after-side step's own wait before the change (review fix 1).
          split.same ? h('p', { class: 'wa-line wa-same', 'data-test': 'walk-before-same' }, split.same) : null,
          split.both && sideTot(true).n && sideTot(false).n ? h('p', { class: 'wa-line', 'data-test': 'walk-range', 'data-sec': `${sideTot(true).min}-${sideTot(true).max}` }, h('b', {}, 'Start to finish: '), `${rangeWords(sideTot(false))} before${sideCount(sideTot(false))}, ${rangeWords(sideTot(true))} after${sideCount(sideTot(true))}`) : null,
          split.both ? null : sideTot(true).n ? h('p', { class: 'wa-big', 'data-test': 'walk-range', 'data-sec': `${sideTot(true).min}-${sideTot(true).max}` }, h('b', {}, rangeWords(sideTot(true))), ` start to finish after the change${sideCount(sideTot(true))}`) : null,
          !split.both && sideTot(false).n ? h('p', { class: 'wa-line', 'data-test': 'walk-range-before' }, `Before the change: ${rangeWords(sideTot(false))} start to finish${sideCount(sideTot(false))}.`) : null,
        ] : [headline(lw, NO_LONG_WAIT(true, most, { planned: plannedLong }), null, lo?.reason)]),
        split ? null : tot.elapsed.n ? h('p', { class: 'wa-big', 'data-test': 'walk-range', 'data-sec': `${tot.elapsed.min}-${tot.elapsed.max}` }, h('b', {}, rangeWords(tot.elapsed)), ` start to finish${partOf(tot.elapsed)}`)
          : h('p', { class: 'wa-line', 'data-test': 'walk-range' }, 'No walk has been walked to the end of the list yet, so there is no start-to-finish time.'),
        !split && tot.elapsed.n ? h('p', { class: 'wa-line', 'data-test': 'walk-range-parts' }, h('b', {}, `Waiting ${rangeWords(tot.wait)}`), ` · hands-on ${rangeWords(tot.work)}`) : null,
        rg.totals.notSeen.n ? h('p', { class: 'wa-line', 'data-test': 'walk-not-seen' }, `Not seen (walk paused) on ${rg.totals.notSeen.n} ${rg.totals.notSeen.n === 1 ? 'walk' : 'walks'}: ${rangeWords(spanOf(rg.walks.filter((w) => w.complete && w.notSeenSec).map((w) => [w.notSeenSec, false])))}.`) : null,
        // Each walk's day and hour is on its bar below; a walk that is left out is also said here.
        rg.walks.some((w) => !w.complete) ? h('ul', { class: 'wa-walks', 'data-test': 'walk-list' }, rg.walks.filter((w) => !w.complete).map((w) => h('li', {}, walkWord(w)))) : null);
      // The extra line is shown only while the whole answer still ends on the first screen, above
      // the dock and the walk ribbon; otherwise the table says it (review fix 1).
      const sameEl = rangeAnswer.querySelector('[data-test="walk-before-same"]');
      if (sameEl && typeof ResizeObserver === 'function') {
        let tall = 0;
        const fit = () => {
          if (!rangeAnswer.isConnected) { window.removeEventListener('resize', fit); return; }
          const cs = getComputedStyle(document.documentElement);
          const free = window.innerHeight - (parseFloat(cs.getPropertyValue('--dock')) || 0) - (parseFloat(cs.getPropertyValue('--ribbon')) || 0);
          if (!sameEl.hidden) { const next = sameEl.nextElementSibling; const r = sameEl.getBoundingClientRect(); tall = (next ? next.getBoundingClientRect().top : r.bottom) - r.top; }
          const bottom = rangeAnswer.getBoundingClientRect().bottom + window.scrollY + (sameEl.hidden ? tall : 0);
          const hide = bottom > free;
          if (sameEl.hidden !== hide) sameEl.hidden = hide;
        };
        new ResizeObserver(fit).observe(rangeAnswer);
        window.addEventListener('resize', fit);
      }
      readBox = readThis([
          h('li', { 'data-test': 'walk-count' }, rg.count < rg.aim
            // #327: the advice on the next walk is for the screen; on paper the page stays one A4 sheet (as the walk-again box).
            ? [`${rg.count} of ${rg.aim} to ${rg.aimUpTo} walks: shortest to longest. These are examples, not an average. `,
              h('span', { class: 'walk-plan-words' }, `Walk the ${rg.count === 2 ? 'third' : 'next'} on another day or at another hour. ${timesWords(rg.times)}`)]
            : `Shortest to longest from ${rg.count} walks. These are examples, not an average or a fixed number. Ask why the time changes from walk to walk.`),
          h('li', { 'data-test': 'walk-waste' }, NOT_ALWAYS_WASTE),
          walkNote(true),
          // The one waiting total's definition (#430) follows the rounding rule, in the same line, so the change print stays one A4 page.
          h('li', { 'data-test': 'read-waiting' }, `Times are from the taps on this phone. ${ROUNDING_WORDS} ${SAME_RULE} ${WAITING_DEF}`),
          `The longest wait is each walk's own longest wait. ${WALK_BASIS.longestWait}`,
          partly || rg.totals.notSeen.n ? '“Not seen”: the walk was paused (the person walking stepped out). That time is inside start to finish, and in neither waiting nor hands-on. “At least” is said only of a walk that was paused during that time; “partly not seen” means another walk was paused during it, so its time may have been longer.' : null,
          tableWords,
          ...night6Notes(),
          limits,
          // Said once (#198 point 1): the table's line above says the time a step stood still is not in its wait.
          `${rangeBasisWords(RANGE_BASIS.range, rg)} ${RANGE_BASIS.compare.replace(/; time the step stood still after an interruption is not in it\./, '.')}`,
          stepFacts(m.today.steps),
        ]);
    }
    // One walk: the longest wait by the wait before the step (#180 point 2); the time a step stood still is on its row.
    const topBefore = walked && !moved ? oneWalkTop(steps) : [];
    // The walk's one waiting total (#430, result-data.js walkWaiting) and the step that stood still
    // longest: when that is at least as long as the longest wait, the headline names it as the longest hold-up.
    const rec1 = walked && !multi && records?.length === 1 ? records[0] : null;
    const wt1 = rec1 ? walkWaiting(m.today.steps, rec1) : null;
    const st1 = rec1 && !moved ? stoodTop(visitItems(m.today.steps, rec1)) : { sec: 0, top: [] };
    const waitSec1 = topBefore.length ? topBefore[0].wait || 0 : 0;
    const stood1 = st1.top.length && st1.sec >= waitSec1 ? st1.top : [];
    const listAt = (id) => m.today.steps.findIndex((x) => x.id === id);
    const lwWait1 = measuredView && !rangeView && !moved ? longestOneWalk(topBefore) : null;
    const lw1 = measuredView && !rangeView && !moved ? withHoldUp(lwWait1, { waitSec: waitSec1, waitParts: oneWalkParts(topBefore, (x) => listAt(x.id)), stood: stood1.map((x) => ({ ...x, at: x.stepId ? listAt(x.stepId) : x.p })) }) : null;
    const paceNote = !!lwWait1 && waitBeyondPace(m.today.steps);
    const sec1 = stood1.length && st1.sec > waitSec1 ? st1.sec : topBefore[0]?.wait;
    const reason1 = lw1 && topBefore.length === 1 && !(stood1.length && st1.sec === waitSec1) && records?.length === 1 && rg?.walks ? walksLongest(m.today.steps, records, rg).reason : null;
    // The answer's totals (#218): seconds under a minute, as the walk screen says them; the waiting is the walk's one total (#430).
    const tot = oneWalkTotals({ wait: wt1 ? wt1.sec : a.wait, work: a.work, elapsed: a.elapsed, notSeen: extra.notSeen, planned: extra.planned, waitNotSeen: wt1 ? wt1.notSeenSec : 0 });
    // A clinic visit walked from Arrived to Left names the two visit times on figures (Critic review of #271, problem 2).
    const vt = measuredView && !rangeView && !moved && records?.length === 1 ? visitTimes(walkItems(m.today.steps, records[0])) : null;
    const answer = rangeView ? rangeAnswer : measuredView ? h('section', { class: `card walk-answer${moved ? ' is-warn' : ''}`, 'data-test': 'walk-answer', 'aria-label': 'What this walk showed' },
      moved ? h('p', { class: 'walk-clock', role: 'alert', 'data-test': 'walk-clock' }, h('b', {}, 'The phone\'s clock changed during this walk.'), ` The times on this map may be wrong. Walk the next ${nextWord(m.walk?.department)} to get times you can use.`) : null,
      moved ? null : headline(lw1, rec1 ? longestLine(visitItems(m.today.steps, rec1), [], { total: wt1 }) : NO_LONG_WAIT(false, wt1, { planned: steps.some((x) => x.plannedWait && (x.wait || 0) >= 30) }), sec1, reason1),
      // #102: a wait far beyond the walk's own pace may be a clock set forward. A note; the time is kept.
      paceNote ? h('p', { class: 'wa-line', 'data-test': 'walk-clock-check' }, PACE_CHECK_WORDS) : null,
      h('p', { class: 'wa-big', 'data-sec': String(a.elapsed + extra.notSeen) }, h('b', {}, tot.startToFinish), moved ? ' (may be wrong) start to finish on this walk' : ' start to finish on this walk'),
      vt ? h('p', { class: 'wa-line', 'data-test': 'walk-visit-times' }, h('b', {}, `${WAIT_TO_BE_SEEN} ${stepTime(vt.waitToBeSeenSec)}`), ` · ${DOOR_TO_DOOR} ${stepTime(vt.doorToDoorSec)}`) : null,
      h('p', { class: 'wa-line', 'data-test': 'walk-totals', 'data-share': tot.share == null ? '' : String(tot.share) }, h('b', {}, tot.waiting), tot.shareText, tot.handsOn),
      // A call, message or form inside the longest wait is also in hands-on, as timed (#247 point 1).
      lw1 && infoHandsOnLine(topBefore) ? h('p', { class: 'wa-line wa-small', 'data-test': 'walk-info-hands-on' }, infoHandsOnLine(topBefore)) : null,
      tot.plannedLine ? h('p', { class: 'wa-line', 'data-test': 'walk-planned' }, tot.plannedLine) : null,
      tot.notSeenLine ? h('p', { class: 'wa-line', 'data-test': 'walk-not-seen' }, tot.notSeenLine) : null,
      moved ? null : againEl(),
      h('p', { class: 'wa-line', 'data-test': 'walk-handoffs' }, `${a.handoffs} ${a.handoffs === 1 ? 'time' : 'times'} it passed to another role`)) : null;
    if (measuredView && !rangeView) {
      readBox = readThis([
        h('li', { class: 'wa-note' }, `One walk, one observation. Ask what the wait was for, and walk the next ${nextWord(m.walk?.department)} before changing anything.`),
        h('li', { 'data-test': 'walk-waste' }, NOT_ALWAYS_WASTE),
        walkNote(true),
        h('li', { 'data-test': 'read-waiting' }, `Times are from the taps on this phone. ${ROUNDING_WORDS} Waiting is the time between one step ending and the next starting; hands-on is the time a step was under way. ${WAITING_DEF}`),
        `Waiting share: waiting divided by ${extra.notSeen ? 'the time seen (start to finish less the time not seen)' : 'start to finish'}, as a whole percent. Local definition.`,
        WALK_BASIS.longestWait,
        paceNote ? WALK_BASIS.pace : null,
        extra.planned ? `${WALK_BASIS.planned}` : null,
        extra.notSeen ? `${WALK_BASIS.notSeen} “At least” is said only of a wait the walk was paused during.` : null,
        `A handover is a step done by a different role from the step before. Local definition.`,
        // #334: said only when this walk has one, so a plain walk's list is no longer.
        m.today.steps.some((x) => x.interrupted || x.interruptions) ? h('li', { 'data-test': 'read-interruption' }, INTERRUPTION_DEF) : null,
        tableWords,
        ...night6Notes(),
        limits,
        stepFacts(m.today.steps),
      ]);
    }
    const stats = measuredView ? h('div', { class: 'pm-stats is-answer', 'data-test': 'pm-stats' }, answer) : h('div', { class: 'pm-stats', 'data-test': 'pm-stats' },
      stat(T(a.elapsed), measuredView ? 'start to finish on this walk' : 'start to finish', T(t.elapsed), a.elapsed < t.elapsed),
      stat(T(a.work), 'hands-on work', T(t.work), false),
      walked ? stat(waitShare(a) == null ? '–' : `${waitShare(a)}%`, measuredView ? 'of this walk is waiting' : 'of the time is waiting', waitShare(t) == null ? null : `${waitShare(t)}%`, waitShare(a) < waitShare(t))
        : stat(a.workShare == null ? '–' : `${a.workShare}%`, 'of the time is work', t.workShare == null ? null : `${t.workShare}%`, a.elapsed < t.elapsed),
      stat(String(a.handoffs), 'times it passed to another role', String(t.handoffs), a.handoffs < t.handoffs));

    // Time bars: one for Today; once Proposed differs, both stacked, on the same scale.
    // Waiting is never shown by colour alone (issue #124): it is hatched, and the legend names each
    // part with its time. A planned or required wait and time not seen each have their own pattern.
    const bar = (label, s, scale, testId, x = { planned: 0, notSeen: 0 }) => {
      // True width on the shared scale (#241), 3 px at least so a very short bar still shows.
      const total = s.work + s.wait + x.notSeen || 1; const width = (100 * total) / scale;
      const b = h('div', { class: 'flowbar', role: 'img', style: `width:${width}%;min-width:3px`, 'data-test': testId,
        'aria-label': `${label}: of ${T(s.work + s.wait)} of step time, ${T(s.wait)} is waiting${x.planned ? ` (${T(x.planned)} of it planned or required)` : ''} and ${T(s.work)} is hands-on work.${x.notSeen ? ` ${T(x.notSeen)} more was not seen.` : ''}` });
      if (s.wait - x.planned > 0) b.append(h('i', { class: 'w', style: `width:${(100 * (s.wait - x.planned)) / total}%` }));
      if (x.planned) b.append(h('i', { class: 'p', style: `width:${(100 * x.planned) / total}%` }));
      if (s.work) b.append(h('i', { class: 'k', style: `width:${(100 * s.work) / total}%` }));
      if (x.notSeen) b.append(h('i', { class: 'n', style: `width:${(100 * x.notSeen) / total}%` }));
      const diff = label === 'What if' ? statsOf(m.today).elapsed - s.elapsed : 0;
      return h('div', { class: 'bar-row' }, h('span', { class: 'bar-label' }, `${label} ${T(s.elapsed + x.notSeen)}${diff > 0 ? ` · ${T(diff)} shorter` : diff < 0 ? ` · ${T(-diff)} longer` : ''}`), b);
    };
    const xToday = walked ? extrasOf(inView(m.today.steps)) : undefined; const xProp = walked ? extrasOf(inView(m.proposed.steps)) : undefined;
    const scale = Math.max(statsOf(m.today).work + statsOf(m.today).wait + (xToday?.notSeen || 0), statsOf(m.proposed).work + statsOf(m.proposed).wait + (xProp?.notSeen || 0)) || 1;
    const key = (cls, text) => h('span', { class: 'key' }, h('span', { class: `sw ${cls}` }), text);
    // One bar per walk, on one scale: the walks are seen side by side, never averaged.
    const walkBar = (w, max) => {
      const total = w.elapsedSec || 1; const other = w.waitSec - w.plannedWaitSec;
      const b = h('div', { class: 'flowbar', role: 'img', style: `width:${(100 * total) / max}%;min-width:3px`, 'data-test': 'bar-walk',
        'aria-label': `Walk ${w.n}: ${walkWaitSec(w.waitSec, w.waitNotSeenSec)} waiting${w.plannedWaitSec ? ` (${T(w.plannedWaitSec)} of it planned or required)` : ''} and ${T(w.workSec)} hands-on.${w.notSeenSec ? ` ${T(w.notSeenSec)} more was not seen.` : ''}` });
      if (other > 0) b.append(h('i', { class: 'w', style: `width:${(100 * other) / total}%` }));
      if (w.plannedWaitSec) b.append(h('i', { class: 'p', style: `width:${(100 * w.plannedWaitSec) / total}%` }));
      if (w.workSec) b.append(h('i', { class: 'k', style: `width:${(100 * w.workSec) / total}%` }));
      if (w.notSeenSec) b.append(h('i', { class: 'n', style: `width:${(100 * w.notSeenSec) / total}%` }));
      return h('div', { class: 'bar-row' }, h('span', { class: 'bar-label' }, `Walk ${w.n} · ${whenOf(w.startedAt) ? `${whenOf(w.startedAt)} · ` : ''}${T(w.elapsedSec)}${w.clockMoved ? ' (may be wrong)' : w.stoppedEarly ? ' (stopped early)' : ''}`), b);
    };
    const walkBars = rangeView ? h('section', { class: 'card bars', 'aria-labelledby': 'bars-h', 'data-test': 'walk-bars' },
      h('h3', { id: 'bars-h' }, 'Where the time went'),
      rg.walks.map((w) => walkBar(w, Math.max(...rg.walks.map((y) => y.elapsedSec)) || 1)),
      h('p', { class: 'legend meta', 'data-test': 'bar-legend' },
        key('w', 'Waiting'), rg.walks.some((w) => w.plannedWaitSec) ? key('p', 'Planned or required wait') : null, key('k', 'Hands-on work'), rg.walks.some((w) => w.notSeenSec) ? key('n', 'Not seen') : null),
      null) : null;
    const bars = walkBars || h('section', { class: 'card bars', 'aria-labelledby': 'bars-h' },
      h('h3', { id: 'bars-h' }, walked ? 'Where the time went' : 'Where the time goes'),
      bar(multi ? 'Walk 1' : NOW, statsOf(m.today), scale, 'bar-today', xToday),
      m.changed ? bar('What if', statsOf(m.proposed), scale, 'bar-proposed', xProp) : null,
      h('p', { class: 'legend meta', 'data-test': 'bar-legend' },
        // On the walk's own version the waiting is the walk's one total (#430), as the Result says it.
        key('w', `${extra.planned ? 'Other waiting' : 'Waiting'} ${wt1 && measuredView && !extra.planned ? wt1.words : walked ? walkWaitSec(a.wait - extra.planned, measuredView && wt1 ? wt1.notSeenSec : 0) : T(a.wait - extra.planned)}`),
        extra.planned ? key('p', `Planned or required wait ${T(extra.planned)}`) : null,
        key('k', `Hands-on work ${T(a.work)}`),
        extra.notSeen ? key('n', `Not seen ${T(extra.notSeen)}`) : null),
      walked && !measuredView ? walkNote(false) : null,
      m.changed ? h('p', { class: 'meta', 'data-test': 'whatif-note' }, 'A what-if from your map, not a prediction. Test it and measure.',
        ' ', h('button', { type: 'button', class: 'linkish', 'data-cmd': 'ospeli_maps_reset_proposed', onclick: async () => { if (await run('ospeli_maps_reset_proposed', { mapId: m.id })) { ctx.toast(`What if is a copy of ${NOW} again.`); drawMap(); } } }, 'Reset What if')) : null);

    // The guide.
    const guide = h('section', { class: 'card guide', 'aria-labelledby': 'guide-h', 'data-test': 'guide' },
      h('h3', { id: 'guide-h' }, 'Guide'),
      !sugg.guideOn ? h('p', { class: 'meta' }, 'The guide is off. The map, times and editing all work without it.')
        : [
          h('p', { class: 'meta' }, `${rangeView ? `The guide uses simple rules you can check, on this device. It reads the range across the walks${split ? ' after the change' : ''}, asks questions and offers no change to try.` : walked ? 'The guide uses simple rules you can check, on this device. It asks questions and offers no change to try.' : 'The guide uses simple rules you can check, on this device. Suggestions only change the What if version.'}${walked ? ' What one walk can show, and every definition, is under “How to read this” on the Result tab.' : ''}${sugg.hidden ? ` ${sugg.hidden} hidden.` : ''}`),
          suggList(sugg.suggestions.map((sg) => (split && sg.id === 'walks-longest' ? { ...sg, ...guideAfterChange(split) } : sg)).map((sg) => h('li', { class: `sg ${sg.kind}`, 'data-suggestion': sg.id },
            h('b', {}, walked && !sg.said ? guideTitle(sg, steps, rangeView ? rg : null, records) : sg.title), h('p', {}, sg.text), h('p', { class: 'why' }, `Why: ${sg.why}`), sg.basis ? h('p', { class: 'why basis', 'data-test': 'sg-basis' }, rangeView ? rangeBasisWords(sg.basis, rg) : sg.basis) : null,
            h('div', { class: 'sg-actions' },
              sg.tryable ? h('button', { type: 'button', class: 'btn btn-small', 'data-cmd': 'ospeli_maps_try_suggestion', disabled: sg.tried && isP ? true : null,
                onclick: async () => {
                  const out = await run('ospeli_maps_try_suggestion', { mapId: m.id, suggestionId: sg.id, expectedRevision: m.revision });
                  if (out) { ui.version = 'proposed'; ctx.toast(`Tried in What if. ${NOW} has not changed.`); drawMap(); }
                } }, sg.tried && isP ? 'Tried in What if' : sg.tryLabel) : null,
              h('button', { type: 'button', class: 'btn btn-ghost btn-small', 'data-cmd': 'ospeli_maps_hide_suggestion',
                onclick: async () => { if (await run('ospeli_maps_hide_suggestion', { mapId: m.id, suggestionId: sg.id })) { ctx.toast('Hidden for this map.'); drawMap(); } } }, 'Hide'))))),
        ]);

    // Steps: swimlane map or list.
    function suggList(items) {
      // Phones: the answer first. The top suggestion shows; the rest fold under one row.
      if (!phone() || items.length <= 1) return h('ol', { class: 'sugg' }, items);
      return [h('ol', { class: 'sugg' }, items[0]),
        h('details', { class: 'more-sugg', 'data-test': 'more-sugg' }, h('summary', {}, `${items.length - 1} more ${walkedNow ? 'note' : 'suggestion'}${items.length > 2 ? 's' : ''}`),
          h('ol', { class: 'sugg', start: '2' }, items.slice(1)))];
    }

    // The form works in minutes, on the stored steps. Changing a step in the list opens it at that step.
    const editor = tab === 'result' ? null : stepEditor(m, v.steps);
    editorNow = editor && ui.view !== 'map' && ui.editing && steps.some((x) => x.id === ui.editing) ? editor : null;
    const stepsBox = h('section', { class: 'section steps-box', 'aria-labelledby': 'steps-h' },
      h('div', { class: 'steps-head' },
        h('h3', { id: 'steps-h' }, `Steps (${steps.length})`),
        h('div', { class: 'chips', role: 'group', 'aria-label': 'View' },
          seg('view-list', 'List', ui.view === 'list', () => { ui.view = 'list'; drawMap(); }),
          seg('view-map', 'By role', ui.view === 'map', () => { ui.view = 'map'; drawMap(); }))),
      split ? h('p', { class: 'meta', 'data-test': 'steps-after-change' }, `Each range here is from the walks after the change (after walk ${mark}). The Result tab has both sides.`) : null,
      !steps.length ? h('p', { class: 'card empty', 'data-test': 'steps-empty' }, 'Add the first step: what happens, and who does it. Rough times are fine; the guide points out missing ones.')
        : ui.view === 'map' ? lanes(steps, a, colour, m) : stepList(steps, a, colour, m));

    if (tab === 'result') {
      // The Result tab: the header and the answer, the bars, then the actions, the table, the extra
      // and redone steps, and "How to read this". Nothing on it changes the map.
      const model = resultModel({ m, rg, records: records || [], list: m.today.steps, oneWalkTop: multi ? null : moved ? [] : topBefore.map((x) => x.id), day, clock });
      const panel = h('div', { class: 'result', id: 'tab-result-panel', role: 'tabpanel', 'aria-labelledby': 'tab-result', 'data-test': 'result-panel' });
      const read = readBox ? h('div', { class: 'result-read' }, readBox) : null;
      const textOf = (sel) => (panel.querySelector(sel)?.innerText || panel.querySelector(sel)?.textContent || '').replace(/\s+/g, ' ').trim();
      const summary = () => summaryOf({ model,
        headLines: [m.title, `${multi ? `${rg.count} walks` : 'Measured on one walk'}${dept ? ` · ${dept}` : ''}${dates ? ` · ${dates}` : ''}`],
        headline: textOf('[data-test="walk-longest"]') || textOf('[data-test="walk-clock"]'),
        totals: [...panel.querySelectorAll('.walk-answer .wa-big, .walk-answer .wa-line')].map((p) => p.textContent.replace(/\s+/g, ' ').trim()),
        read: `Times are from the taps on one phone. ${ROUNDING_WORDS} Waiting is the time between one step ending and the next starting; hands-on is the time a step was under way. Waiting is not always waste. ${WAITING_DEF} No average is given.${momentWords ? ` ${momentWords}` : ''}` });
      const synthetic = (await core.getMeta('synthetic', null)) === true;
      // After one walk the next thing to do is walk the next patient, so on a phone's first screen the
      // button comes before the bar (#179 item 4). With two or more walks the bars come first.
      // Before and after a change (#189 item 6): a person marks after which walk the way this works
      // changed (ospeli_maps_change_set, people only). With walks on both sides the table compares them.
      const setChange = async (n, picks = {}) => {
        if (await run('ospeli_maps_change_set', { mapId: m.id, afterWalk: n, ...(n ? picks : {}), expectedRevision: m.revision })) {
          ctx.toast(n ? `Change marked after walk ${n}.` : 'Mark removed. The table is walk by walk again.'); await drawMap();
        }
      };
      const change = records && model.walks.length ? changeBox({ count: model.walks.length, afterWalk: model.afterWalk, movedOn: model.movedOn, record: model.record, steps: m.today.steps.map((st) => ({ id: st.id, name: st.name })), set: setChange, dates: model.walks.map((w) => (model.walks.filter((x) => x.date === w.date).length > 1 ? w.when : w.date)) }) : null;
      // "Mark a change" is a plain button at the foot of the bars it splits (#189 night 5 item 3).
      // Finding → action → re-walk (#326): the longest wait as an action, and actions from these walks with before and after.
      const bars = barsCard(model, change, read);
      const actionCard = await resultActionCard({ ctx, m, model, records, bars, redraw: drawMap });
      // Our way now (#389): once the dated chart reads a signal (#446: the end count, 5 or more walks a side), a person may make Proposed the
      // agreed way (one tap, with the owner role they pick). The agreed way shows here either way.
      // What was changed, said under the headline and not only in the actions below (reviews of 26 Dec).
      if (rangeAnswer && model.compare?.both && actionCard?.changed) rangeAnswer.querySelector('.wa-head')?.after(h('p', { class: 'wa-line', 'data-test': 'walk-changed' }, h('b', {}, 'What was changed: '), actionCard.changed));
      const pts = records ? chartPoints(model) : [];
      const real = pts.length >= CHART_FROM && runChart(pts, markAt(model)).verdict === 'signal';
      const wayCard = await ourWayCard({ ctx, m, version: 'proposed', button: 'Make What if our agreed way', label: wayLabel, offer: real, testId: 'our-way-offer', redraw: drawMap });
      // Demand beside the map (#330): arrivals an hour from Clinics and the steps slower than that pace.
      const pace = records ? paceCard({ ctx, core, m, records, list: m.today.steps }) : null;
      const table = !records ? null : model.compare?.both ? compareCard(model, extrasCard(model)) : tableCard(model, extrasCard(model));
      // With the before and after picture (result-view.js pairPicture) the page is the answer, the picture, the dated
      // chart and the actions; the table, the agreed way and the demand are each one tap away, open on paper as before.
      const brief = !!bars.querySelector('[data-test="pair"]');
      const folded = (name, test, ...kids) => { const k = kids.filter(Boolean); return k.length ? h('details', { class: 'result-extras card-fold', 'data-test': test }, h('summary', {}, h('b', {}, name)), k) : null; };
      panel.append(...[stats, multi ? null : againBtn, bars, brief ? folded('Every step, before and after', 'fold-table', table) : null, actionCard,
        // On a team's own map the offer to agree the new way (#389) stays in view; only the made-up example folds it.
        brief && records[0]?.example ? folded('Agree this as our way', 'fold-way', wayCard) : wayCard, brief ? folded('Demand beside the map', 'fold-pace', pace) : pace,
        actionsRow({ ctx, model, list: m.today.steps, records: records || [], department: dept, again: multi ? againBtn : null, text: summary }),
        !records ? h('p', { class: 'card meta', 'data-test': 'result-table' }, 'The walks\' step times could not be read on this device.')
          : brief ? null : table,
        // The made-up example says where to go next (reviews of 26 Dec); not on a site's own server, where there is no public site beside it.
        records?.[0]?.example && synthetic && !ctx.site ? h('p', { class: 'result-next no-print', 'data-test': 'example-next' }, 'This is a made-up example. ', h('a', { href: '#/process/walk' }, 'Time a visit yourself'), h('a', { href: '../#pilot' }, 'Ask about a pilot')) : null,
        h('p', { class: 'print-only print-foot', 'data-test': 'print-foot' }, `${synthetic ? 'Made-up data · no real patients or sites · ' : ''}Printed `, h('span', { class: 'print-date' }, new Date().toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' })))].filter(Boolean));
      body.replaceChildren(head, panel);
      // The bars' step numbers are placed now, on the finished layout, before any frame (#354).
      placeBars(panel);
      return;
    }
    // Our way now (#389): agree the version in view as the way the team works now.
    const wayEdit = await ourWayCard({ ctx, m, version: ui.version, button: 'Agree this as our way', label: wayLabel, redraw: drawMap });
    // Edit map tab: the stats are the answer's, so on the walks' own version they live on Result.
    const editNote = walked && measuredView ? h('p', { class: 'meta', 'data-test': 'edit-note' }, 'The answer, Print and the table are on the Result tab. Changes here change the map for every walk.') : null;
    // A walked map's Edit map opens on the step list (#182 item 23); a map typed by hand keeps its order.
    const layout = h('div', { class: `pm-layout${walked ? ' steps-first' : ''}`, ...(walked ? { id: 'tab-edit-panel', role: 'tabpanel', 'aria-labelledby': 'tab-edit' } : {}) },
      ...(walked ? [h('div', { class: 'pm-steps' }, stepsBox, editorNow ? null : editor), h('div', { class: 'pm-main' }, measuredView ? editNote : stats, bars, wayEdit), h('div', { class: 'pm-guide' }, guide)]
        : [h('div', { class: 'pm-main' }, stats, bars, wayEdit), h('div', { class: 'pm-guide' }, guide), h('div', { class: 'pm-steps' }, stepsBox, editorNow ? null : editor)]));
    // On a phone the guide switch sits in the Guide card of an open map, so the map starts at its
    // title and the answer is on the first screen (at the card's foot, clear of the short messages). It is the same button either way.
    if (phone()) guide.append(h('div', { class: 'guide-head in-card' }, guideBtn, h('span', { class: 'meta' }, 'People decide; Ospeli suggests.')));
    else if (guideBtn.parentNode !== guideHome) guideHome.prepend(guideBtn);
    body.replaceChildren(head, layout);
  }

  // The two tabs of a walked map: Result and Edit map. Real tabs: arrow keys, Home and End move
  // between them; the choice is kept in the address so a reload and Back keep it.
  function tabList(mapId) {
    const tabs = [['result', 'Result', `#/process/${mapId}`], ['edit', 'Edit map', `#/process/${mapId}/edit`]];
    const go = (id, focus) => {
      if (id !== ui.tab) {
        ui.tab = id; ui.waitOpen = null;
        history.pushState(null, '', tabs.find((t) => t[0] === id)[2]);
        document.documentElement.dataset.route = tabs.find((t) => t[0] === id)[2];
      }
      drawMap().then(() => { if (focus) document.getElementById(`tab-${id}`)?.focus(); });
    };
    return h('div', { class: 'map-tabs', role: 'tablist', 'aria-label': 'This map', 'data-test': 'map-tabs' },
      tabs.map(([id, label]) => h('button', { type: 'button', role: 'tab', id: `tab-${id}`, class: 'map-tab', 'data-test': `tab-${id}`, 'aria-selected': String(ui.tab === id),
        ...(ui.tab === id ? { 'aria-controls': `tab-${id}-panel` } : {}), tabindex: ui.tab === id ? '0' : '-1',
        onclick: () => go(id, true),
        onkeydown: (e) => {
          const i = tabs.findIndex((t) => t[0] === id);
          const to = { ArrowRight: (i + 1) % tabs.length, ArrowLeft: (i + tabs.length - 1) % tabs.length, Home: 0, End: tabs.length - 1 }[e.key];
          if (to == null) return;
          e.preventDefault(); go(tabs[to][0], true);
        } }, label)));
  }

  function lanes(steps, a, colour, m) {
    // Steps with no role yet keep their place in the visit and sit in one last lane that says so:
    // never a lane that reads as one more role (#429).
    const said = [...new Set(steps.map((s) => s.role))];
    const roles = [...said.filter(roleGiven), ...said.filter((r) => !roleGiven(r))];
    const grid = h('div', { class: 'lanegrid', style: `grid-template-columns: 120px repeat(${steps.length}, 172px)` });
    roles.forEach((r, ri) => {
      grid.append(h('div', { class: 'lanename', style: `grid-row:${ri + 1};grid-column:1` }, h('span', { class: 'role-dot', style: `background:${colour(r)}` }), roleWords(r)));
      steps.forEach((s, i) => {
        const cell = h('div', { class: 'cell', style: `grid-row:${ri + 1};grid-column:${i + 2}` });
        if (s.role === r) cell.append(stepCard(s, i, a, colour, m));
        grid.append(cell);
      });
    });
    return h('div', {},
      h('p', { class: 'meta scroll-hint' }, 'Scroll sideways for later steps. Tap a step to change it.'),
      h('div', { class: 'lanes', tabindex: '0', role: 'region', 'aria-label': 'Swimlane map, scroll sideways for later steps' }, grid));
  }
  function stepCard(s, i, a, colour, m) {
    const hot = isHot(a, s); const note = changedNote(s, m);
    const waitShown = s.wait || rangeOf ? `waits ${waitOf(s)}${s.plannedWait ? ' (planned)' : ''}` : null;
    const workShown = notWalked1(s) && !stepRange(s) ? NOT_TIMED_1 : `work ${workOf(s)}`;
    // #143 (label in name, WCAG 2.5.3): the spoken name starts with the words the step shows, in their
    // order, and the role comes after them, so a person who says what they see can tap it by voice.
    const said = [`Step ${i + 1}`, s.name, note?.textContent || null, waitShown, workShown].filter(Boolean).join(', ');
    return h('button', { type: 'button', class: `pm-step${hot ? ' hot' : ''}${s.par ? ' par' : ''}${note ? ' changed' : ''}`, style: `border-left-color:${colour(s.role)}`, 'data-step': s.id,
      'aria-label': `${said}, ${roleGiven(s.role) ? s.role : NO_ROLE_YET.toLowerCase()}. Change it.`, onclick: () => edit(s.id) },
      h('span', { class: 'n' }, `Step ${i + 1}`), ' ', s.name, ' ', note, note ? ' ' : null,
      h('span', { class: 't' }, waitShown ? h('span', { class: `wt${s.plannedWait ? ' planned' : ''}` }, waitShown) : null, waitShown ? ' ' : null, h('span', {}, workShown)));
  }
  // How a step's wait and hands-on time read: one time, or the range across the walks with the
  // number of walks it rests on when that is not all of them.
  const stepRange = (s) => (rangeOf ? rangeOf.get(s.id) || null : null);
  // A first walk's list step it did not tap, still with no time on the map (#467 item 6): never "0 s".
  const notWalked1 = (s) => walkedNow && notTimedNow.has(s.id) && s.waitSec == null && s.workSec == null && !s.edited;
  // The wait and hands-on are read from the walks where the step happened, whatever came before it,
  // as the Result tab reads them (#182 item 22); "on 1 of 2 walks" is said once, after the hands-on.
  const spanAt = (s) => (spansOf ? spansOf.get(s.id) || null : null);
  // A wait by the one rule for a wait (#228): seconds under 10 minutes, as the Result's headline says it.
  // On a walk the wait is the wait before the step; the time it stood still is said apart (#430, as the Result's table).
  const before = (s) => ({ ...s, wait: Math.max(0, (s.wait || 0) - (s.interruptedWaitSec || 0)) });
  const waitOf = (s) => { const sp = spanAt(s); if (sp) return rangeWords(sp.wait, { fine: true }); const r = stepRange(s); return r ? rangeWords(fromCoreSpan(r.wait), { of: r.happened, fine: true }) : walkedNow ? waitAmount(before(s)) : T(s.wait); };
  // A step's hands-on across walks keeps its seconds under 10 minutes, as each walk's own cell (P6; #430 point 4).
  const workOf = (s) => { const sp = spanAt(s); if (sp) return rangeWords(sp.work, { fine: true }); const r = stepRange(s); return r ? rangeWords(fromCoreSpan(r.work), { fine: true }) : walkedNow ? stepTime(s.work) : T(s.work); };
  const stoodOf = (s) => (walkedNow && !stepRange(s) && s.interruptedWaitSec > 0 ? ` · stood still ${stepTime(s.interruptedWaitSec)} after it started` : '');
  const walksNote = (s) => { const r = stepRange(s); if (!r) return ''; const sp = spanAt(s); const n = sp ? sp.happened : r.happened; const of = sp ? sp.of : r.of; const again = sp ? sp.again || 0 : r.again;
    // A time the person walking marked unsure is in the range as tapped (#124 item 4): on how many walks, said once.
    const unsure = r.unsureOn || 0;
    return `${n < of ? ` · on ${n} of ${of} walks` : ''}${again ? ` · done again on ${again} ${again === 1 ? 'walk' : 'walks'}` : ''}${unsure ? ` · time unsure on ${unsure} ${unsure === 1 ? 'walk' : 'walks'}` : ''}`; };
  // The wait before a step. On a walked map it opens one choice: mark the wait as planned or
  // required (ospeli_maps_step_update with plannedWait). Two taps; the rule is shown with the choice.
  function waitLine(s, hot, m) {
    const seen = s.waitNotSeenSec ? ` · ${walkedNow ? stepTime(s.waitNotSeenSec) : T(s.waitNotSeenSec)} more not seen` : '';
    const r = stepRange(s);
    if (!r && !(s.wait || s.par || s.waitNotSeenSec || s.plannedWait)) return null;
    const text = r ? `Waits ${waitOf(s)}${s.plannedWait ? ' · planned or required' : ''}${hot ? ` · ${hotWords(rangeNow, s.id) || 'longest wait'}` : ''}` : s.par ? `Starts alongside the step before${s.wait ? `, after ${T(s.wait)}` : ''}`
      : `Waits ${walkedNow ? (hot ? longestAmount(before(s)) : waitAmount(before(s))) : T(s.wait)}${seen}${stoodOf(s)}${s.plannedWait ? ' · planned or required' : ''}${hot ? (walkedNow ? ' · the longest wait on this walk' : ' · the biggest wait') : ''}`;
    const cls = `wait${hot ? ' hot' : ''}${s.plannedWait ? ' planned' : ''}`;
    if (!walkedNow || s.par) return h('div', { class: cls }, text);
    const open = ui.waitOpen === s.id;
    const mark = async () => {
      if (await run('ospeli_maps_step_update', { mapId: m.id, version: ui.version, stepId: s.id, plannedWait: !s.plannedWait, expectedRevision: m.revision })) {
        ui.waitOpen = null; ctx.toast(s.plannedWait ? 'Mark removed.' : 'Marked as planned or required. It still counts as waiting.'); drawMap();
      }
    };
    return h('div', { class: `${cls} wait-pick` },
      h('button', { type: 'button', class: 'wait-btn', 'data-test': 'wait-btn', 'aria-expanded': String(open), onclick: () => { ui.waitOpen = open ? null : s.id; drawMap(); } }, text, h('span', { class: 'wait-more', 'aria-hidden': 'true' }, open ? ' ▴' : ' ▾')),
      open ? h('div', { class: 'wait-choice', 'data-test': 'wait-choice' },
        h('p', {}, s.plannedWait ? 'This wait is marked planned or required. It still counts as waiting and is left out of the longest wait.' : PLANNED_WAIT_RULE),
        h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'wait-planned', 'data-cmd': 'ospeli_maps_step_update', onclick: mark }, s.plannedWait ? 'Remove the mark' : 'Planned or required wait')) : null);
  }
  function stepList(steps, a, colour, m) {
    return h('ol', { class: 'pm-list', 'data-test': 'step-list' }, steps.map((s, i) => {
      const hot = isHot(a, s);
      const mv = (dir) => async () => { if (await run('ospeli_maps_step_move', { mapId: m.id, version: ui.version, stepId: s.id, direction: dir, expectedRevision: m.revision })) drawMap(); };
      return h('li', { 'data-step': s.id },
        waitLine(s, hot, m),
        changedNote(s, m),
        h('div', { class: `row${changedNote(s, m) ? ' changed' : ''}` },
          h('span', { class: 'num' }, String(i + 1)),
          h('div', { class: 'what' }, h('div', { class: 'name-line' }, h('b', {}, s.name),
            h('button', { type: 'button', class: 'step-change', 'data-test': 'step-change', 'aria-label': `Change step ${i + 1}`, 'aria-expanded': String(ui.editing === s.id), onclick: () => edit(s.id) }, '✎ Change')),
            h('span', {}, h('span', { class: 'role-dot', style: `background:${colour(s.role)}` }), notWalked1(s) && !stepRange(s) ? `${roleWords(s.role)} · ${NOT_TIMED_1}` : `${roleWords(s.role)} · ${walkedNow ? 'hands-on' : 'work'} ${workOf(s)}${walksNote(s)}${s.msg ? ' · passes on information' : ''}${rangeOf ? '' : s.interrupted ? ' · interrupted' : s.interruptions ? ` · interrupted ${s.interruptions === 1 ? 'once' : `${s.interruptions} times`}, then carried on` : ''}${s.workNotSeenSec ? ` · ${T(s.workNotSeenSec)} more not seen` : ''}${!rangeOf && walkedNow && s.unsure ? ' · time unsure' : ''}${s.edited ? ' · time changed by hand' : ''}${notWalked1(s) ? ` · ${NOT_TIMED_1}` : walkedNow && s.waitSec == null && s.workSec == null && !s.edited ? ' · added by hand' : ''}`)),
          h('div', { class: 'ctl' },
            h('button', { type: 'button', class: 'icon', 'data-cmd': 'ospeli_maps_step_move', 'aria-label': `Move step ${i + 1} up`, disabled: i === 0 ? true : null, onclick: mv('up') }, '↑'),
            h('button', { type: 'button', class: 'icon', 'data-cmd': 'ospeli_maps_step_move', 'aria-label': `Move step ${i + 1} down`, disabled: i === steps.length - 1 ? true : null, onclick: mv('down') }, '↓'),
            )),
        // The form opens at the step it changes (#182 item 23).
        ui.editing === s.id && editorNow ? editorNow : null);
    }));
  }
  // In Proposed, say what differs from Today for a step (same step id), in plain words.
  function changedNote(s, m) {
    if (ui.version !== 'proposed') return null;
    const was = todayView.find((x) => x.id === s.id);
    if (!was) return h('div', { class: 'changed-note' }, 'New in What if');
    const bits = [];
    if (was.wait !== s.wait) bits.push(`wait ${T(was.wait)} → ${T(s.wait)}`);
    if (was.work !== s.work) bits.push(`work ${T(was.work)} → ${T(s.work)}`);
    if (!was.par && s.par) bits.push('now starts alongside the step before');
    if (was.name !== s.name || was.role !== s.role) bits.push('wording or role changed');
    return bits.length ? h('div', { class: 'changed-note' }, `Changed in What if: ${bits.join(', ')}`) : null;
  }
  function edit(stepId) { ui.editing = stepId; drawMap().then(() => { const f = document.getElementById('st-name'); if (f) { f.focus(); f.scrollIntoView({ block: 'center' }); } }); }

  function stepEditor(m, steps) {
    const s = steps.find((x) => x.id === ui.editing) || null;
    // On a map with two or more walks the list is shared by every walk: a name or role can change, measured times cannot.
    const locked = !!rangeOf;
    const num = (id, label, val) => h('div', { class: 'field' }, h('label', { for: id }, label), h('input', { id, type: 'number', min: '0', max: '10080', step: '1', inputmode: 'numeric', placeholder: 'e.g. 15', value: val ? String(val) : null, disabled: locked && s ? true : null }));
    // The roles to choose from: the ones on this map, then the department's own words (so a lane is
    // not split by two spellings of one role). "No role" is never one of them (#429).
    const roles = [...new Set([...[...m.today.steps, ...m.proposed.steps].map((x) => x.role), ...(WALK_VOCAB[m.walk?.department]?.roles || [])])].filter(roleGiven);
    // A step saved on a walk with no role may stay so: the field is empty, never the stored word.
    const noRole = !!s && !roleGiven(s.role);
    const form = h('form', { class: 'card step-form', 'data-test': 'step-form', 'aria-labelledby': 'st-h' },
      h('h3', { id: 'st-h' }, s ? `Change step ${steps.indexOf(s) + 1}` : `Add a step to ${ui.version === 'proposed' ? 'What if' : NOW}`),
      h('div', { class: 'field' }, h('label', { for: 'st-name' }, 'What happens'), h('input', { id: 'st-name', maxlength: '140', required: true, value: s?.name || '', placeholder: 'e.g. Bed cleaned', 'aria-describedby': 'st-shared' }),
        h('p', { class: 'field-note', id: 'st-shared', 'data-test': 'shared-note' }, 'No names or numbers of patients or staff. A map is shared with everyone who uses this site\'s data.')),
      h('div', { class: 'field' }, h('label', { for: 'st-role' }, noRole ? 'Who does it (optional: a role, never a name)' : 'Who does it (a role, never a name)'), h('input', { id: 'st-role', maxlength: '140', ...(noRole ? {} : { required: true }), list: 'st-roles', value: noRole ? '' : s?.role || '', placeholder: 'e.g. Housekeeping' }),
        h('datalist', { id: 'st-roles' }, roles.map((r) => h('option', { value: r })))),
      locked ? h('p', { class: 'field-note', 'data-test': 'list-shared' }, s ? 'A name or role changes for every walk. Measured times cannot be changed here.' : 'A step added here was not timed on any walk. It is on the list for the next walk.') : null,
      locked && !s ? null : h('div', { class: 'two' }, num('st-wait', 'Waiting before (min)', s?.wait), num('st-work', 'Hands-on (min)', s?.work)),
      h('label', { class: 'check' }, h('input', { id: 'st-msg', type: 'checkbox', checked: s?.msg ? true : null }), 'Only passes on information (a call, message or form)'),
      h('label', { class: 'check' }, h('input', { id: 'st-par', type: 'checkbox', checked: s?.par ? true : null }), 'Starts alongside the step before'),
      h('div', { class: 'form-actions' },
        h('button', { type: 'submit', class: 'btn', 'data-cmd': s ? 'ospeli_maps_step_update' : 'ospeli_maps_step_add' }, s ? 'Save step' : 'Add step'),
        s ? h('button', { type: 'button', class: 'btn btn-ghost', onclick: () => { ui.editing = null; drawMap(); } }, 'Cancel') : null,
        s ? h('button', { type: 'button', class: 'btn btn-danger', 'data-cmd': 'ospeli_maps_step_remove',
          onclick: async () => { if (await run('ospeli_maps_step_remove', { mapId: m.id, version: ui.version, stepId: s.id, expectedRevision: m.revision })) { ui.editing = null; ctx.toast('Step removed.'); drawMap(); } } }, 'Remove') : null));
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const val = (id) => form.querySelector(`#${id}`);
      const input = { mapId: m.id, version: ui.version, name: val('st-name').value.trim(), role: val('st-role').value.trim(),
        wait: Math.max(0, Math.round(+(val('st-wait')?.value) || 0)), work: Math.max(0, Math.round(+(val('st-work')?.value) || 0)),
        msg: val('st-msg').checked, par: val('st-par').checked, expectedRevision: m.revision };
      // A change sends only the wording that changed, so a step already saved is not asked about again.
      // Left empty (or the words for "none" typed back) on a step with no role: the role is not sent, so it stays as it was.
      if (noRole && (!input.role || [ROLE_NOT_SET, NO_ROLE_YET].some((w) => w.toLowerCase() === input.role.toLowerCase()))) input.role = s.role;
      if (s) { if (input.name === s.name) delete input.name; if (input.role === s.role) delete input.role; }
      const send = async (extra = {}) => {
        if (ui.busy) return;
        ui.busy = true;
        let out = null;
        try {
          out = s ? await ctx.run('ospeli_maps_step_update', { ...input, ...extra, stepId: s.id }) : await ctx.run('ospeli_maps_step_add', { ...input, ...extra });
        } catch (err) {
          // The command asks once when the text may hold a name with no title (issue #38).
          const looks = err.detail?.confirm === 'notAName' ? err.detail.looksLike : (/"notAName": true/.test(err.message) ? (/\("([^"]+)"\)/.exec(err.message) || [])[1] : null);
          if (looks) askAboutName(looks, send); else ctx.toast(`Not saved. ${err.message}`);
          return;
        } finally { ui.busy = false; }
        if (out) { ctx.toast(s ? 'Step saved.' : 'Step added.'); ui.editing = null; await drawMap(); }
      };
      await send();
    });
    // The question sits in the form, above the buttons: nothing is saved until one is chosen.
    function askAboutName(looks, send) {
      form.querySelector('[data-test="name-question"]')?.remove();
      const close = () => box.remove();
      const box = h('div', { class: 'name-question', role: 'alert', 'data-test': 'name-question' },
        h('p', {}, h('b', {}, `Is \u201c${looks}\u201d a person's name?`)),
        h('p', {}, 'A map is shared, and Ospeli times steps, never people. Use a role instead, for example Doctor, Charge nurse or Pharmacy.'),
        h('div', { class: 'form-actions' },
          h('button', { type: 'button', class: 'btn', 'data-test': 'name-change', onclick: () => { close(); const f = form.querySelector('#st-name'); f.focus(); f.scrollIntoView({ block: 'center' }); } }, 'Change the wording'),
          h('button', { type: 'button', class: 'btn btn-ghost', 'data-test': 'name-keep', onclick: () => { close(); send({ notAName: true }); } }, 'Not a name. Save it')));
      form.insertBefore(box, form.querySelector('.form-actions'));
      box.scrollIntoView({ block: 'center' });
    }
    return form;
  }

  // A printed map keeps every caveat and definition: "How to read this" opens for the print, then closes again.
  let printOpened = [];
  const beforePrint = () => { printOpened = [...el.querySelectorAll('details.read-this:not([open])')]; printOpened.forEach((d) => { d.open = true; }); };
  const afterPrint = () => { printOpened.forEach((d) => { d.open = false; }); printOpened = []; };
  window.addEventListener('beforeprint', beforePrint); window.addEventListener('afterprint', afterPrint);

  await Promise.all([draw(), props.load()]);
  // Opened at a step: the form is at that step, its name field ready.
  // After the app has put the page on screen (it moves the focus to the page first).
  if (atStep) setTimeout(() => { const f = document.getElementById(atRole ? 'st-role' : 'st-name'); if (f && ui.editing === atStep) { f.focus(); f.scrollIntoView({ block: 'center' }); } }, 0);
  let t = null;
  const off = core.onChange(({ kind, detail }) => {
    // Our own writes redraw themselves. Redraw for another tab's change, a reset, or an
    // accepted agent proposal.
    if (kind === 'proposals') props.load();
    if (!(kind === 'reset' || kind === 'proposals' || (kind === 'events' && detail?.from === 'another tab'))) return;
    clearTimeout(t);
    t = setTimeout(() => { if (!ui.busy) draw(); }, 150);
  });
  return () => { off(); clearTimeout(t); if (walkOff) walkOff(); window.removeEventListener('beforeprint', beforePrint); window.removeEventListener('afterprint', afterPrint); };
}

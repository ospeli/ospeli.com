// On the walk screen (ospeli/ospeli#331, pilot pack P8): once a step with hands-on time has ended, one
// row asks what that time was for (in the step list under that step's row; above the buttons on a
// walk with no list), with two plain answers, one tap each: "Moves the visit on" (or "Moves the sample
// on" on an item walk) and "Forms, searching or similar". The words are about the step, never the person
// doing it, and the row is folded under "Add a detail (optional)" until it is wanted (reviewers, 26 Dec
// 2026). Nothing is chosen until a person taps (the record is never guessed); a second tap on the chosen
// answer takes it away. The row goes once the next step starts; the walk is the same without an answer.
import { h } from './ui.js';
import { helpsWord, OTHER_WORD } from './result-hands-on.js';

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
// Two answers side by side, each 44 px or more, words wrapped inside the button rather than cut.
const ROW = 'display:flex;flex-wrap:wrap;align-items:center;gap:4px 6px;padding:6px 10px;border-radius:12px;background:var(--surface);border:1.5px solid var(--line)';
const SUM = 'min-height:44px;display:flex;align-items:center;cursor:pointer;font-weight:800;padding:0 10px;color:var(--sea-ink)';
// The step whose row a person opened: it stays open while the screen is drawn again, and the next step starts folded.
let openFor = null;
const WORD = 'flex:1 0 100%;font-weight:800;font-size:.9375rem;overflow-wrap:anywhere';
const BTN = 'flex:1 1 0;min-width:0;min-height:44px;white-space:normal;line-height:1.2;padding:6px 8px;font-size:.9375rem';

// The step the question is about: the last step that ended with hands-on time, when nothing but
// one-tap moments (the patient left) came after it and no step is running. Null otherwise, and null
// while that step stands interrupted: it is asked when the step carries on and ends.
export function handsOnTarget(w) {
  if (!w || w.status !== 'walking' || w.state !== 'waiting' || w.canResume) return null;
  for (let i = w.steps.length - 1; i >= 0; i--) {
    const s = w.steps[i];
    if (s.moment) continue;
    return s.workSec > 0 && !s.afterVisit ? s : null;
  }
  return null;
}

// w: the walk view (ospeli_walks_get); thing: what the walk follows ("patient", "sample"); tap: the
// walk screen's own command runner; say: its spoken status line; draw: redraw the walk.
export function handsOnRow(w, { thing, tap, say, draw }) {
  const s = handsOnTarget(w);
  if (!s) return null;
  const which = s.named || !/^Step \d+$/.test(s.name) ? `“${s.name}”` : `Step ${s.n}`;
  const isLast = s === w.steps[w.steps.length - 1];
  const answer = (kind, text) => {
    const on = s.handsOn === kind;
    return h('button', { type: 'button', class: 'chip-btn walk-chip', style: BTN, 'aria-pressed': String(on), 'data-test': `walk-hands-on-${kind}`, 'data-cmd': 'ospeli_walks_hands_on',
      onclick: async () => {
        const out = await tap('ospeli_walks_hands_on', { kind: on ? null : kind, ...(isLast ? {} : { step: s.n }) });
        if (out) say(on ? `${which}: hands-on not marked.` : `${which}: hands-on marked as ${text.toLowerCase()}.`);
        draw();
      } }, text);
  };
  const key = `${w.id}:${s.n}`;
  return h('details', { class: 'walk-detail', 'data-test': 'walk-detail', ...(openFor === key ? { open: true } : {}), ontoggle: (e) => { if (e.target.open) openFor = key; else if (openFor === key) openFor = null; } },
    h('summary', { style: SUM }, 'Add a detail (optional)'),
    h('div', { class: 'walk-hands-on', role: 'group', style: ROW, 'aria-label': `What kind of step was ${which}? About the step, not the person. You can leave this.`, 'data-test': 'walk-hands-on', 'data-step': String(s.n) },
      h('span', { style: WORD, 'aria-hidden': 'true' }, `What kind of step was ${which}? About the step, not the person.`),
      answer('helps', cap(helpsWord(thing))), answer('other', cap(OTHER_WORD))));
}

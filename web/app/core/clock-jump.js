// #501 item 4: a desk phone whose clock is put back (an hour-fast clock corrected, or set by hand) makes
// any wait across the change wrong, silently. This watches the wall clock against the page's own steady
// clock (performance.now) and reports a jump back of CLOCK_JUMP_MIN minutes or more, once per jump.
// Only a jump back is reported: on some phones the steady clock stops while the phone sleeps, so a
// jump forward cannot be told apart from a phone that was asleep. Pure: the caller passes the clocks.
export const CLOCK_JUMP_MIN = 5;

export function clockJumpWatch(wall = () => Date.now(), steady = () => performance.now()) {
  let base = wall() - steady();
  return () => {
    const now = wall() - steady();
    const d = now - base;
    if (d > 0) { base = now; return 0; } // forward (or asleep): follow it, say nothing
    if (-d < CLOCK_JUMP_MIN * 60e3) return 0;
    base = now;
    return Math.round(d / 60e3); // minutes, negative
  };
}

export const clockJumpWords = (min, clock) => `This phone's clock went back ${Math.abs(min)} min at about ${clock}. Tell the site lead. A wait that started before then may be wrong; write the time in the pilot log.`;

// The jump is written to this phone's log (Data > activity) with the last event on the phone at that
// moment, so a wait whose Arrived tap came before the jump and its Call in after can be marked: its
// minutes mix two clocks. Only this phone's own taps are compared (a file from another phone keeps its
// own order), and only waits on this phone, since the log entry stays here.
export const CLOCK_JUMP_ACTION = 'clock.went-back';
export const clockJumpDetail = (min, lastSeq) => ({ minutes: min, eventSeq: Number.isInteger(lastSeq) ? lastSeq : 0 });
export const clockJumpsIn = (audit) => (audit || [])
  .filter((e) => e?.action === CLOCK_JUMP_ACTION && Number.isInteger(e.detail?.eventSeq))
  .map((e) => e.detail.eventSeq);
// arrivedSeq, calledSeq: the events' places on this phone. True when a jump fell between them.
export const crossesJump = (arrivedSeq, calledSeq, jumps) => Number.isInteger(arrivedSeq) && Number.isInteger(calledSeq)
  && (jumps || []).some((j) => arrivedSeq <= j && j < calledSeq);
export const clockCrossedWords = (n, of) => `${n} of ${of} ${of === 1 ? 'wait' : 'waits'} ran across this phone's clock going back, so ${n === 1 ? 'it' : 'they'} may be wrong.`;

// What a step's hands-on time was for (ospeli/ospeli#331, pilot pack P8): the person walking marks a
// step that ended with one tap, "helps the patient" (or the item being followed) or "other work"
// (forms, searching, looking for things). Pure: no storage, no clock.
//
// Local definition, in the manner of value-added and non-value-added time in lean value stream
// mapping; not a standard. It is one person's view on one walk, about a step, never about anyone.
// Nothing is guessed: a step nobody marked has no handsOn field, so a walk saved before the split
// (or with no step marked) reads "not recorded", never zero.
export const HANDS_ON_KINDS = ['helps', 'other'];

// Mark (or, with kind null, unmark) an ended step: n is its number from 1, the last ended step by
// default. A moment has no hands-on time, so it cannot be marked.
export function setHandsOn(walk, { kind = null, n = null } = {}) {
  if (kind != null && !HANDS_ON_KINDS.includes(kind)) throw new Error('Say "helps" or "other".');
  const s = walk.steps[(n ?? walk.steps.length) - 1];
  if (!s) throw new Error(n == null ? 'No step has ended yet.' : `This walk has ${walk.steps.length} ended steps.`);
  if (s.moment) throw new Error('A moment is one tap with no hands-on time, so there is nothing to mark.');
  if (kind == null) delete s.handsOn; else s.handsOn = kind;
  return s;
}

// Text size under Me (ospeli/ospeli#160; panel night list 28 Dec, item 10): Normal or Large, kept on
// this device only, never in the site's data, so an export, an import, a sync or a reset of the
// example leaves it as the person set it. boot.js reads the same key and puts Large on the page
// before the first page is drawn (keep the two in step: tests/unit/text-size-160.test.mjs).
// Anything that cannot be read (a private window, blocked storage, a broken value) means Normal.
export const APPEARANCE_KEY = 'ospeli-appearance';
export const TEXT_SIZES = Object.freeze([
  Object.freeze({ id: 'normal', name: 'Normal' }),
  Object.freeze({ id: 'large', name: 'Large' }),
]);

const known = (id) => (TEXT_SIZES.some((s) => s.id === id) ? id : 'normal');
const local = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };

export function readTextSize(store = local()) {
  try { return known(JSON.parse(store?.getItem(APPEARANCE_KEY) ?? 'null')?.text); } catch { return 'normal'; }
}

// `saved` is false when this device will not keep it: the change then lasts for this visit only.
export function saveTextSize(id, store = local()) {
  const value = known(id);
  try { if (store) { store.setItem(APPEARANCE_KEY, JSON.stringify({ text: value })); return { saved: true, value }; } } catch { /* blocked */ }
  return { saved: false, value };
}

// The style sheet reads html[data-text="large"]; Normal is the page with no attribute.
export function applyTextSize(id, root = globalThis.document?.documentElement) {
  if (!root) return;
  if (known(id) === 'large') root.setAttribute('data-text', 'large');
  else root.removeAttribute('data-text');
}

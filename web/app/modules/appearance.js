// Appearance under Me (ospeli/ospeli#160, in navigation v2): kept on this device only, never in the
// site's data, so an export, an import or a reset of the example leaves it as the person set it.
// Light is the only colour scheme built (a designed dark theme is planned: #160 slice 2), so every
// device opens light, even when the phone is set to dark (#159). Text size: Normal or Large.
// Anything that cannot be read (a private window, blocked storage, a broken value) means the defaults.
export const APPEARANCE_KEY = 'ospeli-appearance';
export const TEXT_SIZES = Object.freeze([
  Object.freeze({ id: 'normal', name: 'Normal' }),
  Object.freeze({ id: 'large', name: 'Large' }),
]);
export const DEFAULT_APPEARANCE = Object.freeze({ theme: 'light', text: 'normal' });

const THEMES = ['light'];
const clean = (v) => ({
  theme: THEMES.includes(v?.theme) ? v.theme : DEFAULT_APPEARANCE.theme,
  text: TEXT_SIZES.some((s) => s.id === v?.text) ? v.text : DEFAULT_APPEARANCE.text,
});
const local = () => { try { return globalThis.localStorage ?? null; } catch { return null; } };

export function readAppearance(store = local()) {
  let v = null;
  try { v = JSON.parse(store?.getItem(APPEARANCE_KEY) ?? 'null'); } catch { v = null; }
  return clean(v && typeof v === 'object' && !Array.isArray(v) ? v : null);
}

// Merges the change into what is kept. `saved` is false when this device will not keep it: the
// change then lasts for this visit only.
export function saveAppearance(change, store = local()) {
  const value = clean({ ...readAppearance(store), ...change });
  let saved = false;
  try { if (store) { store.setItem(APPEARANCE_KEY, JSON.stringify(value)); saved = true; } } catch { saved = false; }
  return { saved, value };
}

// The style sheet reads these: html[data-text="large"].
export function applyAppearance(value, root = globalThis.document?.documentElement) {
  if (!root) return;
  const v = clean(value);
  root.dataset.theme = v.theme;
  root.dataset.text = v.text;
}

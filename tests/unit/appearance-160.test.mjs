// Issue ospeli/ospeli#160: the Appearance setting under Me is kept on this device only.
// Light is the only colour scheme built, and it is what every new device starts with; the text
// size is Normal unless the person chose Large. A setting that cannot be read (a private window,
// blocked storage, an old or broken value) falls back to the defaults instead of failing.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { APPEARANCE_KEY, DEFAULT_APPEARANCE, TEXT_SIZES, readAppearance, saveAppearance, applyAppearance } from '../../web/app/modules/appearance.js';

// A stand-in for localStorage.
const memory = (start = {}) => {
  const m = new Map(Object.entries(start));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), raw: m };
};
const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };

test('a new device starts light, with normal text', () => {
  assert.deepEqual(readAppearance(memory()), { theme: 'light', text: 'normal' });
  assert.deepEqual({ ...DEFAULT_APPEARANCE }, { theme: 'light', text: 'normal' });
  assert.deepEqual(TEXT_SIZES.map((s) => s.id), ['normal', 'large']);
});

test('a saved choice is read back on the same device', () => {
  const store = memory();
  const res = saveAppearance({ text: 'large' }, store);
  assert.equal(res.saved, true);
  assert.deepEqual(res.value, { theme: 'light', text: 'large' });
  assert.deepEqual(readAppearance(store), { theme: 'light', text: 'large' });
  // Switching back is the same one step.
  saveAppearance({ text: 'normal' }, store);
  assert.deepEqual(readAppearance(store), { theme: 'light', text: 'normal' });
});

test('only light is built: a stored "dark" or "system" still opens light', () => {
  for (const theme of ['dark', 'system', 'auto', 42, null]) {
    const store = memory({ [APPEARANCE_KEY]: JSON.stringify({ theme, text: 'large' }) });
    assert.deepEqual(readAppearance(store), { theme: 'light', text: 'large' }, String(theme));
  }
  const store = memory();
  assert.equal(saveAppearance({ theme: 'dark' }, store).value.theme, 'light');
});

test('a broken or unknown stored value falls back to the defaults', () => {
  for (const raw of ['not json', '"large"', '[]', '{"text":"huge"}', '{"text":7}', 'null', '']) {
    assert.deepEqual(readAppearance(memory({ [APPEARANCE_KEY]: raw })), { theme: 'light', text: 'normal' }, raw);
  }
  assert.deepEqual(saveAppearance({ text: 'huge' }, memory()).value, { theme: 'light', text: 'normal' });
});

test('blocked storage: the defaults show and a change lasts for this visit only (no error)', () => {
  assert.deepEqual(readAppearance(blocked), { theme: 'light', text: 'normal' });
  assert.deepEqual(readAppearance(null), { theme: 'light', text: 'normal' });
  const res = saveAppearance({ text: 'large' }, blocked);
  assert.equal(res.saved, false);
  assert.deepEqual(res.value, { theme: 'light', text: 'large' });
});

test('the choice is put on the page root, where the style sheet reads it', () => {
  const root = { dataset: {} };
  applyAppearance({ theme: 'light', text: 'large' }, root);
  assert.deepEqual({ ...root.dataset }, { theme: 'light', text: 'large' });
  applyAppearance({ theme: 'dark', text: 'nonsense' }, root);
  assert.deepEqual({ ...root.dataset }, { theme: 'light', text: 'normal' });
});

test('the style sheet makes Large text larger and leaves Normal as it was', async () => {
  const { readFileSync } = await import('node:fs');
  const css = readFileSync(new URL('../../web/app/app.css', import.meta.url), 'utf8');
  assert.match(css, /html\[data-text="large"\]\s*\{[^}]*font-size:\s*112\.5%/);
  assert.doesNotMatch(css, /html\[data-text="normal"\]/);
});

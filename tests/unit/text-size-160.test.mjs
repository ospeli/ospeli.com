// ospeli/ospeli#160 (panel night list 28 Dec, item 10): Text size under Me, Normal or Large.
// Kept on this device only (localStorage, never in the site's data, so no export, import or sync
// carries it), and put on the page by boot.js before the first page is drawn, so a Large phone never
// shows Normal first. A setting that cannot be read (a private window, blocked storage, a broken
// value) means Normal. No theme is stored: the dark theme is not built. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { readFileSync } from 'node:fs';
import { APPEARANCE_KEY, TEXT_SIZES, readTextSize, saveTextSize, applyTextSize } from '../../web/app/modules/appearance.js';

const file = (p) => readFileSync(new URL(`../../web/app/${p}`, import.meta.url), 'utf8');

// A stand-in for localStorage.
const memory = (start = {}) => {
  const m = new Map(Object.entries(start));
  return { getItem: (k) => (m.has(k) ? m.get(k) : null), setItem: (k, v) => m.set(k, String(v)), removeItem: (k) => m.delete(k), raw: m };
};
const blocked = { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); }, removeItem() { throw new Error('blocked'); } };
// The page root as the style sheet reads it: an attribute, data-text="large", or none.
const rootEl = () => {
  const attrs = new Map();
  return { attrs, setAttribute: (k, v) => attrs.set(k, String(v)), removeAttribute: (k) => attrs.delete(k), getAttribute: (k) => (attrs.has(k) ? attrs.get(k) : null), dataset: {} };
};

test('two sizes, Normal then Large; a new device reads Normal', () => {
  assert.deepEqual(TEXT_SIZES.map((s) => [s.id, s.name]), [['normal', 'Normal'], ['large', 'Large']]);
  assert.equal(readTextSize(memory()), 'normal');
  assert.equal(APPEARANCE_KEY, 'ospeli-appearance');
});

test('a choice is kept on this device and read back; Normal is the same one step back', () => {
  const store = memory();
  assert.deepEqual(saveTextSize('large', store), { saved: true, value: 'large' });
  assert.equal(readTextSize(store), 'large');
  // Only the text size is kept: nothing about the person, no theme.
  assert.deepEqual(JSON.parse(store.raw.get(APPEARANCE_KEY)), { text: 'large' });
  assert.deepEqual(saveTextSize('normal', store), { saved: true, value: 'normal' });
  assert.equal(readTextSize(store), 'normal');
});

test('a broken or unknown stored value, or an unknown choice, means Normal', () => {
  for (const raw of ['not json', '"large"', '[]', '{"text":"huge"}', '{"text":7}', 'null', '', '{"theme":"dark"}']) {
    assert.equal(readTextSize(memory({ [APPEARANCE_KEY]: raw })), 'normal', raw);
  }
  assert.equal(saveTextSize('huge', memory()).value, 'normal');
});

test('blocked storage: Normal shows, and a change lasts for this visit only, with no error', () => {
  assert.equal(readTextSize(blocked), 'normal');
  assert.equal(readTextSize(null), 'normal');
  assert.deepEqual(saveTextSize('large', blocked), { saved: false, value: 'large' });
  assert.deepEqual(saveTextSize('large', null), { saved: false, value: 'large' });
});

test('the choice goes on the page root as data-text="large"; Normal leaves no attribute', () => {
  const root = rootEl();
  applyTextSize('large', root);
  assert.equal(root.getAttribute('data-text'), 'large');
  applyTextSize('normal', root);
  assert.equal(root.getAttribute('data-text'), null);
  applyTextSize('nonsense', root);
  assert.equal(root.getAttribute('data-text'), null);
  assert.doesNotThrow(() => applyTextSize('large', null));
});

// boot.js runs before the style sheet and the app (index.html). Run here in a fake page, as
// tests/unit/cold-start-bytes.test.mjs runs it, with a stored value (or none, or no storage at all).
function boot({ stored, storage = true } = {}) {
  const root = rootEl();
  const listeners = {};
  const store = memory(stored === undefined ? {} : { [APPEARANCE_KEY]: stored });
  const document = { documentElement: root, head: { appendChild() {} }, createElement: () => ({ setAttribute() {}, removeAttribute() {} }), querySelector: () => null };
  const window = { addEventListener: (t, f) => { (listeners[t] ||= []).push(f); } };
  window.top = window; window.self = window;
  const ctx = { window, document, navigator: { serviceWorker: { controller: {} } }, location: { hash: '', hostname: 'example.invalid' }, setTimeout() {} };
  if (storage === 'blocked') Object.defineProperty(ctx, 'localStorage', { get() { throw new Error('SecurityError'); } });
  else if (storage) ctx.localStorage = store;
  vm.runInNewContext(file('boot.js'), ctx);
  return { root, store, fire: (key) => (listeners.storage || []).forEach((f) => f({ key })) };
}

test('boot.js puts Large on the page before it is drawn; anything else leaves Normal', () => {
  assert.equal(boot({ stored: JSON.stringify({ text: 'large' }) }).root.getAttribute('data-text'), 'large');
  for (const stored of [undefined, JSON.stringify({ text: 'normal' }), 'not json', 'null', '{"text":"huge"}']) {
    assert.equal(boot({ stored }).root.getAttribute('data-text'), null, String(stored));
  }
  // No storage at all, or storage that throws: the page still opens, in Normal.
  assert.equal(boot({ storage: false }).root.getAttribute('data-text'), null);
  assert.equal(boot({ storage: 'blocked' }).root.getAttribute('data-text'), null);
});

test('boot.js follows a change made in another tab', () => {
  const b = boot();
  b.store.setItem(APPEARANCE_KEY, JSON.stringify({ text: 'large' }));
  b.fire(APPEARANCE_KEY);
  assert.equal(b.root.getAttribute('data-text'), 'large');
  b.store.setItem(APPEARANCE_KEY, JSON.stringify({ text: 'normal' }));
  b.fire('some-other-key');
  assert.equal(b.root.getAttribute('data-text'), 'large', 'another key changes nothing');
  b.fire(APPEARANCE_KEY);
  assert.equal(b.root.getAttribute('data-text'), null);
  // Storage cleared in another tab (key null): back to Normal.
  b.store.setItem(APPEARANCE_KEY, JSON.stringify({ text: 'large' }));
  b.fire(APPEARANCE_KEY);
  b.store.removeItem(APPEARANCE_KEY);
  b.fire(null);
  assert.equal(b.root.getAttribute('data-text'), null);
});

test('the style sheet makes every rem size one step larger at Large and leaves Normal as it is', () => {
  const css = file('app.css');
  assert.match(css, /html\[data-text="large"\]\s*\{[^}]*font-size:\s*112\.5%/);
  // The body's own 16 px follows the root at Large (18 px).
  assert.match(css, /html\[data-text="large"\] body\s*\{[^}]*font-size:\s*1rem/);
  assert.doesNotMatch(css, /data-text="normal"/);
});

test('the setting is shown under Me and is never part of the site\'s data', () => {
  const me = file('modules/me.js');
  assert.match(me, /from '\.\/appearance\.js'/);
  assert.match(me, /'data-test': 'text-size'/);
  // Exports, imports and the core's stores never read it.
  for (const p of ['core/core.js', 'core/db.js', 'modules/data.js']) assert.doesNotMatch(file(p), /ospeli-appearance|appearance\.js/, p);
  // Saved for use offline.
  assert.match(file('sw.js'), /'modules\/appearance\.js'/);
});

// Issue #231 (item 4 of #155): run 111 went red because the nurse's first "Call in" sat 8 px below
// the first screen on the pipeline's fonts, though it passed locally with 16 px to spare. Fonts and
// line breaks differ a little from machine to machine, so a "fits on the first screen" check with a
// small margin passes here and fails there. Every such check goes through one helper in
// tests/e2e/helpers.mjs, fitsFirstScreen(), which asks for at least 30 px to spare.
//
// This reads every tests/e2e/*.mjs file and fails on an assertion that compares a bottom edge with
// the screen's height (innerHeight, a "vh", the viewport "height", the dock's top or a phone height
// such as 640, 780 or 844) by hand instead of through a helper. There is no comment or marker that
// lets a line out (lead's decision on #231, 3 Dec). Two other named helpers exist for what is not a
// first-screen case, and each fails on its own terms: assertPinnedOnScreen (a control pinned with
// position fixed or sticky, wholly on the screen) and assertShownInView (something the app shows
// where the person is after a tap). The only lines left on the old check are the ones in TOO_TIGHT
// below: they fail at 30 px because the app really is too tight, and are reported on #155, not
// loosened. When the app gives them room, move them to fitsFirstScreen and take them off the list.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { fitsFirstScreen, assertFitsFirstScreen, firstScreenRoom, FIRST_SCREEN_SPARE, pinnedWhy, inViewWhy } from '../e2e/first-screen.mjs';

const DIR = new URL('../e2e/', import.meta.url);

// Left on the old check: these fail at 30 px to spare because the screen really is that tight (4 Dec,
// on main cad6e7b; checked again on main 17477123, 17 Dec). Reported on ospeli/ospeli#155 and #231; the
// app is to give them room, the test is not to be loosened. [file, the start of the line]; a line here
// that is gone or moved fails too, and each must carry a comment naming #231 on the line above it.
const TOO_TIGHT = [
  ['result-one-screen.test.mjs', 'assert.ok(look.bottoms.every((y) => y <= look.vh - DOCK)'],
  ['result-night6.test.mjs', 'assert.ok(look.bar <= 640 - 96'],
  ['walk.test.mjs', 'assert.ok(before.okBottom <= 640 && before.scrollY === 0'],
  ['walk-first-night1.test.mjs', 'assert.ok(okBox.y + okBox.height <= height'],
  // Found by the full run on main 17477123 (17 Dec, run 50022530000), with their margin there:
  ['app-clinics.test.mjs', 'assert.ok(cb.y >= 0 && cb.y + cb.height <= 844'], // the first Call in, 390x844: 25 px
  ['shell.test.mjs', 'assert.ok(y.shortcuts.bottom <= height'], // the first shortcut on Now, 360x780: 27 px
  ['app-community.test.mjs', "assert.ok(b.y >= 0 && b.y + b.height <= dockTop, `(i)"], // the next stop's main button, 360x640: 8 px above the dock
];
const PHONE = '(?:568|640|667|720|740|760|780|800|812|844|851|860|896|900|915|926|932)';
// What a screen's height looks like on the right of a comparison.
const SCREEN = `(?:(?:window\\.)?innerHeight|(?:[\\w$]+\\.)*vh|(?<![\\w$.])height|(?:[\\w$]+\\.)*\\w*[dD]ockTop|${PHONE})(?![\\w$])`;
const RIGHT = new RegExp(`(<=?)\\s*${SCREEN}`, 'g');
// The same the other way round: innerHeight >= r.bottom.
const LEFT = new RegExp(`(?:(?:window\\.)?innerHeight|(?:[\\w$]+\\.)*vh)\\s*>=?(?!=)`, 'g');

// A comparison whose left side is itself the screen's size (if (height <= 640) ...) picks a phone, it is not a fit.
const SCREEN_ONLY = new RegExp(`^\\s*${SCREEN}\\s*$`);
// The left side of a comparison: back to the nearest &&, ||, ?, :, comma, bracket or start of line.
function leftOperand(line, at) {
  let depth = 0;
  for (let i = at - 1; i >= 0; i -= 1) {
    const c = line[i];
    if (c === ')' || c === ']') depth += 1;
    else if (c === '(' || c === '[') { if (depth === 0) return line.slice(i + 1, at); depth -= 1; }
    else if (depth === 0 && (c === ',' || c === '?' || c === ':' || c === '{' || c === ';' || c === '>' && line[i - 1] === '=')) return line.slice(i + 1, at);
    else if (depth === 0 && (line.startsWith('&&', i - 1) || line.startsWith('||', i - 1))) return line.slice(i + 1, at);
  }
  return line.slice(0, at);
}

// Every hand-made first-screen comparison in one file's text: [line number, line].
export function handMadeFits(text) {
  const out = [];
  text.split('\n').forEach((line, i) => {
    const code = line.replace(/\/\/.*$/, '').replace(/`(?:[^`\\]|\\.)*`/g, '``').replace(/'(?:[^'\\]|\\.)*'/g, "''");
    let hit = false;
    for (const m of code.matchAll(RIGHT)) {
      const left = leftOperand(code, m.index);
      if (SCREEN_ONLY.test(left)) continue;
      // "<=" against the screen is a bottom that must fit; "<" counts when the left side is a bottom.
      if (m[1] === '<=' || /bottom|height|\.y\s*\+/i.test(left)) hit = true;
    }
    if (LEFT.test(code)) hit = true;
    LEFT.lastIndex = 0;
    if (hit) out.push([i + 1, line.trim()]);
  });
  return out;
}

test('the check itself: it finds a hand-made first-screen comparison and lets the helper and other checks through', () => {
  const caught = [
    "assert.ok(box.y + box.height <= 844, 'on the first screen');",
    'assert.ok(cb.y >= 0 && cb.y + cb.height <= 844, `fully on the first screen`);',
    "return { on: r.top >= 0 && r.bottom <= innerHeight };",
    "mainOn: m.top >= 0 && m.bottom <= window.innerHeight,",
    "assert.ok(look.head <= look.vh - DOCK, 'the headline is on the first screen');",
    "assert.ok(first.y + first.height <= height, 'the first bed');",
    "assert.ok(fold.every((y) => y <= 640), 'range and parts');",
    "assert.ok(off.bottom <= off.dockTop, 'above the dock');",
    "assert.ok(r.bottom < innerHeight, 'on screen');",
    "assert.ok(innerHeight >= r.bottom, 'on screen');",
    "return { ok: r.top >= 0 && r.bottom <= dockTop };",
    "const on = r.top >= 0 && r.left >= 0 && r.bottom <= window.innerHeight && r.right <= window.innerWidth;",
  ];
  for (const line of caught) assert.equal(handMadeFits(line).length, 1, `caught: ${line}`);
  const passed = [
    "assert.ok(fitsFirstScreen(box, 844), 'on the first screen');",
    "assertFitsFirstScreen(box, 844, 'on the first screen');",
    "if (l.vh <= 640) assert.ok(l.bar.h <= 300, 'the bar');",
    "if (height <= 640) assert.deepEqual(await underDock(page), []);",
    "return r.height >= 44 && r.bottom <= fold;",
    "assert.ok(first.y < 844, 'the first clinic starts on the first screen');",
    "return r.width > 0 && r.top < innerHeight && r.bottom > 0;",
    "assert.ok(box.height >= 44, 'a full-size tap target');",
    "if (height >= 844) assert.ok(x);",
    "assert.ok(l.barH <= 300 || height > 640, 'the bar');",
    "return b.right <= window.innerWidth;",
    "// a comment that says box.y + box.height <= 844",
  ];
  // No marker lets a hand-made check out (lead's decision on #231).
  assert.equal(handMadeFits("assert.ok(r.bottom <= innerHeight); // not first screen: scrolled into view after the tap").length, 1, 'a marker comment does not let a line out');
  for (const line of passed) assert.deepEqual(handMadeFits(line), [], `passed: ${line}`);
});

test('the pinned and in-view verdicts: pinned means fixed or sticky and wholly on the screen; no way round the 30 px rule', () => {
  const at = (o) => ({ pin: '', top: 600, bottom: 640, left: 0, right: 360, width: 360, height: 40, vw: 360, vh: 640, ...o });
  assert.equal(pinnedWhy(at({ pin: 'fixed' })), '', 'a fixed bar at the foot of the screen');
  assert.equal(pinnedWhy(at({ pin: 'sticky' })), '', 'a sticky bar');
  assert.match(pinnedWhy(at({})), /not pinned/, 'an element in the page\'s flow is not pinned, even wholly on the screen');
  assert.match(pinnedWhy(at({ pin: 'fixed', top: 620, bottom: 660 })), /not wholly on the screen/, 'pinned, but its foot is off the screen');
  assert.match(pinnedWhy(at({ pin: 'fixed', right: 370 })), /not wholly/, 'pinned, but off the side');
  assert.match(pinnedWhy(at({ pin: 'fixed', width: 0, height: 0 })), /not wholly/, 'pinned, but not drawn');
  assert.equal(pinnedWhy(null), 'not found');
  assert.equal(inViewWhy(at({ top: 300, bottom: 340 })), '', 'in view as the page is now');
  assert.match(inViewWhy(at({ top: -10, bottom: 30 })), /not wholly in view/);
  assert.equal(inViewWhy(null), 'not found');
});

test('the helper asks for 30 px to spare, and takes a bottom, a box or an element\'s rectangle', () => {
  assert.equal(FIRST_SCREEN_SPARE, 30);
  assert.equal(fitsFirstScreen(814, 844), true, '30 px to spare fits');
  assert.equal(fitsFirstScreen(815, 844), false, '29 px to spare does not (run 111 had 16 locally, -8 on the pipeline)');
  assert.equal(fitsFirstScreen({ y: 700, height: 100 }, 844), true, 'a Playwright box');
  assert.equal(fitsFirstScreen({ top: 700, bottom: 828 }, 844), false, 'a getBoundingClientRect');
  assert.equal(fitsFirstScreen(null, 844), false, 'nothing found does not fit');
  assert.equal(fitsFirstScreen(800, 844, { spare: 50 }), false, 'a larger spare may be asked for');
  assert.throws(() => fitsFirstScreen(800, 844, { spare: 29 }), /30 px/, 'a smaller spare is refused');
});

test('assertFitsFirstScreen fails at under 30 px to spare and says by how much (#231)', () => {
  assert.equal(assertFitsFirstScreen({ y: 700, height: 100 }, 844, 'the button'), 44, 'it answers the room left');
  assert.equal(firstScreenRoom({ top: 0, bottom: 828 }, 844), 16);
  assert.throws(() => assertFitsFirstScreen({ y: 736, height: 100 }, 844, 'the first Call in'),
    (e) => e instanceof assert.AssertionError && /the first Call in: its bottom is at 836 px, 8 px above the fold at 844 px: 22 px short of the 30 px to spare/.test(e.message), 'run 111\'s case, 8 px to spare');
  assert.throws(() => assertFitsFirstScreen(852, 844, 'the line'), /8 px below the fold at 844 px: 38 px short/, 'below the fold');
  assert.throws(() => assertFitsFirstScreen(600, 620, 'the button', { edge: 'the dock' }), /20 px above the dock at 620 px: 10 px short/, 'above the dock');
  assert.throws(() => assertFitsFirstScreen(null, 844, 'the line'), /the line: not found/);
  assert.throws(() => assertFitsFirstScreen(700, 844, 'x', { spare: 20 }), /at least 30 px/, 'a smaller spare is refused');
  assert.equal(inViewWhy({ top: 10, bottom: 600, left: 0, right: 360, width: 360, height: 590, vw: 360, vh: 640 }, { end: 590 }).startsWith('not wholly in view'), true, 'in view above the dock\'s top');
});

test('every "fits on the first screen" check in tests/e2e/*.mjs goes through a helper; only the known too-tight lines are left (#231)', async () => {
  const files = (await readdir(DIR)).filter((f) => f.endsWith('.mjs') && f !== 'helpers.mjs' && f !== 'first-screen.mjs').sort();
  assert.ok(files.length > 50, 'the end-to-end tests are found');
  const bad = []; const left = new Set();
  for (const f of files) {
    const text = await readFile(new URL(f, DIR), 'utf8'); const lines = text.split('\n');
    for (const [n, line] of handMadeFits(text)) {
      const known = TOO_TIGHT.findIndex(([tf, start]) => tf === f && line.startsWith(start));
      if (known >= 0 && !/#231/.test(lines[n - 2] || '')) bad.push(`${f}:${n}: a too-tight line kept at its old margin needs a comment naming #231 on the line above`);
      if (known >= 0) left.add(known); else bad.push(`${f}:${n}: ${line.slice(0, 160)}`);
    }
  }
  assert.deepEqual(bad, [], `compare with the screen's height through assertFitsFirstScreen() from helpers.mjs, which keeps ${FIRST_SCREEN_SPARE} px to spare (or assertPinnedOnScreen / assertShownInView where that is what it is):\n${bad.join('\n')}`);
  assert.deepEqual(TOO_TIGHT.filter((_, i) => !left.has(i)), [], 'a too-tight line was moved or fixed: take it off TOO_TIGHT');
});

// Issue #231 (item 4 of #155): run 111 went red because the nurse's first "Call in" sat 8 px below
// the first screen on the pipeline's fonts, though it passed locally with 16 px to spare. Fonts and
// line breaks differ a little from machine to machine, so a "fits on the first screen" check with a
// small margin passes here and fails there. Every such check goes through one helper in
// tests/e2e/helpers.mjs, fitsFirstScreen(), which asks for at least 30 px to spare.
//
// This reads every tests/e2e/*.mjs file and fails on an assertion that compares a bottom edge with
// the screen's height (innerHeight, a "vh", the viewport "height", the dock's top or a phone height
// such as 640, 780 or 844) by hand instead of through the helper. A check that is not about the
// first screen (an element scrolled into view, the visible part of a page) says so on its line with
// a "not first screen:" comment and the reason.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, readdir } from 'node:fs/promises';
import { fitsFirstScreen, FIRST_SCREEN_SPARE } from '../e2e/helpers.mjs';

const DIR = new URL('../e2e/', import.meta.url);
const PHONE = '(?:568|640|667|720|740|760|780|800|812|844|851|860|896|900|915|926|932)';
// What a screen's height looks like on the right of a comparison.
const SCREEN = `(?:(?:window\\.)?innerHeight|(?:[\\w$]+\\.)*vh|(?<![\\w$.])height|(?:[\\w$]+\\.)*\\w*[dD]ockTop|${PHONE})(?![\\w$])`;
const RIGHT = new RegExp(`(<=?)\\s*${SCREEN}`, 'g');
// The same the other way round: innerHeight >= r.bottom.
const LEFT = new RegExp(`(?:(?:window\\.)?innerHeight|(?:[\\w$]+\\.)*vh)\\s*>=?(?!=)`, 'g');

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
    if (/not first screen:\s*\S+(\s+\S+){2,}/.test(line)) return; // with a reason of three words or more
    const code = line.replace(/\/\/.*$/, '').replace(/`(?:[^`\\]|\\.)*`/g, '``').replace(/'(?:[^'\\]|\\.)*'/g, "''");
    let hit = false;
    for (const m of code.matchAll(RIGHT)) {
      const left = leftOperand(code, m.index);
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
  ];
  for (const line of caught) assert.equal(handMadeFits(line).length, 1, `caught: ${line}`);
  const passed = [
    "assert.ok(fitsFirstScreen(box, 844), 'on the first screen');",
    "assert.ok(first.y < 844, 'the first clinic starts on the first screen');",
    "return r.width > 0 && r.top < innerHeight && r.bottom > 0;",
    "assert.ok(box.height >= 44, 'a full-size tap target');",
    "if (height >= 844) assert.ok(x);",
    "assert.ok(l.barH <= 300 || height > 640, 'the bar');",
    "return b.right <= window.innerWidth;",
    "assert.ok(r.bottom <= innerHeight); // not first screen: scrolled into view after the tap",
    "// a comment that says box.y + box.height <= 844",
  ];
  for (const line of passed) assert.deepEqual(handMadeFits(line), [], `passed: ${line}`);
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

test('every "fits on the first screen" check in tests/e2e/*.mjs goes through fitsFirstScreen (#231)', async () => {
  const files = (await readdir(DIR)).filter((f) => f.endsWith('.mjs') && f !== 'helpers.mjs').sort();
  assert.ok(files.length > 50, 'the end-to-end tests are found');
  const bad = [];
  for (const f of files) for (const [n, line] of handMadeFits(await readFile(new URL(f, DIR), 'utf8'))) bad.push(`${f}:${n}: ${line.slice(0, 160)}`);
  assert.deepEqual(bad, [], `compare with the screen's height through fitsFirstScreen() from helpers.mjs, which keeps ${FIRST_SCREEN_SPARE} px to spare:\n${bad.join('\n')}`);
});

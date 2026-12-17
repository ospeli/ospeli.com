// Deploy-time copy of web/ with comments and extra whitespace taken out of the shipped JavaScript
// and CSS (cold-start gate, panel call 16 Dec 2026: fewer bytes on a 1.6 Mbps phone). The source
// files people and agents read stay as they are; only the published copy is smaller.
//
//   node scripts/build-dist.mjs [out]      copies web/ to out (default dist/) and prints the bytes saved
//
// Conservative on purpose: no minifier, no renaming, no joining of lines. A comment is removed, runs
// of spaces become one space, indentation and blank lines go. A line break between two pieces of
// code is always kept, so automatic semicolons fall exactly where they did. Strings, template
// literals and regular expressions are copied untouched. Every JavaScript file is then parsed
// (node --check) in the same mode its original parses in; a file that does not parse, or whose
// code tokens differ from the original's, is shipped unchanged and named in the report, so the
// build can never break code. Comments that start /*! or hold @license or @preserve are kept, as
// are //# sourceURL and //# sourceMappingURL lines.
//
// The offline cache name (Lane A, 17 Dec 2026: "cache number generated at deploy"): after the strip,
// VERSION in the copy's app/sw.js is set to 'ospeli-app-' plus a digest of the precached files as
// shipped, worked out the same way as scripts/cache_stamp.py does for the source. So a phone moves to
// a new release exactly when a file it keeps offline (or the list of them) changes, and never for a
// change it would not see, such as a comment the copy strips. No person picks a number. If the
// precache list cannot be read, the build stops rather than ship a cache name it cannot vouch for.
import { cp, readdir, readFile, rm, stat, writeFile, mkdir } from 'node:fs/promises';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const KEEP = /^\/\*!|@license|@preserve|^\/\/[#@] source(Mapping)?URL=/;

// ---------- JavaScript ----------

// Words after which a slash starts a regular expression, not a division.
const REGEX_AFTER_WORD = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw',
  'case', 'do', 'else', 'yield', 'await']);
const isIdStart = (c) => /[A-Za-z_$\u0080-\uffff\\]/.test(c);
const isId = (c) => /[A-Za-z0-9_$\u0080-\uffff\\]/.test(c);
const isLineEnd = (c) => c === '\n' || c === '\r' || c === '\u2028' || c === '\u2029';
const isSpace = (c) => c === ' ' || c === '\t' || c === '\v' || c === '\f' || c === '\u00a0' || c === '\ufeff';

// Splits JavaScript into pieces: { t: 'code' | 'space' | 'line' | 'comment', s }. Code pieces are
// whole tokens (a string, template, regular expression, word, number or punctuator).
export function jsTokens(src) {
  const out = [];
  let i = 0;
  let prev = null; // last code token, to tell a regular expression from a division
  const braces = []; // for each open `{`: true when it opened a template's ${ }
  const push = (t, s) => { out.push({ t, s }); if (t === 'code') prev = s; };
  const readString = (q) => {
    let j = i + 1;
    while (j < src.length && src[j] !== q) {
      if (src[j] === '\\') j++;
      else if (src[j] === '\n' || src[j] === '\r') throw new Error(`unterminated string at ${i}`);
      j++;
    }
    if (j >= src.length) throw new Error(`unterminated string at ${i}`);
    return j + 1;
  };
  // A template chunk from i (at ` or }) to the next ` or ${ (inclusive).
  const readTemplate = () => {
    let j = i + 1;
    while (j < src.length) {
      if (src[j] === '\\') { j += 2; continue; }
      if (src[j] === '`') return { end: j + 1, open: false };
      if (src[j] === '$' && src[j + 1] === '{') return { end: j + 2, open: true };
      j++;
    }
    throw new Error(`unterminated template at ${i}`);
  };
  const regexAllowed = () => {
    if (prev === null) return true;
    if (/^[A-Za-z_$\\\u0080-\uffff][\w$\\\u0080-\uffff]*$/.test(prev)) return REGEX_AFTER_WORD.has(prev);
    if (/^[0-9.]/.test(prev) && prev !== '.' && prev !== '...') return false; // a number
    if (prev === ')' || prev === ']' || prev === '++' || prev === '--') return false;
    if (prev[0] === '`' || (prev[0] === '}' && prev.length > 1)) return prev.endsWith('${'); // a template piece
    if (prev[0] === '"' || prev[0] === "'" || (prev[0] === '/' && prev !== '/=')) return false; // string, regular expression
    if (prev === '}') return true; // end of a block (a template's } is never prev: it is part of the template)
    return true; // any other punctuator
  };
  if (src.startsWith('#!')) { let j = 0; while (j < src.length && !isLineEnd(src[j])) j++; push('code', src.slice(0, j)); i = j; prev = null; }
  while (i < src.length) {
    const c = src[i];
    const d = src[i + 1];
    if (isLineEnd(c)) { let j = i; while (j < src.length && isLineEnd(src[j])) j++; push('line', src.slice(i, j)); i = j; continue; }
    if (isSpace(c)) { let j = i; while (j < src.length && isSpace(src[j])) j++; push('space', src.slice(i, j)); i = j; continue; }
    if (c === '/' && d === '/') { let j = i; while (j < src.length && !isLineEnd(src[j])) j++; push('comment', src.slice(i, j)); i = j; continue; }
    if (c === '/' && d === '*') {
      const j = src.indexOf('*/', i + 2);
      if (j < 0) throw new Error(`unterminated comment at ${i}`);
      push('comment', src.slice(i, j + 2)); i = j + 2; continue;
    }
    if (c === '"' || c === "'") { const j = readString(c); push('code', src.slice(i, j)); i = j; continue; }
    if (c === '`') { const { end, open } = readTemplate(); push('code', src.slice(i, end)); if (open) braces.push(true); i = end; continue; }
    if (c === '}' && braces.length && braces[braces.length - 1]) {
      braces.pop();
      const { end, open } = readTemplate(); push('code', src.slice(i, end)); if (open) braces.push(true); i = end; continue;
    }
    if (c === '{') { braces.push(false); push('code', c); i++; continue; }
    if (c === '}') { braces.pop(); push('code', c); i++; continue; }
    if (c === '/' && regexAllowed()) {
      let j = i + 1; let inClass = false;
      for (;;) {
        if (j >= src.length || isLineEnd(src[j])) throw new Error(`unterminated regular expression at ${i}`);
        const r = src[j];
        if (r === '\\') { j += 2; continue; }
        if (r === '[') inClass = true;
        else if (r === ']') inClass = false;
        else if (r === '/' && !inClass) break;
        j++;
      }
      j++;
      while (j < src.length && isId(src[j])) j++; // flags
      push('code', src.slice(i, j)); i = j; continue;
    }
    if (isIdStart(c) || c === '#') {
      let j = i + 1; while (j < src.length && (isId(src[j]) || (src[j - 1] === '\\'))) j++;
      push('code', src.slice(i, j)); i = j; continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(d))) {
      let j = i + 1;
      while (j < src.length && (/[\w.]/.test(src[j]) || ((src[j] === '+' || src[j] === '-') && /[eE]/.test(src[j - 1]) && !/^0[xX]/.test(src.slice(i, j))))) j++;
      push('code', src.slice(i, j)); i = j; continue;
    }
    // Punctuators: longest first.
    const p = ['>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=',
      '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '<<', '>>', '**']
      .find((x) => src.startsWith(x, i));
    if (p && !(p === '?.' && /[0-9]/.test(src[i + 2] || ''))) { push('code', p); i += p.length; continue; }
    push('code', c); i++;
  }
  if (braces.length) throw new Error('unbalanced braces');
  return out;
}

// Joins tokens back: comments dropped (one that spans lines counts as a line break, as in the
// language), indentation and blank lines gone, a run of spaces between two tokens kept as one space.
function join(tokens, keepComment) {
  let out = '';
  let gap = ''; // '' | ' ' | '\n': what separates the last code from the next
  let started = false;
  for (const { t, s } of tokens) {
    if (t === 'space') { if (gap === '') gap = ' '; continue; }
    if (t === 'line') { gap = '\n'; continue; }
    if (t === 'comment' && !keepComment(s)) {
      if (/[\n\r\u2028\u2029]/.test(s)) gap = '\n'; else if (gap === '') gap = ' ';
      continue;
    }
    if (started && gap) out += gap;
    out += s;
    started = true;
    gap = t === 'comment' && s.startsWith('//') ? '\n' : '';
  }
  return out ? out + '\n' : out;
}

export function stripJs(src) {
  return join(jsTokens(src), (s) => KEEP.test(s));
}

// The code tokens alone, to check the strip changed nothing but comments and spaces.
export function jsCode(src) {
  return jsTokens(src).filter((x) => x.t === 'code').map((x) => x.s);
}

// ---------- CSS ----------

// CSS pieces: strings, comments, unquoted url(...) and escapes are kept whole.
function cssTokens(src) {
  const out = [];
  let i = 0;
  while (i < src.length) {
    const c = src[i];
    if (c === '\n' || c === '\r' || c === '\f') { let j = i; while (j < src.length && /[\n\r\f]/.test(src[j])) j++; out.push({ t: 'line', s: src.slice(i, j) }); i = j; continue; }
    if (c === ' ' || c === '\t') { let j = i; while (j < src.length && (src[j] === ' ' || src[j] === '\t')) j++; out.push({ t: 'space', s: src.slice(i, j) }); i = j; continue; }
    if (c === '/' && src[i + 1] === '*') {
      const j = src.indexOf('*/', i + 2);
      if (j < 0) throw new Error(`unterminated comment at ${i}`);
      out.push({ t: 'comment', s: src.slice(i, j + 2) }); i = j + 2; continue;
    }
    if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== c) { if (src[j] === '\\') j++; else if (src[j] === '\n') throw new Error(`unterminated string at ${i}`); j++; }
      out.push({ t: 'code', s: src.slice(i, j + 1) }); i = j + 1; continue;
    }
    if (/^url\(\s*[^'"\s)]/i.test(src.slice(i, i + 6)) && !/[\w-]/.test(src[i - 1] || '')) {
      const j = src.indexOf(')', i);
      if (j < 0) throw new Error(`unterminated url( at ${i}`);
      out.push({ t: 'code', s: src.slice(i, j + 1) }); i = j + 1; continue;
    }
    if (c === '\\') { out.push({ t: 'code', s: src.slice(i, i + 2) }); i += 2; continue; }
    let j = i + 1;
    while (j < src.length && !/[\s/"'\\]/.test(src[j]) && !/^url\(/i.test(src.slice(j, j + 4))) j++;
    out.push({ t: 'code', s: src.slice(i, j) }); i = j;
  }
  return out;
}

// In CSS a comment is not white space: `.a/**/.b` is `.a.b`. So a comment goes with no trace, and
// is kept as an empty /**/ only where taking it out would join two pieces that it kept apart.
export function stripCss(src) {
  let out = '';
  let gap = '';
  let pendingEmpty = false; // a removed comment sat between two non-space pieces
  let started = false;
  for (const { t, s } of cssTokens(src)) {
    if (t === 'space') { if (gap === '') gap = ' '; pendingEmpty = false; continue; }
    if (t === 'line') { gap = '\n'; pendingEmpty = false; continue; }
    if (t === 'comment' && !KEEP.test(s)) { if (started && gap === '') pendingEmpty = true; continue; }
    if (started) out += gap || (pendingEmpty ? '/**/' : '');
    out += s;
    started = true; gap = ''; pendingEmpty = false;
  }
  return out ? out + '\n' : out;
}

// ---------- Checks ----------

function run(args, input) {
  return new Promise((resolve) => {
    const p = spawn(process.execPath, args, { stdio: ['pipe', 'ignore', 'pipe'] });
    let err = '';
    p.stderr.on('data', (b) => { err += b; });
    p.on('close', (code) => resolve({ ok: code === 0, err }));
    p.stdin.end(input);
  });
}

// 'module', 'script' or null: how the text parses (node --check, nothing is run).
export async function parseMode(text) {
  if ((await run(['--input-type=module', '--check'], text)).ok) return 'module';
  if ((await run(['--input-type=commonjs', '--check'], text)).ok) return 'script';
  return null;
}

async function pool(items, size, fn) {
  const results = new Array(items.length);
  let next = 0;
  await Promise.all(Array.from({ length: size }, async () => {
    while (next < items.length) { const k = next++; results[k] = await fn(items[k], k); }
  }));
  return results;
}

async function walk(dir, base = dir) {
  const found = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const full = path.join(dir, e.name);
    if (e.isDirectory()) found.push(...await walk(full, base));
    else if (e.isFile()) found.push(path.relative(base, full));
  }
  return found;
}

// ---------- Offline cache name ----------

const VERSION_LINE = /const VERSION\s*=\s*'[^']*'/;

// The precached paths in a sw.js source, read as scripts/cache_stamp.py reads them (plain quoted
// paths only). Throws when the list is missing, empty or holds anything else.
export function precacheList(swSrc) {
  const m = swSrc.match(/const PRECACHE\s*=\s*\[([\s\S]*?)\]\s*;/);
  if (!m) throw new Error('app/sw.js: PRECACHE list not found or not understood (expected const PRECACHE = [ ... ];)');
  const body = m[1].replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
  const files = [];
  for (const token of body.split(',').map((t) => t.trim()).filter(Boolean)) {
    if (!/^(?:'[^'\\\n]*'|"[^"\\\n]*")$/.test(token)) throw new Error(`app/sw.js: PRECACHE entry not understood: ${token.slice(0, 60)}`);
    files.push(token.slice(1, -1));
  }
  if (!files.length) throw new Error('app/sw.js: PRECACHE list is empty');
  return files;
}

// The same digest as cache_stamp.digest: each precached path (sorted, once) and its bytes, text with
// CRLF read as LF; a missing file counts as "<missing>". First 16 hex digits of SHA-256.
export async function cacheDigest(appDir, files) {
  const h = createHash('sha256');
  for (const ref of [...new Set(files)].sort()) {
    const target = ref.endsWith('/') ? path.join(appDir, ref, 'index.html') : path.join(appDir, ref);
    let data = await readFile(target).catch(() => null);
    if (data === null) data = Buffer.from('<missing>');
    else if (!data.includes(0)) data = Buffer.from(data.toString('latin1').replace(/\r\n/g, '\n'), 'latin1');
    h.update(Buffer.concat([Buffer.from(ref), Buffer.from([0]), data, Buffer.from([0])]));
  }
  return h.digest('hex').slice(0, 16);
}

// Writes 'ospeli-app-' + the digest of the precached files into appDir/sw.js. Returns the VERSION.
export async function stampVersion(appDir) {
  const file = path.join(appDir, 'sw.js');
  const src = await readFile(file, 'utf8');
  if (!VERSION_LINE.test(src)) throw new Error('app/sw.js: const VERSION not found');
  const version = `ospeli-app-${await cacheDigest(appDir, precacheList(src))}`;
  await writeFile(file, src.replace(VERSION_LINE, `const VERSION = '${version}'`));
  return version;
}

// Copies src to out, strips .js/.mjs/.css, checks each JavaScript file, then names the offline cache
// after the shipped precached files. Returns the report.
export async function buildDist({ src = path.join(ROOT, 'web'), out = path.join(ROOT, 'dist') } = {}) {
  await rm(out, { recursive: true, force: true });
  await mkdir(path.dirname(out), { recursive: true });
  await cp(src, out, { recursive: true });
  const files = (await walk(out)).filter((f) => /\.(m?js|css)$/.test(f)).sort();
  const report = { files: [], before: 0, after: 0, keptAsIs: [] };
  await pool(files, 8, async (rel) => {
    const file = path.join(out, rel);
    const original = await readFile(file, 'utf8');
    let stripped = original;
    let reason = null;
    try {
      if (rel.endsWith('.css')) stripped = stripCss(original);
      else {
        stripped = stripJs(original);
        if (jsCode(stripped).join('\u0000') !== jsCode(original).join('\u0000')) reason = 'code tokens differ';
        else {
          const [a, b] = await Promise.all([parseMode(original), parseMode(stripped)]);
          if (!a) reason = 'the original does not parse'; else if (a !== b) reason = `parses as ${a} before and ${b} after`;
        }
      }
    } catch (e) { reason = String(e.message || e); }
    if (reason || stripped.length >= original.length) {
      if (reason) report.keptAsIs.push({ file: rel, reason });
      stripped = original;
    } else await writeFile(file, stripped);
    const before = Buffer.byteLength(original); const after = Buffer.byteLength(stripped);
    report.files.push({ file: rel, before, after });
    report.before += before; report.after += after;
  });
  report.files.sort((x, y) => x.file.localeCompare(y.file));
  const app = path.join(out, 'app');
  if ((await stat(path.join(app, 'sw.js')).catch(() => null))?.isFile()) report.version = await stampVersion(app);
  return report;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const out = path.resolve(process.argv[2] || path.join(ROOT, 'dist'));
  const started = Date.now();
  const r = await buildDist({ out });
  const kB = (n) => (n / 1000).toFixed(1) + ' kB';
  console.log(`build-dist: ${r.files.length} JS/CSS files, ${kB(r.before)} -> ${kB(r.after)} (saved ${kB(r.before - r.after)}) in ${((Date.now() - started) / 1000).toFixed(1)} s, into ${path.relative(ROOT, out) || out}`);
  if (r.version) console.log(`build-dist: offline cache ${r.version} (from the shipped precached files)`);
  for (const k of r.keptAsIs) console.log(`::warning::build-dist kept ${k.file} as it is: ${k.reason}`);
}

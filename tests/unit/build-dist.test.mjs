// Deploy copy without comments (cold-start gate, panel call 16 Dec 2026): scripts/build-dist.mjs copies
// web/ and takes comments, indentation and blank lines out of every shipped JavaScript and CSS file.
// Checked here: the tricky cases (strings, templates, regular expressions, line breaks that end a
// statement, CSS comments between two pieces) come out right; the build of the whole repo ships every
// file, every JavaScript file still parses in the same mode with the same code tokens, nothing falls
// back to the original, and the copy is smaller; its offline cache is named after the precached
// files it ships. The source files under web/ are not changed.
// Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { stripJs, stripCss, jsCode, parseMode, buildDist, precacheList, cacheDigest } from '../../scripts/build-dist.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

test('stripJs keeps strings, templates and regular expressions, and every line break between two pieces of code', () => {
  const src = [
    '// a comment',
    'const a = "// not a comment"; // gone',
    "const b = '/* not a comment */';",
    'const t = `line one // kept',
    '  /* kept */ ${ a /* gone */ + `inner ${b}` } end`;',
    'const r = /\\/\\/[/*]x/g.test(a) ? 1 / 2 : a / 2; /* gone */',
    'function f() {',
    '    return /* gone */ /=*x/.source',
    '}',
    'let x = a',
    '/* a comment over',
    '   two lines */ ++b',
    'const y = a /**/ - /**/ -b;',
    'const z = (a) / 2 / (b);',
    'if (a) { x = 1 } /re\\//.test(a);',
    '',
    '',
    '  export { a };',
  ].join('\n');
  const out = stripJs(src);
  assert.equal(out, [
    'const a = "// not a comment";',
    "const b = '/* not a comment */';",
    'const t = `line one // kept',
    '  /* kept */ ${ a + `inner ${b}` } end`;',
    'const r = /\\/\\/[/*]x/g.test(a) ? 1 / 2 : a / 2;',
    'function f() {',
    'return /=*x/.source',
    '}',
    'let x = a',
    '++b',
    'const y = a - -b;',
    'const z = (a) / 2 / (b);',
    'if (a) { x = 1 } /re\\//.test(a);',
    'export { a };',
    '',
  ].join('\n'));
  assert.deepEqual(jsCode(out), jsCode(src));
});

test('stripJs keeps licence comments and source map lines', () => {
  assert.equal(stripJs('/*! keep */\n/* @license MIT */\n// drop\nx()\n//# sourceMappingURL=x.map\n'), '/*! keep */\n/* @license MIT */\nx()\n//# sourceMappingURL=x.map\n');
});

test('stripCss drops comments without joining two pieces, and keeps strings and url()', () => {
  const src = '/* head */\n.a/* between */.b { color: red; }\n.c  .d {\n  margin: 1px/**/2px; /* tail */\n  content: "/* in a string */";\n  background: url(img/x.svg#a/*b*/);\n}\n\n\n';
  assert.equal(stripCss(src), '.a/**/.b { color: red; }\n.c .d {\nmargin: 1px/**/2px;\ncontent: "/* in a string */";\nbackground: url(img/x.svg#a/*b*/);\n}\n');
});

test('the deploy copy of the repo: every file shipped, every JavaScript file parses as before with the same code, smaller, sources untouched', { timeout: 300000 }, async () => {
  const out = await mkdtemp(path.join(os.tmpdir(), 'ospeli-dist-'));
  const dist = path.join(out, 'dist');
  try {
    const sw = await readFile(path.join(ROOT, 'web/app/sw.js'), 'utf8');
    const report = await buildDist({ src: path.join(ROOT, 'web'), out: dist });
    assert.deepEqual(report.keptAsIs, [], 'no file had to be shipped as it is');
    assert.ok(report.files.length > 100, `JavaScript and CSS files built: ${report.files.length}`);
    const saved = report.before - report.after;
    assert.ok(saved > 0.15 * report.before, `saved ${saved} of ${report.before} bytes`);
    assert.equal(await readFile(path.join(ROOT, 'web/app/sw.js'), 'utf8'), sw, 'the source is not changed');

    // Every file of web/ is in the copy.
    const list = async (dir, base = dir) => (await Promise.all((await readdir(dir, { withFileTypes: true }))
      .map((e) => e.isDirectory() ? list(path.join(dir, e.name), base) : [path.relative(base, path.join(dir, e.name))]))).flat().sort();
    assert.deepEqual(await list(dist), await list(path.join(ROOT, 'web')));

    // Checked again here, apart from the build's own check: same parse mode, same code tokens, smaller or equal.
    for (const { file } of report.files) {
      const before = await readFile(path.join(ROOT, 'web', file), 'utf8');
      let after = await readFile(path.join(dist, file), 'utf8');
      // app/sw.js: the copy's VERSION is its own (the shipped files' digest); compare the rest.
      if (file === 'app/sw.js') after = after.replace(/const VERSION = '[^']+'/, `const VERSION = '${sw.match(/const VERSION = '([^']+)'/)[1]}'`);
      assert.ok(after.length <= before.length, `${file} is not larger`);
      if (file.endsWith('.css')) continue;
      assert.deepEqual(jsCode(after), jsCode(before), `${file}: same code tokens`);
      const mode = await parseMode(before);
      assert.ok(mode, `${file} parses`);
      assert.equal(await parseMode(after), mode, `${file} parses as a ${mode} after the strip`);
    }
    // The copy's offline cache is named after the precached files it ships (cache-at-deploy.test.mjs),
    // and its precache list is read the same way as the source's.
    const shipped = await readFile(path.join(dist, 'app/sw.js'), 'utf8');
    const files = precacheList(shipped);
    assert.deepEqual(files, precacheList(sw));
    assert.equal(shipped.match(/const VERSION = '([^']+)'/)[1], `ospeli-app-${await cacheDigest(path.join(dist, 'app'), files)}`);
    assert.equal(report.version, shipped.match(/const VERSION = '([^']+)'/)[1]);
    console.log(`# deploy copy: ${report.files.length} files, ${report.before} -> ${report.after} bytes (saved ${saved})`);
  } finally {
    await rm(out, { recursive: true, force: true });
  }
});

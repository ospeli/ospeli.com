// Supply chain (docs/SECURITY.md rows S1, S2): the app and the site server use no packages, and
// each test tool is pinned to one exact version, the same one in package.json, the lock file and
// the pipeline. A range ("^4.14.1") lets a newer release of a tool run in our tests unread.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';

const read = (p) => readFile(new URL(`../../${p}`, import.meta.url), 'utf8');
const EXACT = /^\d+\.\d+\.\d+$/;

test('no runtime packages; every test tool in package.json is one exact version, and the lock file agrees', async () => {
  const pkg = JSON.parse(await read('package.json'));
  const lock = JSON.parse(await read('package-lock.json'));
  assert.deepEqual(pkg.dependencies ?? {}, {}, 'the app and the site server use Node and the browser only');
  for (const [name, version] of Object.entries(pkg.devDependencies ?? {})) {
    assert.match(version, EXACT, `${name} is pinned to an exact version, not a range (${version})`);
    assert.equal(lock.packages[''].devDependencies[name], version, `${name}: the lock file asks for the same version`);
    assert.equal(lock.packages[`node_modules/${name}`].version, version, `${name}: the lock file holds that version`);
    assert.match(lock.packages[`node_modules/${name}`].integrity, /^sha512-/, `${name}: the lock file holds its checksum`);
  }
});

test('the pipeline installs each tool at an exact version, the one package.json names', async () => {
  const pkg = JSON.parse(await read('package.json'));
  const yml = await read('.github/workflows/nightly.yml');
  const installs = [...yml.matchAll(/npm install[^\n]*/g)].map((m) => m[0]);
  assert.ok(installs.length > 0, 'the pipeline installs its test tools');
  for (const line of installs) {
    for (const spec of line.split(/\s+/).filter((w) => !w.startsWith('-') && w !== 'npm' && w !== 'install')) {
      const at = spec.lastIndexOf('@');
      assert.ok(at > 0, `"${spec}" names a version`);
      const [name, version] = [spec.slice(0, at), spec.slice(at + 1)];
      assert.match(version, EXACT, `${name} is installed at an exact version (${version})`);
      if (pkg.devDependencies?.[name]) assert.equal(version, pkg.devDependencies[name], `${name}: the pipeline and package.json agree`);
    }
  }
});

// ospeli/ospeli#472 item 5: agents.md named only Example General Hospital and gave one call, on
// ward-a1, but a first open loads Example Polyclinic, which has no wards. The guide must name both
// examples, say which one a new visit loads, and give a call that fits the polyclinic. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const md = readFileSync(new URL('../../web/agents.md', import.meta.url), 'utf8');
const commands = JSON.parse(readFileSync(new URL('../../web/app/api/commands.json', import.meta.url), 'utf8')).commands;

test('#472 item 5: agents.md names both examples and which one a new visit loads', () => {
  const intro = md.split('\n').find((l) => /public demo at https:\/\/ospeli\.com\/app\//.test(l)) || '';
  assert.match(intro, /Example Polyclinic/, 'names the polyclinic');
  assert.match(intro, /Example General Hospital/, 'names the hospital');
  assert.match(intro, /new visit[^.]*Example Polyclinic|Example Polyclinic[^.]*new visit/i, 'says which one a new visit loads');
});

test('#472 item 5: the call examples include one that fits Example Polyclinic, and ward-a1 is marked as the hospital\'s', () => {
  const block = md.match(/```js\n([\s\S]*?)```/)[1];
  const calls = [...block.matchAll(/window\.ospeli\.run\('([a-z_]+)'/g)].map((m) => m[1]);
  // 13 Dec (Critic re-test 12 Dec): the clinic call given here was refused (`agents-off`) for every listed agent
  // at the polyclinic. The polyclinic lines now give reads that run there; e2e agents-md-polyclinic-472 runs them.
  assert.ok(block.split('\n').some((l) => /Example Polyclinic/.test(l) && /window\.ospeli\.run\(/.test(l)), `a call marked Example Polyclinic: ${calls}`);
  for (const c of calls) assert.ok(commands.some((x) => x.name === c), `${c} is a real command`);
  for (const line of block.split('\n').filter((l) => /ward-a1/.test(l))) assert.match(line, /Example General Hospital/, `ward-a1 line says where it works: ${line}`);
});

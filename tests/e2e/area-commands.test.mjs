// Issue #45: no public page names an assistant command that does not exist. Until 25 Dec 2026 the area
// pages of modules in the app listed the app's commands in a table; the 30 reviews asked for it to go,
// since the pages are for staff. The rule is now simpler: no module page names a command at all, and
// the agent files still lead to every one (agents.md, commands.json; checked below and in check.py).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (p) => readFileSync(new URL(`../../web/${p}`, import.meta.url), 'utf8');
const spec = JSON.parse(read('app/api/commands.json')).commands;

test('no module page and no line of areas.json names an assistant command (issue #45)', () => {
  const index = read('areas/areas.json');
  assert.ok(!/ospeli_[a-z_]+/.test(index), 'areas.json holds no command names');
  for (const slug of ['', ...JSON.parse(index).map((a) => `${a.slug}/`)]) assert.doesNotMatch(read(`areas/${slug}index.html`), /\bospeli_[a-z_]+\b/, slug);
});

test('an assistant builder still gets from the site to every command (issue #45)', () => {
  assert.match(read('index.html'), /<link rel="alternate" type="text\/plain" href="llms\.txt"/);
  assert.match(read('llms.txt'), /https:\/\/ospeli\.com\/agents\.md/);
  for (const f of ['llms.txt', 'agents.md']) assert.match(read(f), /app\/api\/commands\.json/, f);
  assert.ok(spec.length > 50 && spec.every((c) => c.name && c.summary && c.input && c.example), 'each with a summary, its inputs and an example');
});

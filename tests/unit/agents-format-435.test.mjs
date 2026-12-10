// ospeli/ospeli#435 item 4: agents.md said "most [list reads] take format: \"short\"", but 19 of the 41
// list reads refuse it. The guide must say only what the registry shows: no "most" unless nearly
// every list read takes it, and it says how to tell (each command's schema) and what a refusal says.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const guide = readFileSync(new URL('../../web/agents.md', import.meta.url), 'utf8');
const reg = JSON.parse(readFileSync(new URL('../../web/app/api/commands.json', import.meta.url), 'utf8'));
const cmds = Array.isArray(reg) ? reg : reg.commands;
const props = (c) => (c.input || c.inputSchema || {}).properties || {};

test('#435: agents.md says of format: "short" only what the registry shows', () => {
  const lists = cmds.filter((c) => c.kind === 'read' && 'limit' in props(c));
  const share = lists.filter((c) => 'format' in props(c)).length / lists.length;
  const line = guide.split('\n').find((l) => /List reads take a `limit`/.test(l));
  assert.ok(line, 'the list-reads line is there');
  if (share < 0.9) assert.doesNotMatch(line, /\bmost take `format/, `only ${Math.round(share * 100)}% of list reads take format`);
  assert.match(line, /schema/, 'says where to see whether a read takes it');
  assert.match(line, /invalid-input/, 'says what a read that does not take it answers');
});

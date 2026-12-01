// ospeli/ospeli#210 item 8 (Expert panel, 29 Nov): cleaning and transport have no written mapping.
// A transport or cleaning job is a FHIR Task; a cleaning audit by eye has no good fit and none is
// forced. The note is marked for a person to check and lives in docs/modules/, not under web/
// (#207 rule). Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { KINDS } from '../../web/app/modules/support/logic.js';

const f = new URL('../../docs/modules/support.md', import.meta.url);

test('#210 item 8: the cleaning and transport note exists outside web/ and waits for a person to check it', () => {
  assert.ok(existsSync(f), 'docs/modules/support.md exists');
  const t = readFileSync(f, 'utf8');
  assert.match(t, /to be checked by a person before publishing/i);
  assert.match(t, /planned, not built/i);
});

test('#210 item 8: a transport or cleaning job maps to Task; the audit is given no mapping', () => {
  const t = readFileSync(f, 'utf8');
  for (const k of KINDS) assert.ok(t.toLowerCase().includes(k.name.toLowerCase().split(' ')[0]), `the note names the ${k.name} job`);
  assert.match(t, /transport job[^\n]*\|[^\n]*`Task`/i);
  assert.match(t, /audit[^\n]*\|[^\n]*none/i);
  assert.match(t, /never a person/i);
  assert.doesNotMatch(t, /\bis mapped\b|\bfully mapped\b/i);
});

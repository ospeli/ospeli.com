// ospeli/ospeli#161, A5 Diagnostics (Domain lead): "Received" starts at the tap at specimen
// reception, not at registration in a laboratory system. A site comparing the turnaround with its
// laboratory system's figures should be told they differ, in the definition the app and the public
// area page share. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { KPIS } from '../../web/app/modules/diagnostics/commands.js';

const AREAS = JSON.parse(readFileSync(new URL('../../web/areas/areas.json', import.meta.url), 'utf8'));
const tat = KPIS.find((k) => k.id === 'lab-turnaround');

test('#161: the turnaround definition says received is the reception tap, not registration in a laboratory system, so its figures can differ', () => {
  assert.match(tat.definition, /Received is the tap at specimen reception/);
  assert.match(tat.definition, /not registration in a laboratory system/);
  assert.match(tat.definition, /can differ from that system's figures/);
});

test('#161: the public area page carries the same turnaround definition', () => {
  const pages = AREAS.flatMap((a) => a.kpis).filter((k) => k.name === tat.name);
  assert.ok(pages.length, 'the turnaround is named on an area page');
  for (const k of pages) assert.equal(k.definition, tat.definition);
});

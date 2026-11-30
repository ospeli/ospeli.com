// Security and audit, 30 Nov (night 9), hardening plan item 2: a locked export is only as good as
// the way back in. A site that locks a copy and loses the passphrase has locked itself out, and
// finds out on the day it needs the copy. After a locked export the Data page offers a recovery
// sheet to print: which file, when it was made, how to open it, and a line to write the passphrase
// on by hand. Ospeli never prints or keeps the passphrase, so the sheet is built from the file's
// name, time and trail mark only. Synthetic data only.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recoverySheet } from '../../web/app/modules/data.js';

const made = { fileName: 'ospeli-export-2026-11-30.ospeli-locked', madeAt: '2026-11-30T09:40:00.000Z', mark: '412 3f9a-77c0-12ab-90de-5c11' };

test('the recovery sheet names the file, when it was made and its trail mark, and says how to open it', () => {
  const s = recoverySheet(made);
  assert.match(s.title, /Recovery sheet/);
  const facts = s.facts.map((f) => `${f.label}: ${f.value}`).join('\n');
  assert.match(facts, /File: ospeli-export-2026-11-30\.ospeli-locked/);
  assert.match(facts, /Made: .*2026/);
  assert.match(facts, /Trail mark when it was made: 412 3f9a-77c0-12ab-90de-5c11/);
  assert.match(facts, /Checked: .*opened with the passphrase/);
  assert.ok(s.steps.length >= 3 && /Import/.test(s.steps.join(' ')) && /passphrase/.test(s.steps.join(' ')));
  assert.match(s.steps.join(' '), /replaces the data on that device/);
});

test('the passphrase is a line to write by hand: the sheet has no way to carry it', () => {
  const secret = 'made-at-test-time four unrelated words';
  // Whatever else is handed in, only the three known fields are read.
  const s = recoverySheet({ ...made, passphrase: secret, pass: secret, note: secret });
  assert.ok(!JSON.stringify(s).includes(secret));
  assert.deepEqual(s.write.map((w) => w.label), ['Passphrase', 'Where the file is kept']);
  assert.match(s.write[0].note, /by hand.*does not print it or keep it/i);
});

test('the sheet says what it cannot do, in plain words', () => {
  const s = recoverySheet(made);
  const words = s.warnings.join(' ');
  assert.match(words, /not with the file/);
  assert.match(words, /Anyone who has both can read the data/);
  assert.match(words, /If the passphrase is lost, nobody can open the file, and Ospeli cannot reset it/);
  for (const w of [s.title, ...s.steps, ...s.warnings]) assert.doesNotMatch(w, /\b(secure|encrypted|compliant|guarantee)/i, 'no claim beyond what is built');
});

test('text in the wrong shape is not printed: a file name or mark that is not Ospeli\'s own is left out', () => {
  const s = recoverySheet({ fileName: '<img src=x onerror=alert(1)>.ospeli-locked', madeAt: 'yesterday, ask Dr K Patel', mark: 'call 555 0100' });
  const all = JSON.stringify(s);
  assert.ok(!all.includes('<img') && !all.includes('Patel') && !all.includes('555'));
  assert.equal(s.facts.find((f) => f.label === 'File').value, 'the locked export file');
  assert.equal(s.facts.some((f) => /Trail mark/.test(f.label)), false);
});

test('with no trail mark (an empty trail) the sheet leaves the mark out', () => {
  const s = recoverySheet({ ...made, mark: null });
  assert.equal(s.facts.some((f) => /Trail mark/.test(f.label)), false);
});

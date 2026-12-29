// Reliability of the Friday combine (reliability lane 1, 28 Dec): a weekly file that arrives cut short (a
// chat app or a USB stick that stopped part way), a weekly file from a newer Ospeli, and a phone whose
// storage refuses to save part way through adding a file (storage full, or the page reloaded part way).
// In every case the combine answers in words (it never throws), and adding the same file again once the
// phone can save puts in every walk and every clinic tap exactly once, with the audit trail still whole.
// Synthetic phones on clocks moved by hand; patient codes only; the own set-up's made-up site names.
process.env.TZ = 'UTC';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Core } from '../../web/app/core/core.js';
import { MemoryAdapter } from '../../web/app/core/db.js';
import { runCommand } from '../../web/app/core/commands.js';
import { ownDefaults, writeOwnSetup } from '../../web/app/core/own-setup.js';
import { weekFileFrom, addWeekFile, WEEK_REFUSED, WEEK_FILES_KEY } from '../../web/app/core/week-pool.js';

const DAY = '2026-11-10'; // a Tuesday
const T = (hhmm) => `${DAY}T${hhmm}:00.000Z`;
const lead = { type: 'human', role: 'outpatient-manager' };

// Storage that can refuse writes, as a full phone does (QuotaExceededError): `refuse` is null (saves
// everything), true (refuses every write) or a set of store names.
class Refusing extends MemoryAdapter {
  constructor() { super(); this.refuse = null; }
  _no(store) {
    if (this.refuse === true || this.refuse?.has(store)) {
      // `bare`: no message of its own, as a browser's QuotaExceededError on an aborted save may come.
      const e = new Error(this.bare ? '' : (this.message ?? 'The quota has been exceeded.'));
      e.name = this.errName ?? 'QuotaExceededError';
      throw e;
    }
  }
  async put(store, record, opts) { this._no(store); return super.put(store, record, opts); }
  async update(store, key, change) { this._no(store); return super.update(store, key, change); }
  async addMany(store, records, opts) { this._no(store); return super.addMany(store, records, opts); }
  async replaceAll(sets, meta) { for (const s of [...Object.keys(sets), 'meta']) this._no(s); return super.replaceAll(sets, meta); }
}

// A phone set up the same way (Main site and Second site), on its own clock. `reopen()` is a reload:
// the same storage opened again by a fresh core.
async function phone(start = '07:00') {
  let t = Date.parse(T(start));
  const adapter = new Refusing();
  const clock = () => new Date(t);
  const p = { adapter, core: await Core.open({ adapter, clock }) };
  const as = (role) => (name, input = {}) => runCommand(p.core, name, input, { type: 'human', role });
  await writeOwnSetup(p.core, ownDefaults(), { run: as('outpatient-manager') });
  const at = (hhmm) => { t = Date.parse(T(hhmm)); };
  const session = async () => (await as('clinic-receptionist')('ospeli_clinics_queue', {})).clinics.find((c) => c.service === 'general-medicine' && c.placeId === 'dept-own-1-consulting').sessionId;
  const book = async (slotTime) => {
    const { code } = await as('booking-clerk')('ospeli_codes_open', { kind: 'outpatient-referral', service: 'general-medicine', source: 'walk-in', again: true });
    return (await as('booking-clerk')('ospeli_slots_book', { sessionId: await session(), slotTime, code, slotType: 'new', bookedFrom: 'referral' })).appointmentId;
  };
  const walk = async (hhmm) => {
    at(hhmm);
    const tap = as('ops-manager');
    await tap('ospeli_walks_start', { title: 'Morning clinic visit', guidanceSeen: true, department: 'outpatients' });
    t += 30e3; await tap('ospeli_walks_step_start', { listStep: 1 });
    for (const n of [2, 3]) { t += 90e3; await tap('ospeli_walks_step_start', { listStep: n }); t += 150e3; await tap('ospeli_walks_step_done'); }
    t += 30e3; await tap('ospeli_walks_step_start', { listStep: 8 });
    return (await tap('ospeli_walks_finish', {})).mapId;
  };
  return Object.assign(p, {
    as, at, book, walk,
    save: async () => JSON.stringify((await weekFileFrom(p.core, lead)).file),
    add: (text, opts) => addWeekFile(p.core, text, lead, opts),
    reopen: async () => { p.core.channel?.close?.(); p.core = await Core.open({ adapter, clock }); },
  });
}

// The desk phone: two arrivals tapped, one called in, and one walk.
async function deskPhone() {
  const A = await phone();
  const ids = [await A.book('08:15'), await A.book('08:30')];
  A.at('08:10'); await A.as('clinic-receptionist')('ospeli_slots_step', { appointmentId: ids[0], step: 'arrived' });
  A.at('08:20'); await A.as('clinic-receptionist')('ospeli_slots_step', { appointmentId: ids[1], step: 'arrived' });
  A.at('08:40'); await A.as('clinic-receptionist')('ospeli_slots_step', { appointmentId: ids[0], step: 'called' });
  await A.walk('09:00');
  return A;
}

// What the combining phone holds: its walks by pooled id, its clinic taps by type and subject, the
// files it lists, and whether its audit trail still checks.
async function holds(M) {
  const maps = ((await M.core.getMeta('process-maps', null))?.maps || []).filter((m) => m.walk);
  const walks = maps.flatMap((m) => (m.walks || []).map((w) => w?.id)).filter(Boolean);
  const taps = (await M.core.events()).filter((e) => /^appointment\.(arrived|called)$/.test(e.type)).map((e) => `${e.type} ${e.subject}`);
  return { maps: maps.length, walks: walks.length, uniqueWalks: new Set(walks).size, taps: taps.sort(), files: (await M.core.getMeta(WEEK_FILES_KEY, [])).length, audit: await M.core.verifyAudit() };
}
const snapshot = async (M) => JSON.stringify({ events: await M.core.events(), meta: await M.core.getMeta('process-maps', null), files: await M.core.getMeta(WEEK_FILES_KEY, null) });

test('a weekly file cut short, wherever it stops, is refused whole in plain words (cut short, send it again), never thrown, and changes nothing', async () => {
  const A = await deskPhone();
  const text = await A.save();
  const parts = JSON.parse(text);
  const M = await phone();
  const before = await snapshot(M);
  for (const [what, whole] of [['weekly file', text], ['walks file', JSON.stringify(parts.walks)], ['clinic taps file', JSON.stringify(parts.clinic)]]) {
    for (const keep of [0.02, 0.25, 0.5, 0.9, 0.999]) {
      const cut = whole.slice(0, Math.max(30, Math.floor(whole.length * keep)));
      assert.ok(cut.length < whole.length);
      const r = await M.add(cut);
      assert.equal(r.ok, false, `${what} cut at ${keep}`);
      assert.ok(r.words.startsWith(WEEK_REFUSED), r.words);
      // It is an Ospeli file that did not arrive whole: the person asks for it again, not for another file.
      assert.match(r.words, /cut short/, `${what} cut at ${keep}: ${r.words}`);
      assert.doesNotMatch(r.words, /not an Ospeli/, `${what} cut at ${keep}: ${r.words}`);
    }
  }
  // Not an Ospeli file at all is still said so.
  assert.match((await M.add('{"x":')).words, /This is not an Ospeli weekly file\.$/);
  assert.equal(await snapshot(M), before, 'nothing changed');
  // The whole file still adds.
  const r = await M.add(text);
  assert.equal(r.ok, true, r.words);
});

test('a weekly file from a newer Ospeli, or with a part from a newer Ospeli, is refused with "Update this phone" and changes nothing', async () => {
  const A = await deskPhone();
  const f = JSON.parse(await A.save());
  const M = await phone();
  const before = await snapshot(M);
  for (const [file, why] of [
    [{ ...f, version: f.version + 1 }, /This weekly file is from a newer Ospeli\. Update this phone, then try again\.$/],
    [{ ...f, walks: { ...f.walks, version: f.walks.version + 1 } }, /This walk file is from a newer Ospeli\. Update this phone, then try again\.$/],
    [{ ...f, clinic: { ...f.clinic, version: f.clinic.version + 1 } }, /This clinic taps file is from a newer Ospeli\. Update this phone, then try again\.$/],
    [{ ...f, version: 'two' }, /This weekly file's version cannot be read\.$/]]) {
    const r = await M.add(JSON.stringify(file));
    assert.equal(r.ok, false);
    assert.ok(r.words.startsWith(WEEK_REFUSED), r.words);
    assert.match(r.words, why);
  }
  assert.equal(await snapshot(M), before, 'nothing changed');
});

// Where the storage refuses: every write (a full phone), the trail only, or the event log only (the walks
// are in; the page is reloaded before the clinic taps are). Then the same file again, after a reload.
for (const [name, refuse] of [['every write', true], ['the audit trail', new Set(['audit'])], ['the event log (clinic taps)', new Set(['events'])], ['the settings (walks)', new Set(['meta'])]]) {
  test(`storage refuses ${name} while a weekly file is added: the combine answers in words, never throws; after a reload the same file adds every walk and tap once`, async () => {
    const A = await deskPhone();
    const text = await A.save();
    const M = await phone();
    M.at('12:00');
    M.adapter.refuse = refuse;
    let r;
    await assert.doesNotReject(async () => { r = await M.add(text); }, 'the combine answers, it does not throw');
    assert.equal(r.ok, false, `not ok while the storage refuses: ${r.words}`);
    assert.equal(typeof r.words, 'string');
    assert.ok(r.words.length > 0);
    // A reload once the phone can save again, and the same file again.
    M.adapter.refuse = null;
    await M.reopen();
    const again = await M.add(text);
    assert.equal(again.ok, true, again.words);
    const h = await holds(M);
    assert.equal(h.maps, 1, 'one map');
    assert.equal(h.walks, h.uniqueWalks, 'no walk twice');
    assert.equal(h.walks, 1, 'the one walk');
    assert.deepEqual(h.taps, (await A.core.events()).filter((e) => /^appointment\.(arrived|called)$/.test(e.type)).map((e) => `${e.type} ${e.subject}`).sort(), 'each tap once');
    assert.equal(h.files, 1, 'the file listed once');
    assert.deepEqual(h.audit, { ok: true }, 'the audit trail still checks');
    // And once more: nothing new.
    const third = await M.add(text);
    assert.equal(third.ok, true);
    assert.equal(third.added, 0, third.words);
  });
}

// A browser's refusal may carry no message (a full phone's save aborted with QuotaExceededError): the walks
// and the clinic taps each still say why nothing was added, not only that it was not (run 52396946210).
for (const [name, refuse] of [['every write (the walks first)', true], ['the event log (the clinic taps)', new Set(['events'])]]) {
  test(`storage refuses ${name} with no message of its own: the combine still says this phone is full`, async () => {
    const A = await deskPhone();
    const text = await A.save();
    const M = await phone();
    M.at('12:00');
    M.adapter.refuse = refuse; M.adapter.bare = true;
    const r = await M.add(text);
    assert.equal(r.ok, false, r.words);
    assert.match(r.words, /this phone is full/i, r.words);
  });
}

// Night list 2 item 3: a browser's error is never shown raw. A full phone says "this phone is full"; any
// other refusal one fixed sentence and the error's name only; the whole error goes to console.error.
const RAW = 'Internal error opening backing store for indexedDB.open.';
for (const [name, refuse] of [['every write', true], ['the audit trail', new Set(['audit'])], ['the event log (clinic taps)', new Set(['events'])], ['the settings (walks)', new Set(['meta'])]]) {
  for (const [kind, errName, message, said] of [
    ['full, with a message', 'QuotaExceededError', 'The quota has been exceeded.', /this phone is full/i],
    ['another error', 'UnknownError', RAW, /could not save[^.]*\(UnknownError\)/i]]) {
    test(`night list 2 item 3: storage refuses ${name} (${kind}): the words never hold the browser's message`, async (t) => {
      const A = await deskPhone();
      const text = await A.save();
      const M = await phone();
      M.at('12:00');
      const logged = [];
      t.mock.method(console, 'error', (...a) => { logged.push(a); });
      M.adapter.refuse = refuse; M.adapter.errName = errName; M.adapter.message = message;
      const r = await M.add(text);
      assert.equal(r.ok, false, r.words);
      assert.match(r.words, said, r.words);
      assert.ok(!r.words.includes(message), `no raw message: ${r.words}`);
      assert.ok(logged.some((a) => a.some((x) => x?.name === errName && x?.message === message)), 'the whole error goes to console.error');
    });
  }
}

test('storage refuses while this phone saves its weekly file: the save answers by throwing nothing half-made, and saves once the phone can', async () => {
  const A = await deskPhone();
  A.adapter.refuse = true;
  await assert.rejects(() => weekFileFrom(A.core, lead), /quota/, 'no file is made when its save cannot be recorded');
  A.adapter.refuse = null;
  const f = (await weekFileFrom(A.core, lead)).file;
  assert.equal(f.walks.maps.length, 1);
  assert.ok(f.clinic.events.some((e) => e.type === 'appointment.called'));
  assert.deepEqual(await A.core.verifyAudit(), { ok: true });
});

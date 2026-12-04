// Audit trail as a chain of check codes (foundation section 5.12).
// Each entry stores the hash of the previous entry, so an edit without re-hashing breaks the chain.
// That catches accidental damage. There is no secret key, no signature and no copy kept anywhere
// else, so a history that was re-hashed, shortened or emptied on purpose still passes (issue #79).
// SELF_CHECK_CASES below says exactly that, and a unit test keeps it true.

export const GENESIS = '0'.repeat(64);

// Stable JSON: keys sorted at every level, so the same record always hashes the same.
export function canonical(v) {
  if (Array.isArray(v)) return `[${v.map(canonical).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v).sort().filter((k) => v[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${canonical(v[k])}`).join(',')}}`;
  }
  return JSON.stringify(v);
}

export async function sha256(text) {
  const buf = await globalThis.crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// actorType is "human", "agent" or "system" (issue #17); agent is only on agent entries.
// via says which door the call came through on the site server: "console" (typed at the server
// itself), "api" (over HTTP with an agent key) or "app" (from a device a person connected at the
// console; `device` is then that device's label). The browser app on its own does not set it.
// Undefined keys are left out of the hash, so entries written before this still verify.
const body = (e) => ({ seq: e.seq, at: e.at, actorRole: e.actorRole, actorType: e.actorType, agent: e.agent, via: e.via, device: e.device, action: e.action, target: e.target, detail: e.detail, prev: e.prev });

// The detail is put through JSON first (ospeli/ospeli#225, from #127): what is stored, exported and
// read back is its JSON form, so a Date or an undefined in a list must be hashed in that form too,
// or the entry fails its own check later though nobody changed it. A plain detail hashes as before.
const asStored = (detail) => {
  const text = detail === null || detail === undefined ? undefined : JSON.stringify(detail);
  return text === undefined ? null : JSON.parse(text);
};

export async function makeEntry(prevEntry, { at, actorRole, actorType, agent, via, device, action, target = null, detail = null }) {
  detail = asStored(detail);
  const entry = {
    seq: prevEntry ? prevEntry.seq + 1 : 1,
    at, actorRole, action, target, detail,
    prev: prevEntry ? prevEntry.hash : GENESIS,
  };
  if (actorType === 'agent') { entry.actorType = 'agent'; entry.agent = agent; }
  else if (actorType === 'human' || actorType === 'system') entry.actorType = actorType;
  if (via === 'console' || via === 'api' || via === 'app') entry.via = via;
  if (via === 'app' && typeof device === 'string' && device) entry.device = device;
  entry.hash = await sha256(canonical(body(entry)));
  return entry;
}

// Returns { ok: true } or { ok: false, at: seq, reason }.
export async function verifyChain(entries) {
  let prev = null;
  for (const e of entries) {
    const expectSeq = prev ? prev.seq + 1 : 1;
    if (!e || typeof e !== 'object') return { ok: false, at: expectSeq, reason: 'entry is not an entry' };
    if (e.seq !== expectSeq) return { ok: false, at: e.seq, reason: `expected entry ${expectSeq}` };
    if (e.prev !== (prev ? prev.hash : GENESIS)) return { ok: false, at: e.seq, reason: 'previous hash does not match' };
    if (e.hash !== await sha256(canonical(body(e)))) return { ok: false, at: e.seq, reason: 'entry was changed' };
    prev = e;
  }
  return { ok: true };
}

// What the self-check does and does not catch (issue #79). The Data page and the site server's
// README show this list, and tests/unit/core.test.mjs runs every case against verifyChain.
// `apply` gets a copy of a valid trail and returns the changed trail.
const rehashFrom = async (entries, from) => {
  for (let i = from; i < entries.length; i += 1) {
    const e = entries[i];
    e.seq = i + 1;
    e.prev = i ? entries[i - 1].hash : GENESIS;
    e.hash = await sha256(canonical(body(e)));
  }
  return entries;
};
export const SELF_CHECK_CASES = [
  { id: 'edit', change: 'One entry changed, check codes left alone', caught: true,
    apply: async (t) => { t[2].detail = { changed: true }; return t; } },
  { id: 'edit-rehash', change: 'One entry changed, check codes worked out again from there on', caught: false,
    apply: async (t) => { t[2].detail = { changed: true }; return rehashFrom(t, 2); } },
  { id: 'tail', change: 'Newest entries removed', caught: false,
    apply: async (t) => t.slice(0, -2) },
  { id: 'middle', change: 'A middle entry removed, the rest renumbered and re-coded', caught: false,
    apply: async (t) => { t.splice(2, 1); return rehashFrom(t, 2); } },
  { id: 'empty', change: 'Trail emptied', caught: false,
    apply: async () => [] },
];

// A trail mark (issue #73; docs/SECURITY.md row A2): the newest entry's number and the first 80
// bits of its check code, short enough to write on paper. A person keeps it OFF this device.
// Typed back later, it shows whether entries 1 to N are still the ones that were there: removed
// newest entries and a history rewritten and re-coded both show, which the self-check alone
// cannot. It is not a secret and proves nothing unless a person kept it somewhere else. The site
// server's console prints the same mark for the same trail (`audit`, `backup`).
const MARK_HEX = 20;
const MARK_TYPED = /^\s*(?:audit\s+check\s+)?(\d{1,9})[\s,:]+([0-9a-f]{4}(?:[\s-]?[0-9a-f]{4}){4})\s*$/i;
export const trailMark = (entries) => {
  const last = entries.length ? entries[entries.length - 1] : null;
  return last && typeof last.hash === 'string' && last.hash.length >= MARK_HEX ? `${last.seq} ${last.hash.slice(0, MARK_HEX).match(/.{4}/g).join('-')}` : null;
};
// result: 'unreadable' (not a mark's shape), 'broken' (the self-check fails, so nothing more is
// said), 'removed' (the trail is shorter than the mark), 'changed' (entry N is not the entry the
// mark was taken from) or 'same' (with how many entries were added since).
export async function checkTrailMark(entries, typed) {
  const m = MARK_TYPED.exec(typeof typed === 'string' ? typed.slice(0, 80) : '');
  if (!m || Number(m[1]) < 1) return { result: 'unreadable' };
  const seq = Number(m[1]); const hex = m[2].replace(/[\s-]/g, '').toLowerCase();
  const chain = await verifyChain(entries);
  if (!chain.ok) return { result: 'broken', at: chain.at };
  if (entries.length < seq) return { result: 'removed', seq, entries: entries.length };
  const entry = entries[seq - 1];
  if (entry.seq !== seq || entry.hash.slice(0, MARK_HEX) !== hex) return { result: 'changed', seq };
  return { result: 'same', seq, since: entries.length - seq };
}

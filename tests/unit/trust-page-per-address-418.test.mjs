// ospeli/ospeli#418 item 2: the "set up this device" page caps connections per address, as the main
// server does (#96). One address holding 60 idle connections gets 40; another address still gets the page.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { connect } from 'node:net';
import { request } from 'node:http';
import { startTrustPage } from '../../tools/ospeli-server/trust-page.mjs';

const open = (port, localAddress) => new Promise((ok) => {
  const s = connect({ host: '127.0.0.1', port, localAddress });
  s.once('connect', () => ok(s)); s.once('error', () => ok(null));
});
const closedSoon = (s) => new Promise((ok) => { if (!s || s.destroyed) return ok(true); const t = setTimeout(() => ok(false), 1500); s.once('close', () => { clearTimeout(t); ok(true); }); });
const get = (port, localAddress) => new Promise((ok) => {
  const r = request({ host: '127.0.0.1', port, path: '/', localAddress, agent: false }, (res) => { let b = ''; res.on('data', (d) => { b += d; }); res.on('end', () => ok({ status: res.statusCode, body: b })); });
  r.on('error', (e) => ok({ status: 0, body: String(e) })); r.setTimeout(5000, () => r.destroy(new Error('timed out'))); r.end();
});

test('#418 item 2: 60 connections from one address, the 41st on is closed; another address still gets the page', async () => {
  const page = await startTrustPage({ host: '127.0.0.1', port: 0, ca: 'CA', name: 'Example site', appUrl: 'https://example.invalid/app/', httpsUrl: 'https://example.invalid' });
  const held = [];
  try {
    for (let i = 0; i < 60; i++) held.push(await open(page.port, '127.0.0.1'));
    const closed = await Promise.all(held.map(closedSoon));
    assert.equal(closed.slice(0, 40).filter(Boolean).length, 0, 'the first 40 stay open');
    assert.equal(closed.slice(40).filter(Boolean).length, 20, 'the 41st to 60th are closed');
    const other = await get(page.port, '127.0.0.2');
    assert.equal(other.status, 200);
    assert.match(other.body, /Example site/);
  } finally {
    held.forEach((s) => s?.destroy());
    await page.close();
  }
});

// Issue #92, founder decision of 15 Nov 2026, option B: Ospeli makes the site's own certificate,
// the network link is https, each device is set up once from a small plain-http page, and plain
// http over the network is refused once the certificate exists.
//
// The attacks tried here, each with its refusal:
// - listening on the network: plain http to the https port gets no answer;
// - a copied site-certificate key cannot vouch for an internet name or a public address;
// - the set-up page's door gives out the certificate and the steps, and nothing else: no app, no
//   API, no cookie, no key file, and not under another Host name;
// - the key files cannot be fetched from either door, and only the account running Ospeli reads them;
// - --plain-http stops working once the site has its certificate, and never works on data not
//   marked made-up.
// Keys and certificates here are made at test time and thrown away. None is in the repository.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, statSync, existsSync, writeFileSync, readdirSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { request as httpRequest } from 'node:http';
import { createServer as createNetServer } from 'node:net';
import { request as httpsRequest } from 'node:https';
import { spawnSync } from 'node:child_process';
import { X509Certificate, createPrivateKey } from 'node:crypto';
import { fileURLToPath } from 'node:url';

const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));
const { startServer, StartError } = await import('../../tools/ospeli-server/site-server.mjs');
const { ensureSiteCert, certFolderOf, siteCertExists, addressesFor, isPrivateV4, SiteCertError, SERVER_DAYS } = await import('../../tools/ospeli-server/site-cert.mjs');
const { trustPageHtml } = await import('../../tools/ospeli-server/trust-page.mjs');

const END = '2026-11-08T12:00:00.000Z';
const dir = mkdtempSync(join(tmpdir(), 'ospeli-site-cert-'));
const sites = [];
after(async () => { for (const s of sites) await s.close().catch(() => {}); rmSync(dir, { recursive: true, force: true }); });

// Skipped on a computer without openssl, but never in the pipeline (as server-hardening, #95).
const haveOpenssl = spawnSync('openssl', ['version']).status === 0;
const needsOpenssl = { skip: haveOpenssl || process.env.CI ? false : 'the openssl program is not on this computer' };
// A made-up clinic network: this computer is 192.168.1.20 on it.
const WIFI = { lo: [{ address: '127.0.0.1', family: 'IPv4', internal: true }], wifi: [{ address: '192.168.1.20', family: 'IPv4', internal: false }] };

let n = 0;
const newFile = () => join(dir, `site-${++n}.db`);
async function start(opts = {}) {
  const t = { now: Date.parse(END) };
  const site = await startServer({ file: newFile(), port: 0, end: END, clock: () => new Date(t.now += 1000), ...opts });
  sites.push(site);
  return site;
}
// One raw request to 127.0.0.1 on a port. `ca` makes it https, checked against that authority
// (never "accept anything").
function raw(port, { method = 'GET', path = '/', headers = {}, body = null, ca = null } = {}) {
  return new Promise((done, fail) => {
    const req = (ca ? httpsRequest : httpRequest)({ host: '127.0.0.1', port, path, method, headers, ...(ca ? { ca } : {}) }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => done({ status: res.statusCode, headers: res.headers, text: Buffer.concat(chunks).toString('utf8') }));
    });
    req.on('error', fail);
    req.end(body);
  });
}
const portOf = (url) => Number(new URL(url).port);

test('private network addresses only: the certificate is made for this computer\'s own addresses on the building\'s network', () => {
  for (const ip of ['10.0.0.5', '172.16.4.1', '172.31.255.254', '192.168.1.20', '169.254.10.1', '127.0.0.1']) assert.equal(isPrivateV4(ip), true, ip);
  for (const ip of ['8.8.8.8', '172.32.0.1', '192.169.0.1', '11.0.0.1', '192.0.2.2', 'not-an-address', '::1']) assert.equal(isPrivateV4(ip), false, ip);
  assert.deepEqual(addressesFor('0.0.0.0', WIFI), { ips: ['127.0.0.1', '192.168.1.20'], names: ['localhost'], skipped: [] });
  assert.deepEqual(addressesFor('192.168.1.20', WIFI).ips, ['127.0.0.1', '192.168.1.20']);
  assert.deepEqual(addressesFor('front-desk.local', WIFI).names, ['front-desk.local', 'localhost']);
  // A public address or an internet name is left out and named, never put in the certificate.
  assert.deepEqual(addressesFor('0.0.0.0', { net: [{ address: '8.8.8.8', family: 'IPv4', internal: false }] }), { ips: ['127.0.0.1'], names: ['localhost'], skipped: ['8.8.8.8'] });
  assert.deepEqual(addressesFor('clinic.example.com', WIFI).skipped, ['clinic.example.com']);
});

test('first start makes the site certificate and this computer\'s certificate; later starts keep them', needsOpenssl, () => {
  const dataFile = newFile();
  assert.equal(siteCertExists(dataFile), false);
  const first = ensureSiteCert({ dataFile, interfaces: WIFI });
  assert.equal(first.made, 'new');
  assert.equal(siteCertExists(dataFile), true);
  assert.deepEqual(first.ips, ['127.0.0.1', '192.168.1.20']);
  assert.match(first.name, /^Ospeli site certificate [0-9a-f]{6}$/);
  assert.match(first.fingerprint, /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/);

  const ca = new X509Certificate(first.ca); const cert = new X509Certificate(first.cert);
  assert.equal(ca.ca, true, 'the site certificate is an authority');
  assert.equal(cert.ca, false, 'this computer\'s certificate is not');
  assert.ok(cert.checkIssued(ca) && cert.verify(ca.publicKey), 'signed by the site certificate');
  assert.equal(cert.checkIP('192.168.1.20'), '192.168.1.20');
  assert.equal(cert.checkIP('127.0.0.1'), '127.0.0.1');
  assert.equal(cert.checkHost('localhost'), 'localhost');
  assert.equal(cert.checkIP('192.168.1.21'), undefined, 'no other address');
  assert.deepEqual(cert.keyUsage, ['1.3.6.1.5.5.7.3.1'], 'for answering as a server, nothing else');
  // No browser objects to how long it runs: under the 398 days public sites keep to.
  const days = (Date.parse(cert.validTo) - Date.parse(cert.validFrom)) / 86400000;
  assert.ok(days <= 398 && days >= SERVER_DAYS - 1, `valid for ${days} days`);
  // The limits written into the site certificate itself.
  const text = spawnSync('openssl', ['x509', '-in', join(first.folder, 'site-certificate.crt'), '-noout', '-text'], { encoding: 'utf8' }).stdout;
  assert.match(text, /Basic Constraints: critical\s+CA:TRUE, pathlen:0/);
  assert.match(text, /Name Constraints: critical\s+Permitted:\s+IP:10\.0\.0\.0\/255\.0\.0\.0\s+IP:172\.16\.0\.0\/255\.240\.0\.0\s+IP:192\.168\.0\.0\/255\.255\.0\.0\s+IP:169\.254\.0\.0\/255\.255\.0\.0\s+IP:127\.0\.0\.0\/255\.0\.0\.0\s+DNS:localhost\s+DNS:local\s/);
  assert.match(text, /ecdsa-with-SHA256/);
  // For web servers only, so a system that trusts it does not also accept software or email signed with its key.
  assert.match(text, /Extended Key Usage:\s+TLS Web Server Authentication\s/);
  assert.match(first.thumbprint, /^([0-9A-F]{2}:){19}[0-9A-F]{2}$/, 'the shorter fingerprint Windows shows');

  // Only the account that runs Ospeli can read the keys; no working file is left behind.
  assert.equal(first.folder, certFolderOf(dataFile));
  if (process.platform !== 'win32') {
    assert.equal(statSync(first.folder).mode & 0o777, 0o700);
    for (const f of ['site-certificate.key', 'this-computer.key']) assert.equal(statSync(join(first.folder, f)).mode & 0o777, 0o600, f);
  }
  assert.deepEqual(readdirSync(first.folder).sort(), ['site-certificate.crt', 'site-certificate.key', 'this-computer.crt', 'this-computer.key']);
  for (const pem of [first.ca, first.cert]) assert.ok(!/PRIVATE KEY/.test(pem));

  const again = ensureSiteCert({ dataFile, interfaces: WIFI });
  assert.equal(again.made, 'kept');
  assert.equal(again.fingerprint, first.fingerprint);
  assert.equal(again.cert, first.cert);
});

test('a new address or a certificate near its end: this computer\'s certificate is made again and devices need do nothing; a lost key means a new site certificate', needsOpenssl, () => {
  const dataFile = newFile();
  const first = ensureSiteCert({ dataFile, interfaces: WIFI });
  // The router gave this computer a new address.
  const moved = ensureSiteCert({ dataFile, interfaces: { wifi: [{ address: '192.168.1.77', family: 'IPv4', internal: false }] } });
  assert.equal(moved.made, 'renewed');
  assert.equal(moved.fingerprint, first.fingerprint, 'the site certificate devices trust is the same one');
  assert.equal(new X509Certificate(moved.cert).checkIP('192.168.1.77'), '192.168.1.77');
  assert.ok(new X509Certificate(moved.cert).verify(new X509Certificate(first.ca).publicKey));
  // A year on, less than 30 days before the end.
  const late = ensureSiteCert({ dataFile, interfaces: { wifi: [{ address: '192.168.1.77', family: 'IPv4', internal: false }] }, now: new Date(Date.now() + (SERVER_DAYS - 20) * 86400000) });
  assert.equal(late.made, 'renewed');
  assert.equal(late.fingerprint, first.fingerprint);
  assert.notEqual(late.cert, moved.cert);
  // A certificate whose key does not belong to it is not used: it is made again.
  writeFileSync(join(late.folder, 'this-computer.key'), readFileSync(join(late.folder, 'site-certificate.key')));
  const mended = ensureSiteCert({ dataFile, interfaces: { wifi: [{ address: '192.168.1.77', family: 'IPv4', internal: false }] } });
  assert.equal(mended.made, 'renewed');
  assert.ok(new X509Certificate(mended.cert).checkPrivateKey(createPrivateKey(mended.key)));
  // The site certificate's key is gone: a new site certificate, and the result says so.
  unlinkSync(join(late.folder, 'site-certificate.key'));
  const fresh = ensureSiteCert({ dataFile, interfaces: WIFI });
  assert.equal(fresh.made, 'new');
  assert.notEqual(fresh.fingerprint, first.fingerprint);
  // Without the OpenSSL program nothing is made, and the error says which.
  assert.throws(() => ensureSiteCert({ dataFile: newFile(), interfaces: WIFI, openssl: join(dir, 'no-such-program') }), (err) => err instanceof SiteCertError && err.message === 'no-openssl');
});

test('attack: a copied site-certificate key cannot vouch for an internet name or a public address', needsOpenssl, () => {
  const own = ensureSiteCert({ dataFile: newFile(), interfaces: WIFI });
  const sign = (name, san) => {
    const key = join(dir, `${name}.key`); const csr = join(dir, `${name}.csr`); const crt = join(dir, `${name}.crt`); const ext = join(dir, `${name}.cnf`);
    writeFileSync(ext, `[x]\nbasicConstraints=CA:FALSE\nextendedKeyUsage=serverAuth\nsubjectAltName=${san}\n`);
    assert.equal(spawnSync('openssl', ['req', '-new', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', key, '-out', csr, '-subj', `/CN=${name}`]).status, 0);
    assert.equal(spawnSync('openssl', ['x509', '-req', '-in', csr, '-CA', join(own.folder, 'site-certificate.crt'), '-CAkey', join(own.folder, 'site-certificate.key'), '-set_serial', '0x1234', '-days', '2', '-extfile', ext, '-extensions', 'x', '-out', crt]).status, 0);
    return spawnSync('openssl', ['verify', '-CAfile', join(own.folder, 'site-certificate.crt'), crt], { encoding: 'utf8' });
  };
  for (const [name, san] of [['bank', 'DNS:bank.example'], ['public-address', 'IP:8.8.8.8'], ['look-alike', 'DNS:local.bank.example']]) {
    const out = sign(name, san);
    assert.notEqual(out.status, 0, `${san} is refused`);
    assert.match(out.stdout + out.stderr, /permitted subtree violation/i, san);
  }
  // The same key signing for a computer on the building's network is accepted (the check above is not just "refuse all").
  assert.equal(sign('next-desk', 'IP:192.168.1.30').status, 0);
  assert.equal(sign('named', 'DNS:front-desk.local').status, 0);
  // Nor for email: a certificate it signs for an email address is not accepted for signing mail.
  // (Signing software is shut out by the same line in the site certificate, "web servers only";
  // the systems that check that are Windows and macOS, which these tests do not run.)
  writeFileSync(join(dir, 'mail.cnf'), '[x]\nbasicConstraints=CA:FALSE\nextendedKeyUsage=emailProtection\nsubjectAltName=email:manager@bank.example\n');
  spawnSync('openssl', ['req', '-new', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', join(dir, 'mail.key'), '-out', join(dir, 'mail.csr'), '-subj', '/CN=mail']);
  assert.equal(spawnSync('openssl', ['x509', '-req', '-in', join(dir, 'mail.csr'), '-CA', join(own.folder, 'site-certificate.crt'), '-CAkey', join(own.folder, 'site-certificate.key'), '-set_serial', '0x1237', '-days', '2', '-extfile', join(dir, 'mail.cnf'), '-extensions', 'x', '-out', join(dir, 'mail.crt')]).status, 0);
  const mail = spawnSync('openssl', ['verify', '-purpose', 'smimesign', '-CAfile', join(own.folder, 'site-certificate.crt'), join(dir, 'mail.crt')], { encoding: 'utf8' });
  assert.notEqual(mail.status, 0, 'a mail-signing certificate from the copied key is refused');
  // Its own certificate may not be used to make another authority that browsers would follow.
  const sub = join(dir, 'sub'); const ext = join(dir, 'sub.cnf');
  writeFileSync(ext, '[x]\nbasicConstraints=critical,CA:TRUE\nkeyUsage=critical,keyCertSign\n');
  spawnSync('openssl', ['req', '-new', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', `${sub}.key`, '-out', `${sub}.csr`, '-subj', '/CN=second authority']);
  spawnSync('openssl', ['x509', '-req', '-in', `${sub}.csr`, '-CA', join(own.folder, 'site-certificate.crt'), '-CAkey', join(own.folder, 'site-certificate.key'), '-set_serial', '0x1235', '-days', '2', '-extfile', ext, '-extensions', 'x', '-out', `${sub}.crt`]);
  writeFileSync(join(dir, 'leaf.cnf'), '[x]\nbasicConstraints=CA:FALSE\nsubjectAltName=IP:192.168.1.40\n');
  spawnSync('openssl', ['req', '-new', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', join(dir, 'leaf.key'), '-out', join(dir, 'leaf.csr'), '-subj', '/CN=leaf']);
  spawnSync('openssl', ['x509', '-req', '-in', join(dir, 'leaf.csr'), '-CA', `${sub}.crt`, '-CAkey', `${sub}.key`, '-set_serial', '0x1236', '-days', '2', '-extfile', join(dir, 'leaf.cnf'), '-extensions', 'x', '-out', join(dir, 'leaf.crt')]);
  const chain = spawnSync('openssl', ['verify', '-CAfile', join(own.folder, 'site-certificate.crt'), '-untrusted', `${sub}.crt`, join(dir, 'leaf.crt')], { encoding: 'utf8' });
  assert.notEqual(chain.status, 0);
  assert.match(chain.stdout + chain.stderr, /path length constraint exceeded/i);
});

test('on the network with the site\'s own certificate: https only, and a set-up page that gives out the certificate and nothing else', needsOpenssl, async () => {
  const file = newFile();
  const own = ensureSiteCert({ dataFile: file, interfaces: WIFI });
  const site = await startServer({ file, host: '0.0.0.0', port: 0, trustPort: 0, end: END, tls: own });
  sites.push(site);
  const port = site.port; const trustPort = portOf(site.trustUrl);
  // The addresses handed to people are ones the certificate covers.
  assert.equal(site.shareUrl, `https://192.168.1.20:${port}`);
  assert.equal(site.trustUrl, `http://192.168.1.20:${trustPort}`);
  assert.equal(site.appUrl, `https://192.168.1.20:${port}/app/`);
  assert.deepEqual(site.certificate, { name: own.name, fingerprint: own.fingerprint, validTo: own.validTo, made: 'new' });

  // https, checked against the site certificate, answers.
  const health = await raw(port, { path: '/api/v1/health', ca: own.ca });
  assert.equal(health.status, 200);
  // A caller that was never set up (it trusts only the usual public authorities) does not connect.
  await assert.rejects(new Promise((done, fail) => { httpsRequest({ host: '127.0.0.1', port, path: '/api/v1/health' }, done).on('error', fail).end(); }));
  // Plain http to the https port: no answer at all.
  await assert.rejects(raw(port, { path: '/api/v1/health' }));
  await assert.rejects(raw(port, { path: '/app/' }));

  // The set-up page.
  const page = await raw(trustPort, { path: '/' });
  assert.equal(page.status, 200);
  assert.match(page.headers['content-type'], /^text\/html/);
  assert.equal(page.headers['set-cookie'], undefined, 'no cookie');
  assert.match(page.headers['content-security-policy'], /default-src 'none'/);
  assert.equal(page.headers['x-content-type-options'], 'nosniff');
  assert.ok(page.text.includes(own.name), 'names the certificate');
  // The page never shows the fingerprint: it comes over the link that is not trusted yet, so the
  // person compares their device with the Ospeli window, not with this page.
  assert.ok(!page.text.includes(own.fingerprint.split(':').slice(0, 4).join(' ')) && !page.text.includes(own.fingerprint.slice(0, 11)), 'no fingerprint on the page');
  assert.ok(page.text.includes(`href="https://192.168.1.20:${port}/app/"`), 'step 3 opens the app over https');
  assert.ok(!/<script/i.test(page.text), 'no script');
  assert.ok(!/Example General Hospital|osk_|ospeli_device/.test(page.text), 'nothing about the site, no key, no cookie name');
  // The certificate it hands out is the site certificate: public, the one the server's own was signed by.
  const crt = await raw(trustPort, { path: '/ospeli-site.crt' });
  assert.equal(crt.status, 200);
  assert.equal(crt.headers['content-type'], 'application/x-x509-ca-cert');
  assert.equal(crt.text, own.ca);
  assert.ok(!/PRIVATE KEY/.test(crt.text));
  assert.equal(new X509Certificate(crt.text).fingerprint256, own.fingerprint);
  const withIt = await raw(port, { path: '/api/v1/health', ca: crt.text });
  assert.equal(withIt.status, 200, 'a device that trusts the downloaded certificate reaches Ospeli');

  // Attack: the plain-http door answers nothing else. Not the app, not the API, not with a cookie or a key.
  for (const path of ['/app/', '/app/index.html', '/app/app.js', '/api/v1/health', '/api/v1/session', '/api/v1/sync', '/api/v1/commands', '/api/v1/whoami', '/brand/ospeli_symbol_color.svg', '/favicon.svg',
    '/site-certificate.key', '/this-computer.key', '/ospeli-site.key', '/ospeli-site.crt/../site-certificate.key', '/%2e%2e/site-certificate.key', `/..%2f${encodeURIComponent(own.folder)}/site-certificate.key`, '/ospeli-site.crt.key']) {
    const r = await raw(trustPort, { path, headers: { Cookie: 'ospeli_device=osd_made_up', Authorization: 'Bearer osk_00000000_made-up' } });
    assert.equal(r.status, 404, path);
    assert.match(r.headers['content-type'], /^text\/plain/, path);
    assert.ok(!/PRIVATE KEY|"ok"|<html/i.test(r.text), path);
    assert.equal(r.headers['set-cookie'], undefined, path);
  }
  for (const method of ['POST', 'PUT', 'DELETE', 'OPTIONS']) {
    const r = await raw(trustPort, { method, path: '/api/v1/devices/pair', headers: { 'Content-Type': 'application/json', Origin: site.trustUrl }, body: method === 'POST' ? '{"code":"AAAA-BBBB"}' : null });
    assert.equal(r.status, 405, method);
    assert.equal(r.headers['access-control-allow-origin'], undefined, method);
  }
  // Called by a name it was not started under (a look-alike link): refused.
  const other = await raw(trustPort, { path: '/', headers: { Host: 'ospeli.other-site.example' } });
  assert.equal(other.status, 403);
  // The key files cannot be fetched from the https door either.
  for (const path of ['/site-certificate.key', '/app/../site-certificate.key', '/app/%2e%2e/%2e%2e/tools/ospeli-server/data/site.db.certificate/site-certificate.key', '/site.db.certificate/site-certificate.key']) {
    const r = await raw(port, { path, ca: own.ca });
    assert.ok([302, 400, 404].includes(r.status), `${path}: ${r.status}`);
    assert.ok(!/PRIVATE KEY/.test(r.text), path);
  }

  // A device's cookie is marked Secure, so its browser never sends it over plain http.
  for (const line of ['add device', 'front desk tablet']) await site.consoleLine(line);
  const words = await site.consoleLine('2');
  const code = /^ {4}([A-Z0-9]{4}-[A-Z0-9]{4})$/m.exec(words)[1];
  const paired = await raw(port, { method: 'POST', path: '/api/v1/devices/pair', ca: own.ca, headers: { 'Content-Type': 'application/json', Origin: `https://127.0.0.1:${port}`, Host: `127.0.0.1:${port}` }, body: JSON.stringify({ code }) });
  assert.equal(paired.status, 200, paired.text);
  assert.match(String(paired.headers['set-cookie']), /; Secure/);

  // What the window tells the person: the set-up step comes before the app, once per device.
  assert.match(words, new RegExp(`2\\. The first time on this device only: open a browser, go to http://192\\.168\\.1\\.20:${trustPort} and follow it to the end\\.\\n {2}3\\. Go to: https://192\\.168\\.1\\.20:${port}/app/\\n {2}4\\. Type the code\\.\\nGive the code once the device has been set up\\.`));
  assert.ok(!/not encrypted/.test(words));
  const banner = await site.banner();
  // The set-up address comes first, on its own line: it is the one a new phone needs first.
  assert.ok(banner.includes(`New phone or laptop? First open this on it (once, about 2 minutes):\n    ${site.trustUrl}\n  Type it exactly, with http:// at the front.\nAfter that, Ospeli is at: ${site.shareUrl}\n`));
  assert.ok(!/Address for other computers here/.test(banner));
  assert.match(banner, /The link is encrypted with this site's own certificate, made just now\./);
  assert.match(banner, /Devices set up before today, if any, must be set up again\./);
  assert.ok(!/unencrypted|certificate you gave/.test(banner));
  const told = await site.consoleLine('certificate');
  assert.ok(told.includes(own.name));
  assert.ok(told.includes(own.fingerprint.split(':').slice(0, 8).join(' ')) && told.includes(own.fingerprint.split(':').slice(24).join(' ')), 'the whole fingerprint, in rows');
  assert.ok(told.includes(own.thumbprint.split(':').slice(0, 8).join(' ')) && /Windows calls it Thumbprint/.test(told), 'and the shorter one Windows shows');
  assert.match(told, /If a device shows a different one, do not install it on that device/);
  assert.ok(told.includes(own.folder) && /not in any backup/.test(told));
  assert.match(await site.consoleLine('help'), /certificate {10}this site's certificate/);

  // The next start keeps the certificate and drops the "made just now" words.
  await site.close();
  const kept = ensureSiteCert({ dataFile: file, interfaces: WIFI });
  assert.equal(kept.made, 'kept');
  const second = await startServer({ file, host: '0.0.0.0', port: 0, trustPort: 0, end: END, tls: kept });
  sites.push(second);
  const banner2 = await second.banner();
  assert.match(banner2, /The link is encrypted with this site's own certificate\./);
  assert.ok(!/made just now|must be set up again/.test(banner2));
});

test('once the site has its certificate, plain http over the network is refused; on this computer only nothing changes', needsOpenssl, async () => {
  const file = newFile();
  ensureSiteCert({ dataFile: file, interfaces: WIFI });
  await assert.rejects(startServer({ file, host: '0.0.0.0', port: 0, end: END }), (err) => err instanceof StartError && /has its own certificate/.test(err.message) && /without --plain-http/.test(err.message));
  await assert.rejects(startServer({ file, host: '192.168.1.20', port: 0, end: END }), StartError);
  // This computer only: http as before, no set-up page, no certificate words.
  const local = await startServer({ file, port: 0, end: END });
  sites.push(local);
  assert.match(local.url, /^http:\/\/127\.0\.0\.1:/);
  assert.equal(local.trustUrl, null);
  assert.equal(local.certificate, null);
  assert.match(await local.consoleLine('certificate'), /has not made a certificate/);
  await local.close();
  // The command line says the same, and starts nothing.
  const entry = fileURLToPath(new URL('../../tools/ospeli-server/server.mjs', import.meta.url));
  const out = spawnSync(process.execPath, [entry, '--host', '0.0.0.0', '--plain-http', '--port', '18792', '--no-console', '--data', file], { encoding: 'utf8', timeout: 20000 });
  assert.equal(out.status, 1);
  assert.match(out.stderr, /This site has its own certificate, so Ospeli does not answer other computers over an unencrypted link\.\nStart it again without --plain-http\./);
});

test('a site with no certificate yet: --plain-http still gives the old unencrypted link, with its warning, for made-up data only', async () => {
  const site = await start({ host: '0.0.0.0' });
  assert.match(site.shareUrl, /^http:/);
  assert.equal(site.trustUrl, null);
  assert.match(await site.banner(), /Warning: keys and device links travel unencrypted on your network\. Use this only on a network you trust, with made-up data\./);
  // Data that is not marked made-up never goes over an unencrypted network link.
  const file = site.file;
  await site.core.setMeta('synthetic', false);
  await site.close();
  await assert.rejects(startServer({ file, host: '0.0.0.0', port: 0, end: END }), (err) => err instanceof StartError && /not marked as made-up/.test(err.message));
  // The refusal left the data file free: it opens again on this computer only.
  const local = await startServer({ file, port: 0, end: END });
  sites.push(local);
  assert.match(local.url, /^http:\/\/127\.0\.0\.1:/);
});

test('the command line: --host makes the certificate and answers over https; without the OpenSSL program it says what to do and starts nothing', needsOpenssl, async () => {
  const entry = fileURLToPath(new URL('../../tools/ospeli-server/server.mjs', import.meta.url));
  // No OpenSSL on the path: plain words, exit 1, no certificate folder, no data file.
  const bare = join(dir, 'cli-bare.db');
  const none = spawnSync(process.execPath, [entry, '--host', '0.0.0.0', '--port', '18792', '--no-console', '--data', bare], { encoding: 'utf8', timeout: 20000, env: { ...process.env, PATH: join(dir, 'empty-path') } });
  assert.equal(none.status, 1);
  assert.match(none.stderr, /Ospeli could not make this site's certificate: the OpenSSL program is not on this computer\./);
  assert.match(none.stderr, /Ask whoever looks after this computer to install OpenSSL, then start Ospeli again\. Nothing was started\./);
  assert.match(none.stderr, /--tls-cert FILE --tls-key FILE/);
  assert.match(none.stderr, /For a first look with made-up data only, on a network you trust, with no encryption, add: --plain-http/);
  assert.equal(existsSync(bare), false, 'nothing was started');
  assert.equal(siteCertExists(bare), false);
  // With it: the window says https and where a device is set up; the files are there.
  const file = join(dir, 'cli.db');
  const { spawn } = await import('node:child_process');
  // Two ports nothing is using just now (the command line takes real port numbers only).
  const freePort = () => new Promise((done) => { const s = createNetServer().listen(0, '127.0.0.1', () => { const p = s.address().port; s.close(() => done(p)); }); });
  const [p1, p2] = [await freePort(), await freePort()];
  const child = spawn(process.execPath, [entry, '--host', '0.0.0.0', '--port', String(p1), '--trust-port', String(p2), '--no-console', '--data', file], { stdio: ['ignore', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (c) => { out += c; });
  child.stderr.on('data', (c) => { out += c; });
  try {
    const t0 = Date.now();
    while (!/To turn Ospeli off/.test(out) && Date.now() - t0 < 30000) await new Promise((r) => setTimeout(r, 100));
    assert.match(out, /New phone or laptop\? First open this on it \(once, about 2 minutes\):\n {4}http:\/\//);
    assert.match(out, /After that, Ospeli is at: https:\/\//);
    assert.match(out, /The link is encrypted with this site's own certificate, made just now\./);
    assert.ok(!/travel unencrypted/.test(out));
    assert.equal(siteCertExists(file), true);
    // It really answers over https on this computer, checked against its own site certificate.
    const port = Number(/After that, Ospeli is at: https:\/\/[^:\s]+:(\d+)/.exec(out)[1]);
    const ca = readFileSync(join(certFolderOf(file), 'site-certificate.crt'), 'utf8');
    assert.equal((await raw(port, { path: '/api/v1/health', ca })).status, 200);
  } finally {
    child.kill('SIGINT');
    await new Promise((r) => child.once('exit', r));
  }
});

test('the set-up page: one task a step, plain words, nothing to read before starting, big enough to tap and read', () => {
  const html = trustPageHtml({ name: 'Ospeli site certificate ab12cd', appUrl: 'https://192.168.1.20:8787/app/' });
  assert.ok(!/<script|javascript:|onclick=|<form|<input/i.test(html), 'no script and nothing to type');
  assert.ok(!/src="(?!data:image\/svg\+xml;base64,)/.test(html) && !/url\(|@import|<link/i.test(html), 'loads nothing from anywhere');
  assert.equal((html.match(/class="num"/g) || []).length, 4, 'four numbered steps');
  // The check comes before the device is told to trust the file, and the code is mentioned before the app asks for it.
  assert.ok(html.indexOf('id="step-2"') < html.indexOf('Tell this device to trust it') && /<span class="num">2<\/span>Check it with the person who looks after Ospeli/.test(html));
  assert.match(html, /If they do not match, stop\. Do not install the file\./);
  assert.match(html, /Ospeli asks for a code\. The person who looks after Ospeli here gives it to you\./);
  assert.ok(html.indexOf('On an iPhone or iPad, use Safari.') < html.indexOf('id="get-certificate"'), 'the browser to use is said before step 1\'s button');
  assert.match(html, /<h1>Set up this device for Ospeli<\/h1>/);
  for (const id of ['iphone', 'android', 'windows', 'mac']) assert.ok(html.includes(`<details id="${id}">`), id);
  // The brand file as it is (kit v3.1), never redrawn.
  const logo = readFileSync(fileURLToPath(new URL('../../web/brand/ospeli_horizontal_color.svg', import.meta.url))).toString('base64');
  assert.ok(html.includes(`src="data:image/svg+xml;base64,${logo}"`));
  // Text at least 15 px, taps at least 44 px, brand colours for text and background.
  for (const m of html.matchAll(/font(?:-size)?:\s*(?:\d+\s+)?(\d+)px/g)) assert.ok(Number(m[1]) >= 15, `text ${m[1]} px`);
  for (const m of html.matchAll(/min-height:(\d+)px/g)) assert.ok(Number(m[1]) >= 44, `tap ${m[1]} px`);
  assert.match(html, /body\{[^}]*background:#F6F1E7;color:#0B2F4E/);
  // The warning that matters most is there in plain words.
  assert.match(html, /Do not go on past the warning\./);
  // A name with markup in it could not break the page.
  assert.ok(!trustPageHtml({ name: '<b onmouseover=x>', appUrl: 'https://x/"><script>' }).includes('<script>'));
});

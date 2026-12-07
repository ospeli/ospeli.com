// The site's own certificate (issue #92, founder decision of 15 Nov 2026, option B).
//
// When phones and laptops reach Ospeli over the building's network, the link must be encrypted.
// A small site has no web address and no IT person, so Ospeli makes what is needed here, once:
//   1. a "site certificate" (a private certificate authority that belongs to this site only), and
//   2. a certificate for this computer, signed by it.
// Each phone or laptop is told once to trust the site certificate (trust-page.mjs). From then on
// its browser checks, on every visit, that it is really talking to this computer.
//
// No cryptography is written here. The keys and certificates are made by the OpenSSL program
// (the standard tool for this), and checked and used by Node's own library.
//
// What limits the harm if the site certificate's key is ever copied:
// - The site certificate may only vouch for private network addresses and for names ending in
//   ".local" (a "name constraint"), and only for web servers (not for signing software or
//   email). Checked here with OpenSSL and with Chromium on Linux: both refuse a certificate it
//   signs for an internet name. Not yet checked on an iPhone, an Android phone, Windows or a Mac.
// - It may sign certificates for computers only, never another authority (path length 0).
// - The key files are for the account that runs Ospeli only, in a folder beside the data file
//   that the server never hands to a browser. They are not part of any backup.
import { execFileSync, spawnSync } from 'node:child_process';
import { X509Certificate, createPrivateKey, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { networkInterfaces } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { isIP } from 'node:net';

export const CA_DAYS = 3650; // the site certificate: ten years, so phones are asked once
// This computer's certificate. Apple devices refuse one that is valid for more than 825 days;
// 397 is the limit public web sites keep to, so no browser has a reason to object.
export const SERVER_DAYS = 397;
export const RENEW_DAYS = 30; // made again at a start that is this close to its end

export class SiteCertError extends Error {}

const FILES = { caKey: 'site-certificate.key', caCert: 'site-certificate.crt', key: 'this-computer.key', cert: 'this-computer.crt' };

// Where the certificate files live: a folder beside the data file, named after it.
export const certFolderOf = (dataFile) => `${resolve(dataFile)}.certificate`;
// True once a site certificate has been made for this data file.
export const siteCertExists = (dataFile) => existsSync(join(certFolderOf(dataFile), FILES.caCert));

export const opensslThere = (openssl = 'openssl') => { try { return spawnSync(openssl, ['version'], { encoding: 'utf8' }).status === 0; } catch { return false; } };

// Private network addresses only (RFC 1918, link-local and this computer itself).
const PRIVATE_V4 = [['10.0.0.0', '255.0.0.0'], ['172.16.0.0', '255.240.0.0'], ['192.168.0.0', '255.255.0.0'], ['169.254.0.0', '255.255.0.0'], ['127.0.0.0', '255.0.0.0']];
const toInt = (ip) => ip.split('.').reduce((n, part) => ((n << 8) | Number(part)) >>> 0, 0);
export const isPrivateV4 = (ip) => isIP(ip) === 4 && PRIVATE_V4.some(([net, mask]) => ((toInt(ip) & toInt(mask)) >>> 0) === toInt(net));

// The addresses and names this computer answers to on its network, for the certificate.
// host: what the server was started with (0.0.0.0 means every network this computer is on).
export function addressesFor(host, interfaces = networkInterfaces()) {
  const ips = new Set(['127.0.0.1']);
  const names = new Set(['localhost']);
  const skipped = [];
  const every = host === '0.0.0.0' || host === '::';
  if (every) {
    for (const a of Object.values(interfaces).flat()) {
      if (!a || a.family !== 'IPv4' || a.internal) continue;
      if (isPrivateV4(a.address)) ips.add(a.address); else skipped.push(a.address);
    }
  } else if (isIP(host) === 4) {
    if (isPrivateV4(host)) ips.add(host); else skipped.push(host);
  } else if (isIP(host) === 0 && host) {
    const name = host.toLowerCase();
    if (name === 'localhost' || /^[a-z0-9-]+(\.[a-z0-9-]+)*\.local$/.test(name)) names.add(name); else skipped.push(host);
  } else if (host) skipped.push(host);
  return { ips: [...ips].sort(), names: [...names].sort(), skipped };
}

const run = (openssl, args, cwd) => {
  try { execFileSync(openssl, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8' }); } catch (err) {
    if (err.code === 'ENOENT') throw new SiteCertError('no-openssl');
    throw new SiteCertError(`The OpenSSL program could not make the certificate (${String(err.stderr || err.message).trim().split('\n').pop().slice(0, 160)}).`);
  }
};
const ownerOnly = (path) => { try { chmodSync(path, 0o600); } catch { /* Windows: the folder's own permissions apply */ } };
const serial = () => `0x${(randomBytes(1)[0] & 0x7f).toString(16).padStart(2, '0')}${randomBytes(15).toString('hex')}`;
const read = (path) => { try { return readFileSync(path, 'utf8'); } catch { return null; } };
const parse = (pem) => { try { return new X509Certificate(pem); } catch { return null; } };
const daysLeft = (x509, now) => (Date.parse(x509.validTo) - now.getTime()) / 86400000;
const keyFits = (x509, keyPem) => { try { return x509.checkPrivateKey(createPrivateKey(keyPem)); } catch { return false; } };
// "AB:CD:…" as the phone shows it, in groups a person can compare.
export const fingerprintOf = (pem) => parse(pem)?.fingerprint256 || '';

function sanOf(x509) {
  const ips = []; const names = [];
  for (const part of String(x509.subjectAltName || '').split(',').map((s) => s.trim())) {
    if (part.startsWith('IP Address:')) ips.push(part.slice(11)); else if (part.startsWith('DNS:')) names.push(part.slice(4).toLowerCase());
  }
  return { ips, names };
}

function makeCa(openssl, dir) {
  const id = randomBytes(3).toString('hex'); // tells two sites' certificates apart in a phone's list
  const cnf = join(dir, 'ca.cnf');
  writeFileSync(cnf, [
    '[req]', 'distinguished_name = dn', 'prompt = no', 'x509_extensions = v3_ca',
    '[dn]', 'O = Ospeli on this site', `CN = Ospeli site certificate ${id}`,
    '[v3_ca]',
    'basicConstraints = critical, CA:TRUE, pathlen:0',
    'keyUsage = critical, keyCertSign, cRLSign',
    'subjectKeyIdentifier = hash',
    // For web servers only: without this a system that trusts it would also accept software or
    // email signed with its key (security review, 7 Dec).
    'extendedKeyUsage = serverAuth',
    `nameConstraints = critical, ${[...PRIVATE_V4.map(([net, mask]) => `permitted;IP:${net}/${mask}`), 'permitted;DNS:localhost', 'permitted;DNS:local'].join(', ')}`,
  ].join('\n'));
  try {
    run(openssl, ['req', '-x509', '-new', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-sha256', '-keyout', `${FILES.caKey}.new`, '-out', `${FILES.caCert}.new`, '-days', String(CA_DAYS), '-set_serial', serial(), '-config', 'ca.cnf'], dir);
    ownerOnly(join(dir, `${FILES.caKey}.new`));
    renameSync(join(dir, `${FILES.caKey}.new`), join(dir, FILES.caKey));
    renameSync(join(dir, `${FILES.caCert}.new`), join(dir, FILES.caCert));
  } finally { rmSync(cnf, { force: true }); rmSync(join(dir, `${FILES.caKey}.new`), { force: true }); rmSync(join(dir, `${FILES.caCert}.new`), { force: true }); }
}

function makeServerCert(openssl, dir, { ips, names }) {
  const cnf = join(dir, 'computer.cnf');
  writeFileSync(cnf, [
    '[v3_computer]',
    'basicConstraints = critical, CA:FALSE',
    'keyUsage = critical, digitalSignature',
    'extendedKeyUsage = serverAuth',
    'subjectKeyIdentifier = hash',
    'authorityKeyIdentifier = keyid',
    `subjectAltName = ${[...ips.map((ip) => `IP:${ip}`), ...names.map((n) => `DNS:${n}`)].join(', ')}`,
  ].join('\n'));
  const tmp = ['computer.csr', `${FILES.key}.new`, `${FILES.cert}.new`];
  try {
    run(openssl, ['req', '-new', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-sha256', '-keyout', `${FILES.key}.new`, '-out', 'computer.csr', '-subj', '/O=Ospeli on this site/CN=Ospeli on this computer'], dir);
    ownerOnly(join(dir, `${FILES.key}.new`));
    run(openssl, ['x509', '-req', '-in', 'computer.csr', '-CA', FILES.caCert, '-CAkey', FILES.caKey, '-set_serial', serial(), '-sha256', '-days', String(SERVER_DAYS), '-extfile', 'computer.cnf', '-extensions', 'v3_computer', '-out', `${FILES.cert}.new`], dir);
    renameSync(join(dir, `${FILES.key}.new`), join(dir, FILES.key));
    renameSync(join(dir, `${FILES.cert}.new`), join(dir, FILES.cert));
  } finally { rmSync(cnf, { force: true }); for (const f of tmp) rmSync(join(dir, f), { force: true }); }
}

// Make, keep or renew the site's certificate files for this data file.
// Returns { cert, key, ca, fingerprint (SHA-256), thumbprint (SHA-1, the one Windows shows), validTo, made, folder, ips, names, skipped } where made is
//   'new'      a site certificate was made just now: every device must trust it once
//   'renewed'  this computer's certificate was made again (new address, or near its end); devices
//              that already trust the site certificate need do nothing
//   'kept'     nothing was made
// Throws SiteCertError with message 'no-openssl' when the OpenSSL program is not on this computer.
export function ensureSiteCert({ dataFile, host = '0.0.0.0', now = new Date(), openssl = 'openssl', interfaces = networkInterfaces() }) {
  const dir = certFolderOf(dataFile);
  const want = addressesFor(host, interfaces);
  mkdirSync(dirname(dir), { recursive: true, mode: 0o700 });
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  try { chmodSync(dir, 0o700); } catch { /* Windows */ }

  let made = 'kept';
  let ca = parse(read(join(dir, FILES.caCert)) || '');
  const caKey = read(join(dir, FILES.caKey));
  // The site certificate is made again only when it is missing, unreadable, does not fit its key,
  // or is about to end. Each of these means every device must be asked to trust the new one.
  if (!ca || !caKey || !keyFits(ca, caKey) || daysLeft(ca, now) < RENEW_DAYS) {
    if (!opensslThere(openssl)) throw new SiteCertError('no-openssl');
    makeCa(openssl, dir);
    ca = parse(read(join(dir, FILES.caCert)));
    made = 'new';
  }
  let cert = made === 'new' ? null : parse(read(join(dir, FILES.cert)) || '');
  const key = read(join(dir, FILES.key));
  const covers = (x) => { const has = sanOf(x); return want.ips.every((ip) => has.ips.includes(ip)) && want.names.every((n) => has.names.includes(n)); };
  const good = cert && key && keyFits(cert, key) && cert.checkIssued(ca) && cert.verify(ca.publicKey) && daysLeft(cert, now) >= RENEW_DAYS && Date.parse(cert.validFrom) <= now.getTime() && covers(cert);
  if (!good) {
    if (!opensslThere(openssl)) throw new SiteCertError('no-openssl');
    makeServerCert(openssl, dir, want);
    cert = parse(read(join(dir, FILES.cert)));
    if (made === 'kept') made = 'renewed';
  }
  for (const f of [FILES.caKey, FILES.key]) ownerOnly(join(dir, f));
  const caPem = read(join(dir, FILES.caCert));
  return {
    cert: read(join(dir, FILES.cert)), key: read(join(dir, FILES.key)), ca: caPem,
    fingerprint: ca.fingerprint256, thumbprint: ca.fingerprint, name: /CN=([^\n]+)/.exec(ca.subject)?.[1] || 'Ospeli site certificate',
    validTo: new Date(cert.validTo).toISOString(), caValidTo: new Date(ca.validTo).toISOString(),
    made, folder: dir, ...want,
  };
}

// What the person starting Ospeli is told when no certificate can be made on this computer.
export const NO_OPENSSL_WORDS = [
  'Ospeli could not make this site\'s certificate: the OpenSSL program is not on this computer.',
  'Ask whoever looks after this computer to install OpenSSL, then start Ospeli again. Nothing was started.',
  'For that person:',
  '  Phones and laptops must reach Ospeli over an encrypted link, and OpenSSL is the standard tool that makes the certificate for it.',
  '  Windows: install "Git for Windows" (it brings OpenSSL) and start Ospeli from its "Git Bash" window.',
  '  Mac and Linux: it is normally there already. Type: openssl version',
  '  If you have a certificate for this computer, use it instead: --tls-cert FILE --tls-key FILE',
].join('\n');

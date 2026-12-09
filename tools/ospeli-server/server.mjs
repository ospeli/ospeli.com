#!/usr/bin/env node
// Start the Ospeli site server:  node tools/ospeli-server/server.mjs
// Options: --port 8787   --host 0.0.0.0 (let other computers on your network reach it)
//          --data FILE   (where the data is kept)   --no-console
//          --example polyclinic   (a new data file gets Example Polyclinic instead of Example General Hospital)
// With --host, Ospeli makes this site's own certificate the first time and answers over https
// (tools/ospeli-server/site-cert.mjs). Each phone or laptop is set up once to trust it.
//          --tls-cert FILE --tls-key FILE   (use a certificate your IT person made instead)
//          --plain-http   (no encryption: made-up data on a network you trust, and only while
//                          this site has no certificate yet)
const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 22 || (major === 22 && minor < 13)) {
  console.error(`Ospeli needs Node.js 22.13 or newer. This computer has ${process.versions.node}.\nInstall the current "LTS" version from nodejs.org, then start Ospeli again.`);
  process.exit(1);
}
// Node still labels its built-in SQLite "experimental" and prints a warning; keep the first screen clean.
const emit = process.emitWarning;
process.emitWarning = (w, ...rest) => (/SQLite/i.test(String(w?.message || w)) ? undefined : emit.call(process, w, ...rest));

const { startServer, StartError, DEFAULT_PORT } = await import('./site-server.mjs');
const { fileURLToPath } = await import('node:url');
const { createInterface } = await import('node:readline');

const args = process.argv.slice(2);
const opt = (name, fallback) => { const i = args.indexOf(`--${name}`); return i >= 0 && args[i + 1] && !args[i + 1].startsWith('--') ? args[i + 1] : fallback; };
const known = new Set(['--port', '--host', '--data', '--no-console', '--allow-host', '--tls-cert', '--tls-key', '--plain-http', '--trust-port', '--example', '--help']);
const unknown = args.find((a) => a.startsWith('--') && !known.has(a));
if (unknown || args.includes('--help')) {
  console.log(`${unknown ? `Ospeli does not know the option ${unknown}.\n` : ''}Start Ospeli:  node tools/ospeli-server/server.mjs\nOptions:  --port ${DEFAULT_PORT}   --host 0.0.0.0 (other computers on your network can reach it, over https with a certificate Ospeli makes for this site)   --data FILE   --no-console   --tls-cert FILE --tls-key FILE (https with a certificate your IT person made)   --plain-http (no encryption; made-up data on a network you trust)   --example polyclinic (a new data file gets Example Polyclinic; the default is Example General Hospital)\nTo set up your own sites, opening hours and clinics instead, type setup site in the window once Ospeli is running.`);
  process.exit(unknown ? 1 : 0);
}
const port = Number(opt('port', DEFAULT_PORT));
if (!Number.isInteger(port) || port < 1 || port > 65535) { console.error('The port must be a number from 1 to 65535, for example: --port 8787'); process.exit(1); }

// https with a certificate the site's IT person made (two PEM files), in place of the one Ospeli makes.
const certFile = opt('tls-cert', ''); const keyFile = opt('tls-key', '');
if (!!certFile !== !!keyFile) { console.error('To use https give both files: --tls-cert FILE --tls-key FILE'); process.exit(1); }
let tls = null;
if (certFile) {
  const { readFileSync } = await import('node:fs');
  try { tls = { cert: readFileSync(certFile), key: readFileSync(keyFile) }; } catch (err) { console.error(`Ospeli could not read the certificate or key file (${err.code || 'not readable'}). Check the two file names.`); process.exit(1); }
}

// The network link is encrypted (#92, founder decision of 15 Nov, option B). With --host and no
// certificate of the site's IT person, Ospeli makes this site's own the first time, keeps it
// beside the data file and uses it from then on. --plain-http is the one way round it, for a
// first look with made-up data, and it stops working once the certificate exists.
const dataFile = opt('data', fileURLToPath(new URL('./data/site.db', import.meta.url)));
const host = opt('host', '127.0.0.1');
const onNetwork = !['127.0.0.1', 'localhost', '::1'].includes(host);
const startNotes = [];
if (!tls && onNetwork) {
  const { ensureSiteCert, siteCertExists, SiteCertError, NO_OPENSSL_WORDS } = await import('./site-cert.mjs');
  if (args.includes('--plain-http')) {
    if (siteCertExists(dataFile)) { console.error('This site has its own certificate, so Ospeli does not answer other computers over an unencrypted link.\nStart it again without --plain-http.'); process.exit(1); }
  } else {
    try {
      tls = ensureSiteCert({ dataFile, host });
    } catch (err) {
      if (!(err instanceof SiteCertError)) throw err;
      console.error(err.message === 'no-openssl' ? `${NO_OPENSSL_WORDS}\nFor a first look with made-up data only, on a network you trust, with no encryption, add: --plain-http` : `${err.message}\nNothing was started.`);
      process.exit(1);
    }
    // The certificate vouches for private network addresses only (site-cert.mjs says why).
    if (tls.ips.length === 1 && tls.names.length === 1 && !tls.skipped.some((x) => /[a-z]/i.test(x))) startNotes.push('Note: Ospeli found no private network address on this computer, so phones cannot use the address above yet. Join the Wi-Fi or network the phones use, then start Ospeli again.');
    else if (tls.skipped.length) startNotes.push(`Note: ${tls.skipped.join(' and ')} is not a private network address or a name ending in .local, so this site's certificate does not cover it. Phones here reach Ospeli by the address above.`);
  }
}
const trustPort = opt('trust-port', '') ? Number(opt('trust-port', '')) : null;
if (trustPort !== null && (!Number.isInteger(trustPort) || trustPort < 1 || trustPort > 65535)) { console.error('The port must be a number from 1 to 65535, for example: --trust-port 8788'); process.exit(1); }

// Issue #74: without a terminal (a service manager, a container, nohup) words can still arrive on
// the input, one per line; with --no-console none are read. The banner says which.
const consoleMode = args.includes('--no-console') ? 'none' : process.stdin.isTTY ? 'terminal' : 'piped';
let site;
try {
  site = await startServer({
    file: dataFile,
    host, port, trustPort,
    allowHosts: opt('allow-host', '') ? opt('allow-host', '').split(',') : [],
    tls,
    // Something on the network a person here should know about (a cancelled device code).
    notify: (text) => console.log(`\n${text}`),
    consoleMode,
    example: args.includes('--example') ? opt('example', '') : null,
  });
} catch (err) {
  if (err instanceof StartError) { console.error(err.message); process.exit(1); }
  console.error(`Ospeli could not start: ${err.message}`);
  process.exit(1);
}
console.log(await site.banner());
for (const note of startNotes) console.log(note);

const stop = async () => { try { await site.close(); } finally { console.log('\nOspeli is off. Your data is saved.'); process.exit(0); } };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);

if (consoleMode === 'terminal') {
  const rl = createInterface({ input: process.stdin, output: process.stdout, prompt: '> ' });
  rl.prompt();
  rl.on('line', async (line) => {
    // A passphrase typed for a locked copy does not stay in this window's history (the up arrow).
    if (site.secretNext() && rl.history?.[0] === line) rl.history.shift();
    try { const out = await site.consoleLine(line); if (out) console.log(out); } catch (err) { console.log(`That did not work (${err.message}). Type: help`); }
    rl.prompt();
  });
  rl.on('close', stop);
} else if (consoleMode === 'piped') {
  // One word per line, answered in order. The end of the input does not stop the server.
  const rl = createInterface({ input: process.stdin, terminal: false });
  let queue = Promise.resolve();
  rl.on('line', (line) => {
    queue = queue.then(async () => {
      try { const out = await site.consoleLine(line); if (out) console.log(out); } catch (err) { console.log(`That did not work (${err.message}). Send: help`); }
    });
  });
  rl.on('close', () => { queue.then(() => console.log('Input ended: no more words can be read. Ospeli keeps running. To let bots in or accept changes, start Ospeli in a terminal window.')); });
}

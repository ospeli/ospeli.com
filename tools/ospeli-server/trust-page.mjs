// The "trust this site once" page (issue #92, option B, step 2 of the founder's decision).
//
// A phone cannot open Ospeli over https until it trusts the site certificate, and it cannot be
// handed that certificate over a link it does not trust yet. So the site server opens one more
// small door, over plain http, that gives out exactly two things and nothing else:
//   GET /                  one page of steps (no script, no cookie, nothing about the site)
//   GET /ospeli-site.crt   the site certificate (its public half; it is not a secret)
// It never answers the app, the API, a key or a device cookie. Anything else gets a plain 404
// that names the https address.
//
// What this door cannot protect against, said plainly: someone on the same network who is
// already tampering with traffic at the moment a device is set up could hand that device a
// different certificate, and that one could listen to more than Ospeli. The check for that is
// the fingerprint: step 2 tells the person to compare the one their device shows, before they
// trust the file, with the one in the Ospeli window on the site's computer.
import { createServer } from 'node:http';
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const HEADERS = {
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'X-Frame-Options': 'DENY', 'Cache-Control': 'no-store',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
};
export const CERT_PATH = '/ospeli-site.crt';
const LOGO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', 'web', 'brand', 'ospeli_horizontal_color.svg');
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// The page never shows the fingerprint itself: it arrives over the link that is not trusted
// yet, so a copy shown here would prove nothing. The person compares what their device shows
// with the Ospeli window on the site's computer.
export function trustPageHtml({ name, appUrl }) {
  // The brand file as it is, carried inside the page (this door serves no other file).
  let logo = '';
  try { logo = `<img class="logo" alt="Ospeli" width="150" height="40" src="data:image/svg+xml;base64,${readFileSync(LOGO).toString('base64')}">`; } catch { logo = '<p class="logo-words">Ospeli</p>'; }
  const n = esc(name);
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Set up this device for Ospeli</title>
<style>
*{box-sizing:border-box}
body{margin:0;background:#F6F1E7;color:#0B2F4E;font:17px/1.5 Nunito,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif}
main{max-width:640px;margin:0 auto;padding:20px 16px 48px}
.logo{display:block;height:40px;width:auto;margin:4px 0 16px}
.logo-words{font-weight:800;font-size:24px;margin:4px 0 16px}
h1{font-size:26px;line-height:1.2;margin:0 0 8px}
h2{font-size:19px;margin:0 0 8px}
p{margin:0 0 12px}
.step{background:#fff;border:1px solid #d9d2c2;border-radius:14px;padding:16px;margin:16px 0}
.num{display:inline-block;min-width:28px;height:28px;line-height:28px;text-align:center;border-radius:14px;background:#0B2F4E;color:#fff;font-weight:800;font-size:16px;margin-right:8px}
a.btn{display:block;min-height:48px;padding:12px 16px;border-radius:12px;background:#0B2F4E;color:#fff;font-weight:800;text-align:center;text-decoration:none}
a.btn:focus-visible,summary:focus-visible{outline:3px solid #EE9B00;outline-offset:2px}
details{border-top:1px solid #d9d2c2}
details:last-of-type{border-bottom:1px solid #d9d2c2}
summary{min-height:48px;padding:12px 0;font-weight:800;cursor:pointer}
ol{margin:0 0 12px;padding-left:22px}
li{margin:0 0 8px}
.note{font-size:16px}
.warn{border-left:4px solid #E0583E;padding-left:12px}
</style>
</head>
<body>
<main>
${logo}
<h1>Set up this device for Ospeli</h1>
<p>Do this once on each phone or laptop. It takes about 2 minutes.</p>
<p>It keeps what this device and Ospeli send each other private on this site's Wi-Fi.</p>

<section class="step" id="step-1">
<h2><span class="num">1</span>Get the site certificate</h2>
<p class="note">On an iPhone or iPad, use Safari.</p>
<p><a class="btn" id="get-certificate" href="${CERT_PATH}">Get the site certificate</a></p>
<p class="note">A small file named <b>ospeli-site.crt</b>. It holds no patient or clinic information.</p>
</section>

<section class="step" id="step-2">
<h2><span class="num">2</span>Check it with the person who looks after Ospeli</h2>
<p>The file's name on your device is <b>${n}</b>.</p>
<p>In step 3, when your device shows the file's details, it shows a long code called a <b>fingerprint</b> (nothing to do with your finger). Its first and last parts must match the fingerprint in the Ospeli window on the site's computer.</p>
<p class="note">To see it there: type the word <b>certificate</b> in the Ospeli window and press Enter.</p>
<p class="note warn">If they do not match, stop. Do not install the file. Tell the person who looks after Ospeli here.</p>
</section>

<section class="step" id="step-3">
<h2><span class="num">3</span>Tell this device to trust it</h2>
<p>Choose your device. The words on your device may differ a little.</p>
<details id="iphone">
<summary>iPhone or iPad</summary>
<ol>
<li>After step 1, tap <b>Allow</b> when asked.</li>
<li>Open <b>Settings</b>. Tap <b>Profile Downloaded</b> near the top, then <b>Install</b>. Type the phone's passcode and tap <b>Install</b> again.</li>
<li>Still in Settings, go to <b>General</b>, <b>About</b>, <b>Certificate Trust Settings</b>. Switch on <b>${n}</b>.</li>
</ol>
</details>
<details id="android">
<summary>Android phone or tablet</summary>
<ol>
<li>After step 1 the file is in <b>Downloads</b>.</li>
<li>Open <b>Settings</b> and search for <b>CA certificate</b>. (It is often under Security, More security settings, Install from device storage.)</li>
<li>Tap <b>CA certificate</b>, then <b>Install anyway</b>, and choose <b>ospeli-site.crt</b>.</li>
</ol>
<p class="note">Your phone shows a warning before it installs the file. That is expected, for this file only. It may also ask you to set a screen lock.</p>
</details>
<details id="windows">
<summary>Windows laptop</summary>
<ol>
<li>Open the downloaded file <b>ospeli-site.crt</b>. Under <b>Details</b>, Windows shows a shorter fingerprint named <b>Thumbprint</b>; the Ospeli window shows that one too.</li>
<li>Choose <b>Install Certificate</b>, then <b>Current User</b>, then <b>Next</b>.</li>
<li>Choose <b>Place all certificates in the following store</b>, then <b>Browse</b>, then <b>Trusted Root Certification Authorities</b>. Choose <b>OK</b>, <b>Next</b>, <b>Finish</b> and <b>Yes</b>.</li>
<li>Close the browser and open it again. Use Chrome or Edge.</li>
</ol>
</details>
<details id="mac">
<summary>Mac</summary>
<ol>
<li>Open the downloaded file <b>ospeli-site.crt</b>. Keychain Access opens. If it asks where to keep it, choose <b>login</b>.</li>
<li>In Keychain Access, find <b>${n}</b> and open it.</li>
<li>Open <b>Trust</b> and set <b>When using this certificate</b> to <b>Always Trust</b>. Close the window and type the Mac's password.</li>
<li>Use Safari or Chrome.</li>
</ol>
</details>
</section>

<section class="step" id="step-4">
<h2><span class="num">4</span>Open Ospeli</h2>
<p><a class="btn" id="open-ospeli" href="${esc(appUrl)}">Open Ospeli</a></p>
<p class="note">Ospeli asks for a code. The person who looks after Ospeli here gives it to you.</p>
<p class="note warn">If the browser shows a warning page instead of Ospeli, this device does not trust the certificate yet. Do not go on past the warning. Go back to step 3, or ask the person who looks after Ospeli here.</p>
</section>
</main>
</body>
</html>
`;
}

// Start the door. hostAllowed(req): the same check of the Host header the main server makes.
// Returns { port, close }.
export async function startTrustPage({ host, port, ca, name, appUrl, httpsUrl, hostAllowed = () => true, maxConnections = 50, maxPerAddress = 40 }) {
  const page = Buffer.from(trustPageHtml({ name, appUrl }));
  const cert = Buffer.from(ca);
  const server = createServer((req, res) => {
    const plain = (status, text, headers = {}) => { res.writeHead(status, { 'Content-Type': 'text/plain; charset=utf-8', ...HEADERS, ...headers }); res.end(req.method === 'HEAD' ? undefined : text); };
    req.resume(); // a body is never read
    if (!hostAllowed(req)) return plain(403, 'This address is not one the server answers to.');
    if (req.method !== 'GET' && req.method !== 'HEAD') return plain(405, 'This address takes GET.', { Allow: 'GET, HEAD' });
    let path = '';
    try { path = new URL(req.url, 'http://site').pathname; } catch { /* the 404 below */ }
    if (path === '/') { res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', ...HEADERS }); return res.end(req.method === 'HEAD' ? undefined : page); }
    if (path === CERT_PATH) { res.writeHead(200, { 'Content-Type': 'application/x-x509-ca-cert', 'Content-Length': cert.length, ...HEADERS }); return res.end(req.method === 'HEAD' ? undefined : cert); }
    return plain(404, `Only the steps to set up a device are here. Ospeli itself is at ${httpsUrl}/app/`);
  });
  // #418 item 2: the same per-address cap as the main server (issue #96), so one computer on the network
  // cannot hold every connection and keep other devices from being set up.
  server.maxConnections = maxConnections;
  const openFrom = new Map();
  server.on('connection', (socket) => {
    const a = socket.remoteAddress || 'unknown';
    const n = (openFrom.get(a) || 0) + 1;
    if (n > maxPerAddress) { socket.destroy(); return; }
    openFrom.set(a, n);
    socket.once('close', () => { const left = (openFrom.get(a) || 1) - 1; if (left > 0) openFrom.set(a, left); else openFrom.delete(a); });
  });
  server.requestTimeout = 15000;
  server.headersTimeout = 10000;
  await new Promise((ok, bad) => { server.once('error', bad); server.listen(port, host, ok); });
  return {
    port: server.address().port,
    close: () => new Promise((r) => { server.close(r); server.closeAllConnections?.(); }),
  };
}

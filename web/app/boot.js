// Runs before the app's own code. If that code cannot be fetched (no connection and not saved on
// this device), or has not started after 15 seconds, "Loading…" gives way to a plain line and a
// way to try again. A file of its own, not a script in the page: the site server's content
// security policy allows no inline script.
(function () {
  // Cold-start gate (panel 16 Dec item 3): the brand font (Nunito, files of about 17 kB each) is half
  // a second on a slow line. The page starts with html[data-fonts=later], the system font (app.css),
  // so a phone without the release saved does not ask for it before its first screen's own files
  // (app.js fontsNow says when). A phone with it saved (a service worker in charge) has it at once,
  // so it is asked for now, as before, and drawn in it from the start.
  var root = document.documentElement;
  // Shown inside another site's frame, the app hides itself (app.css html[data-framed]), so no one can lay
  // it under their own page and catch taps; one line says to open it in its own tab (security read, 26 Dec).
  if (window.top !== window.self) root.setAttribute('data-framed', '');
  // Text size under Me (#160; modules/appearance.js), kept on this device: put on the page before it
  // is drawn, so a Large phone never shows Normal first, and followed when another tab changes it.
  function textSize() {
    var t; try { t = JSON.parse(localStorage.getItem('ospeli-appearance')).text; } catch (e) { t = ''; }
    if (t === 'large') root.setAttribute('data-text', 'large'); else root.removeAttribute('data-text');
  }
  textSize();
  window.addEventListener('storage', function (e) { if (!e.key || e.key === 'ospeli-appearance') textSize(); });
  if (navigator.serviceWorker && navigator.serviceWorker.controller) {
    ['400', '800'].forEach(function (w) {
      var l = document.createElement('link');
      l.rel = 'preload'; l.as = 'font'; l.type = 'font/woff2'; l.crossOrigin = 'anonymous';
      l.href = 'fonts/nunito-latin-' + w + '-normal.woff2';
      document.head.appendChild(l);
    });
    root.removeAttribute('data-fonts');
  } else firstScreenFiles();
  // Cold-start gate (pilot-1): a phone with no saved release, opened at a plain address, is most likely
  // a new phone, which opens on Example Polyclinic's clinic queue (modules/first-open.js). Its first
  // screen's files are asked for now, while the app's own files arrive, not once the storage has said
  // it is new (a second wait on a slow line). The same files, in the same order and the same way, as
  // app.js asks for them (tests/unit/cold-start-boot-preload.test.mjs keeps the two lists equal). Only
  // a hint: the app still decides from the storage, and a phone that is not new uses the files later.
  function firstScreenFiles() {
    // The site server's page shows that site's information, never the example (app.js ON_SITE_SERVER).
    if (document.querySelector('meta[name="ospeli-site-server"]')) return;
    var hash = location.hash;
    if (hash && hash !== '#' && hash !== '#/' && hash !== '#/home') return;
    var local = ['127.0.0.1', 'localhost', '[::1]'].indexOf(location.hostname) >= 0;
    var asked = window.__OSPELI_FIRST_EXAMPLE__;
    if (local && typeof asked === 'string' && asked !== 'polyclinic') return; // a test that chose another example
    var generate = local && window.__OSPELI_GENERATE__ === true;
    // First what storing the pre-made example needs (modules/first-open.js FIRST_STORE), then the rest.
    var store = ['data/example-polyclinic.json', 'core/example-premade.js', 'core/example-month.js', 'core/rng.js', 'core/budgets.js'];
    var rest = [
      'core/command-registry.js', 'core/walk-order.js', 'core/module-loaders.js', 'core/command-index.js', 'core/beds.js',
      'modules/clinics/view.js', 'modules/clinics/commands.js', 'modules/clinics/screens.js', 'modules/clinics/logic.js', 'modules/clinics/still-open.js', 'modules/proposals.js',
      'core/visit-words.js', 'core/clinic-measures.js', 'core/slots.js', 'core/codes.js',
      'core/month-report-actions.js', 'core/clinic-pool.js', 'core/site.js', 'core/backup-age.js', 'core/backup-save.js',
      'modules/clinics/style.css'
    ];
    store.splice(1, 0, walksFile(Date.now()));
    function ask(href) {
      if (!href) return null;
      var json = /\.json$/.test(href);
      if (json && generate) return null;
      var l = document.createElement('link');
      l.href = href;
      if (json) { l.rel = 'preload'; l.as = 'fetch'; l.crossOrigin = 'anonymous'; } else if (/\.css$/.test(href)) { l.rel = 'preload'; l.as = 'style'; } else l.rel = 'modulepreload';
      document.head.appendChild(l);
      return l;
    }
    var example = ask(store[0]);
    store.slice(1).forEach(ask);
    // The rest once the example's file is in (loaded or not), so it does not share the slow line with
    // them. app.js asks for any still missing once the storage has opened, as before.
    var restAsked = false;
    function others() { if (restAsked) return; restAsked = true; rest.forEach(ask); }
    if (example) { example.onload = others; example.onerror = others; } else others();
  }
  // modules/first-open.js firstWalksFile for this hour (FIRST_WALKS.polyclinic), as app.js asks for it.
  function walksFile(now) {
    var week = 7 * 24 * 3600e3; var ref = Date.parse('2026-11-02T04:00:00.000Z');
    var at = now - (now % 3600e3);
    if (!(at >= ref)) return null;
    var hours = Math.round((ref + Math.ceil((at - ref) / week) * week - at) / 3600e3);
    var from = [[156, '10-10'], [108, '11-10'], [106, '11-11'], [79, '12-11'], [35, '13-11'], [0, '14-11']];
    for (var i = 0; i < from.length; i++) if (hours >= from[i][0]) return 'data/example-walks-' + from[i][1] + '.json';
    return null;
  }
  function failed(slow) {
    var p = document.querySelector('#main .loading');
    if (!p || document.documentElement.dataset.ready) return;
    // The app's code is in and is making the example hospital on this device (ospeli/ospeli#285):
    // that needs no connection, and a reload would start it again from the beginning.
    if (p.hasAttribute('data-setup')) {
      if (!slow) return;
      p.setAttribute('role', 'status'); p.setAttribute('data-test', 'setup-slow');
      p.textContent = 'Still setting up Example General Hospital (made-up data) on this device. This needs no connection. Keep this page open.';
      return;
    }
    p.className = 'card load-failed'; p.setAttribute('role', 'alert'); p.setAttribute('data-test', 'load-failed');
    p.textContent = slow ? 'Still loading. If nothing happens, check the connection and try again. ' : 'The app did not open. The first load needs a connection. Check it, then try again. ';
    var b = document.createElement('button'); b.type = 'button'; b.className = 'btn'; b.textContent = 'Try again';
    b.onclick = function () { location.reload(); };
    p.appendChild(b);
  }
  // A script that fails to load does not bubble: it is caught on the way down.
  window.addEventListener('error', function (e) { if (e.target && e.target.tagName === 'SCRIPT') failed(false); }, true);
  setTimeout(function () { failed(true); }, 15000);
})();

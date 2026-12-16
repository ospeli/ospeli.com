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
  if (navigator.serviceWorker && navigator.serviceWorker.controller) {
    ['400', '800'].forEach(function (w) {
      var l = document.createElement('link');
      l.rel = 'preload'; l.as = 'font'; l.type = 'font/woff2'; l.crossOrigin = 'anonymous';
      l.href = 'fonts/nunito-latin-' + w + '-normal.woff2';
      document.head.appendChild(l);
    });
    root.removeAttribute('data-fonts');
  }
  function failed(slow) {
    var p = document.querySelector('#main .loading');
    if (!p || document.documentElement.dataset.ready) return;
    // The app's code is in and is making the example hospital on this device (ospeli/ospeli#285):
    // that needs no connection, and a reload would start it again from the beginning.
    if (p.hasAttribute('data-setup')) {
      if (!slow) return;
      p.setAttribute('role', 'status'); p.setAttribute('data-test', 'setup-slow');
      p.textContent = 'Still setting up Example General Hospital (synthetic data) on this device. This needs no connection. Keep this page open.';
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

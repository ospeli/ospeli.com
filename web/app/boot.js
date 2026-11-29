// Runs before the app's own code. If that code cannot be fetched (no connection and not saved on
// this device), or has not started after 15 seconds, "Loading…" gives way to a plain line and a
// way to try again. A file of its own, not a script in the page: the site server's content
// security policy allows no inline script.
(function () {
  function failed(slow) {
    var p = document.querySelector('#main .loading');
    if (!p || document.documentElement.dataset.ready) return;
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

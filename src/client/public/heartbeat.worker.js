// ONE ORBIT — heartbeat worker (v0.0.8).
// Posts 'beat' every 200ms. A Web Worker's setInterval is throttled to
// ~1fps in a background tab / webview (spec behaviour), while the main
// thread's rAF can keep running at full speed — so a missing beat is a
// reliable "the page is hidden" signal that needs no visibility API.
// The shell (game.js) pauses the run when no beat arrives for 800ms.
// This file is a static asset (src/client/public/) copied verbatim to
// dist/client/; it is NOT bundled, so it must stay dependency-free.
var timer = null;
self.onmessage = function (e) {
  if (e.data === 'start') {
    if (timer !== null) return;
    timer = setInterval(function () { self.postMessage('beat'); }, 200);
  } else if (e.data === 'stop') {
    if (timer !== null) { clearInterval(timer); timer = null; }
  }
};

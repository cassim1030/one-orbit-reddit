// Node logic test for the ONE ORBIT Reddit port — drives the ported engine
// (src/client/game-engine.js) with DOM/canvas/audio stubbed, frame by frame.
// No browser needed. Adapted from the Slapjam #3 test.js, plus daily-seed
// tests (20-23) for the port.
// Run: node test/engine.test.mjs
'use strict';
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const DIR = path.join(__dirname, '..');
const src = fs.readFileSync(path.join(DIR, 'src', 'client', 'game-engine.js'), 'utf8');

// ---- stubs ----
function makeCtx() {
  return {
    fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1, font: '',
    textAlign: '', textBaseline: '', shadowBlur: 0, shadowColor: '', lineCap: '',
    save() {}, restore() {}, beginPath() {}, closePath() {}, arc() {}, fill() {},
    stroke() {}, fillRect() {}, clearRect() {}, moveTo() {}, lineTo() {},
    quadraticCurveTo() {}, bezierCurveTo() {}, strokeText() {},
    setLineDash() {}, translate() {}, rotate() {}, scale() {}, clip() {},
    ellipse() {}, rect() {}, drawImage() {}, setTransform() {},
    fillText(text) { ctx.texts.push(String(text)); },
    createLinearGradient() { return { addColorStop() {} }; },
    createRadialGradient() { return { addColorStop() {} }; },
    measureText() { return { width: 10 }; }
  };
}
const ctx = makeCtx();
ctx.texts = [];
let rafCallback = null;
let rafNextId = 0;
let rafLastId = 0;
// The rAF stub returns ids (like a real browser) so cancelAnimationFrame
// can clear the pending callback — the v0.0.7 loop stops on pause.
function rafStub(cb) { rafCallback = cb; rafLastId = ++rafNextId; return rafLastId; }
function cancelRafStub(id) { if (id === rafLastId) rafCallback = null; }
function runFrames(n) {
  // Drive the engine's own rAF loop manually (16ms frames).
  for (let i = 0; i < n; i++) {
    if (!rafCallback) break;
    const cb = rafCallback; rafCallback = null;
    cb(16 * (i + 1));
  }
}
// Listeners the engine registers, so the tests can fire them like a browser.
const docListeners = {};
const winListeners = {};
const canvasStub = {
  width: 720, height: 1280, style: {},
  getContext: () => ctx,
  addEventListener() {},
  getBoundingClientRect: () => ({ left: 0, top: 0, width: 720, height: 1280 })
};
const store = {};
const sandbox = {
  console, Math, JSON, Date, setTimeout, clearTimeout,
  document: {
    getElementById: () => canvasStub,
    addEventListener: (t, fn) => { (docListeners[t] = docListeners[t] || []).push(fn); },
    createElement: () => ({ getContext: () => ctx }),
    hidden: false,
    visibilityState: 'visible'
  },
  window: {
    addEventListener: (t, fn) => { (winListeners[t] = winListeners[t] || []).push(fn); },
    requestAnimationFrame: rafStub,
    cancelAnimationFrame: cancelRafStub,
    innerWidth: 720, innerHeight: 1280, devicePixelRatio: 1
  },
  localStorage: {
    getItem: k => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: k => { delete store[k]; }
  },
  navigator: {},
  requestAnimationFrame: rafStub,
  cancelAnimationFrame: cancelRafStub
};
sandbox.window.localStorage = sandbox.localStorage;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(src, sandbox);
const O = sandbox.__ONE_ORBIT__;
const G = O.G;

// ---- tiny test runner ----
let passed = 0, failed = 0;
function check(name, cond, extra) {
  if (cond) { passed++; console.log('  ok  ' + name); }
  else { failed++; console.log('FAIL  ' + name + (extra !== undefined ? '  [' + extra + ']' : '')); }
}
function stepN(seconds, dt) {
  dt = dt || 0.05;
  const n = Math.round(seconds / dt);
  for (let i = 0; i < n; i++) O.step(dt);
}
function freshStart() { O.startGame(); }

console.log('ONE ORBIT logic tests — ' + new Date().toISOString());

// 1. boots on the title screen
check('boots in title mode', G.mode === 'title', G.mode);
check('starts with 3 shields after start', (freshStart(), G.shields === 3), G.shields);
check('score 0 at start', G.score === 0);
check('level 1 at start', G.level === 1);
check('one star seeded on the ring', G.starsOnRing.length === 1);

// 2. movement: angle advances with direction and speed (dt is clamped to
// 0.05s per step, like a real frame, so advance in 0.05s increments)
{
  const a0 = G.angle;
  stepN(0.5);
  check('angle advances clockwise while playing', Math.abs((G.angle - a0) - 2.0 * 0.5) < 1e-9, G.angle - a0);
}

// 3. the one button reverses direction
{
  const d0 = G.dir, a0 = G.angle;
  O.onTap();
  check('tap reverses direction', G.dir === -d0);
  O.step(0.5);
  check('angle now moves the other way', G.angle < a0, G.angle - a0);
  O.onTap(); // back to clockwise
  check('tap again restores direction', G.dir === d0);
}

// 4. star collection
{
  freshStart();
  G.starsOnRing = [{ angle: G.angle }];
  const before = G.stars;
  O.step(0.05);
  check('star on player position is collected', G.stars === before + 1 && G.starsOnRing.length === 0, G.stars);
  check('score is stars*10 + survival', G.score === G.stars * 10 + Math.floor(G.time), G.score);
}

// 5. level up every 10 stars
{
  freshStart();
  G.stars = 9; G.starsOnRing = [{ angle: G.angle }];
  const speed0 = G.angSpeed;
  O.step(0.05);
  check('10th star levels up', G.level === 2 && G.stars === 10, 'lv=' + G.level);
  check('speed increases on level up', G.angSpeed > speed0, G.angSpeed);
  check('banner announces the level', G.banner.indexOf('LEVEL 2') === 0, G.banner);
}

// 6. asteroid collision costs a shield + invincibility
{
  freshStart();
  G.asteroids = [{ angle: G.angle, r: 24, drift: 0 }];
  O.step(0.05);
  check('asteroid hit costs one shield', G.shields === 2, G.shields);
  check('invincibility granted after hit', G.inv > 1.0, G.inv);
  O.step(0.05);
  check('no double-hit while invincible', G.shields === 2, G.shields);
  stepN(1.7);
  check('invincibility expires', G.inv <= 0, G.inv);
  G.asteroids = [{ angle: G.angle, r: 24, drift: 0 }]; // player moved on; put a rock back on it
  O.step(0.05);
  check('hit registers again after invincibility', G.shields === 1, G.shields);
}

// 7. game over at 0 shields, best score saved
{
  freshStart();
  G.stars = 5; G.time = 12; G.score = 62;
  G.shields = 1; G.inv = 0;
  G.asteroids = [{ angle: G.angle, r: 24, drift: 0 }];
  O.step(0.05);
  check('0 shields = game over', G.mode === 'over', G.mode);
  check('best score saved to storage', store.oneorbit_best === String(G.score), store.oneorbit_best);
}

// 8. restart guard + restart
{
  O.onTap(); // too soon after game over
  check('tap within 700ms of game over is ignored', G.mode === 'over', G.mode);
  G.overAt = Date.now() - 1000;
  O.onTap();
  check('tap after guard restarts', G.mode === 'playing' && G.shields === 3 && G.score === 0, G.mode);
}

// 9. pause / resume
{
  freshStart();
  O.handleKey('KeyP');
  check('P pauses', G.mode === 'paused', G.mode);
  const a0 = G.angle;
  O.step(1);
  check('angle frozen while paused', G.angle === a0);
  O.onTap();
  check('tap resumes from pause', G.mode === 'playing', G.mode);
  O.togglePause();
  check('togglePause pauses again', G.mode === 'paused');
  O.togglePause();
  check('togglePause resumes', G.mode === 'playing');
}

// 10. mute toggle
{
  const m0 = O.isMuted();
  O.handleKey('KeyM');
  check('M toggles mute', O.isMuted() === !m0);
  O.handleKey('KeyM');
  check('M toggles mute back', O.isMuted() === m0);
}

// 11. gentle first 6 seconds: no asteroids
{
  freshStart();
  stepN(5);
  check('no asteroids in the first 5s', G.asteroids.length === 0, G.asteroids.length);
  stepN(4);
  check('asteroids spawn after the grace period', G.asteroids.length >= 1, G.asteroids.length);
}

// 12. stars keep spawning during play
{
  freshStart();
  G.starsOnRing = [];
  const starsBefore = G.stars;
  stepN(2);
  check('stars spawn during play', G.starsOnRing.length + (G.stars - starsBefore) >= 1,
    'onRing=' + G.starsOnRing.length + ' collected=' + (G.stars - starsBefore));
}

// 13. comets at level 3+
{
  freshStart();
  G.level = 3;
  O.spawnComet();
  check('comet spawns at level 3', G.comets.length === 1);
  G.comets[0].angle = G.angle;
  G.comets[0].r = O.constants.ORBIT_R + 20;
  G.inv = 0;
  O.step(0.05);
  check('comet crossing the ring hits the player', G.shields === 2, G.shields);
}

// 14. drifting asteroids at level 4+
{
  freshStart();
  G.level = 4;
  let drifted = 0;
  for (let i = 0; i < 12; i++) O.spawnAsteroid();
  for (const a of G.asteroids) if (a.drift) drifted++;
  check('some asteroids drift at level 4+', drifted >= 1, drifted + '/' + G.asteroids.length);
  const a0 = G.asteroids.find(a => a.drift).angle;
  O.step(1);
  check('drifting asteroid actually moves', G.asteroids.find(a => a.drift).angle !== a0);
}

// 15. score includes survival seconds (stars collected on the way count too)
{
  freshStart();
  stepN(3.2);
  check('score counts survival time', G.score === G.stars * 10 + Math.floor(G.time), G.score + ' vs ' + G.time + ' stars=' + G.stars);
}

// 16. title tap starts the game (the one button does everything)
{
  G.mode = 'title';
  O.onTap();
  check('tap on title starts the game', G.mode === 'playing', G.mode);
}

// 17. zero external dependencies; no inline scripts in the entry HTMLs
// (Devvit forbids inline <script> and external resources).
{
  check('no external URLs anywhere in engine', !/https?:\/\//.test(src));
  for (const page of ['game.html', 'splash.html']) {
    const html = fs.readFileSync(path.join(DIR, 'src', 'client', page), 'utf8');
    check(page + ' has no inline <script>', !/<script(?![^>]*\bsrc=)[^>]*>/i.test(html));
    check(page + ' has no external URLs', !/https?:\/\//.test(html));
  }
}

// 18. R restarts from game over
{
  freshStart();
  G.shields = 1; G.inv = 0;
  G.asteroids = [{ angle: G.angle, r: 24, drift: 0 }];
  O.step(0.05);
  check('game over again for R test', G.mode === 'over');
  O.handleKey('KeyR');
  check('R restarts from game over', G.mode === 'playing' && G.score === 0, G.mode);
}

// 19. Space key reverses (keyboard = the same one button)
{
  freshStart();
  const d0 = G.dir;
  O.handleKey('Space');
  check('Space reverses direction', G.dir === -d0);
}

// 20. daily seed: same seed -> identical spawn streams
{
  function runSeeded(seed, seconds) {
    O.setSeed(seed);
    freshStart();
    stepN(seconds);
    return {
      asteroids: G.asteroids.map(a => [a.angle.toFixed(6), a.r.toFixed(2)]),
      stars: G.starsOnRing.map(s => s.angle.toFixed(6)),
      comets: G.comets.map(c => c.angle.toFixed(6)),
    };
  }
  const runA = runSeeded(123456, 10);
  const runB = runSeeded(123456, 10);
  check('same seed produces identical spawns', JSON.stringify(runA) === JSON.stringify(runB));
  const runC = runSeeded(654321, 10);
  check('different seed produces different spawns', JSON.stringify(runA) !== JSON.stringify(runC));
  check('seeded run actually spawns asteroids', runA.asteroids.length >= 1, runA.asteroids.length);
}

// 21. reset() re-seeds: a second attempt on the same day replays the stream
{
  O.setSeed(777);
  freshStart();
  stepN(10); // first asteroid spawns ~8.5s in (6s grace + 2.5s timer)
  const first = G.asteroids.map(a => a.angle.toFixed(6)).join(',');
  freshStart(); // reset() re-seeds from the same daily seed
  stepN(10);
  const second = G.asteroids.map(a => a.angle.toFixed(6)).join(',');
  check('restart on same seed replays the spawn stream', first === second && first.length > 0, first);
}

// 22. game-over hook fires with run stats
{
  freshStart();
  let got = null;
  O.setOnGameOver((stats) => { got = stats; });
  G.stars = 4; G.time = 9; G.score = 49;
  G.shields = 1; G.inv = 0;
  G.asteroids = [{ angle: G.angle, r: 24, drift: 0 }];
  O.step(0.05);
  check('game-over hook fires', got !== null);
  check('hook receives run stats', got && got.score === 49 && got.stars === 4 && got.level === 1, JSON.stringify(got));
  O.setOnGameOver(null);
}

// 23. title label is settable and drawn (drives the engine's own rAF loop)
{
  O.setTitleLabel('DAILY · DEC 1, 2026');
  G.mode = 'title';
  ctx.texts = [];
  runFrames(3);
  check('daily title label is drawn', ctx.texts.includes('DAILY · DEC 1, 2026'), ctx.texts.join('|'));
  O.setTitleLabel('SLAPJAM #3 · THEME: ONE BUTTON');
}

// 24. clearSeed restores unseeded randomness
{
  O.setSeed(99);
  check('seed is set', O.getDailySeed() === 99);
  O.clearSeed();
  check('seed clears', O.getDailySeed() === null);
}

// 25. runId: every reset() is a new run (the shell uses it to tell a stale
// game-over handler from the current run)
{
  freshStart();
  const r1 = G.runId;
  freshStart();
  check('reset increments runId', G.runId === r1 + 1, `r1=${r1} r2=${G.runId}`);
  check('runId is a number', typeof G.runId === 'number');
}

// 26. resume grace: the tap that resumes must not also reverse the ship
{
  freshStart();
  const d0 = G.dir;
  O.togglePause();
  check('togglePause pauses', G.mode === 'paused');
  O.onTap(); // resume
  check('tap resumes from pause', G.mode === 'playing');
  O.onTap(); // still inside the 300ms grace window
  check('tap inside resume grace does not reverse', G.dir === d0, 'dir=' + G.dir);
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, O.RESUME_GRACE_MS + 50);
  O.onTap();
  check('tap after the grace window reverses', G.dir === -d0, 'dir=' + G.dir);
  // Same grace applies when resuming via the pause button / P key.
  O.togglePause();
  O.togglePause(); // resume via togglePause
  O.onTap();
  check('grace also applies after togglePause resume', G.dir === -d0, 'dir=' + G.dir);
}

// 27. level banner / HUD brightness (source-level: the canvas stub cannot
// observe intermediate fillStyle/globalAlpha values, and test 17 already
// guards source properties this way)
{
  check('banner keeps full brightness until its last 0.5s', src.includes('G.bannerT * 2'));
  check('HUD stars line is bright', src.includes("rgba(255,255,255,0.85)"));
}

// 28. v0.0.5 tab-switch pause: leaving the page parks the run paused,
// and a frame after a long gap is dropped, not played.
{
  freshStart();
  stepN(1);
  O.pauseGame();
  check('pauseGame pauses a running game', G.mode === 'paused', G.mode);
  const a0 = G.angle;
  O.step(1);
  check('angle frozen after pauseGame', G.angle === a0);
  O.pauseGame();
  check('pauseGame is a no-op when already paused', G.mode === 'paused', G.mode);
  O.onTap(); // resume
  check('resume after pauseGame works', G.mode === 'playing', G.mode);
  // window blur pauses (the second net: the document may never report hidden)
  for (const fn of winListeners.blur || []) fn();
  check('window blur pauses the run', G.mode === 'paused', G.mode);
  O.onTap(); // resume
  // pagehide pauses too
  for (const fn of winListeners.pagehide || []) fn();
  check('pagehide pauses the run', G.mode === 'paused', G.mode);
  O.onTap(); // resume
  // visibilitychange with the document hidden pauses
  sandbox.document.hidden = true;
  for (const fn of docListeners.visibilitychange || []) fn();
  check('visibilitychange hidden pauses the run', G.mode === 'paused', G.mode);
  sandbox.document.hidden = false;
  O.onTap(); // resume
  // A frame after a 5s gap is dropped and parks the run paused: the
  // angle and clock must not move at all.
  runFrames(5); // establish lastT on the rAF loop
  const a1 = G.angle, t1 = G.time;
  const cb = rafCallback;
  rafCallback = null;
  cb(16 * 5 + 5000); // 5s after the last frame
  check('huge frame gap parks the run paused', G.mode === 'paused', G.mode);
  check('huge frame gap does not move the ship', G.angle === a1 && G.time === t1,
    `angle ${a1} -> ${G.angle}, time ${t1} -> ${G.time}`);
  O.onTap();
  check('tap resumes after a gap pause', G.mode === 'playing', G.mode);
}

// 29. v0.0.7 loop-stop + watchdog (Grok + Claude consultation, 2026-12-03):
// pausing stops the rAF loop, the watchdog catches sustained slow frames,
// and resuming resets the clock so the ship cannot jump.
{
  freshStart();
  stepN(0.5);
  // (a) Pausing stops the loop: no pending rAF callback after pauseGame.
  O.pauseGame();
  check('pause stops the rAF loop', rafCallback === null);
  check('pause records a reason', O.getPauseReason() === 'signal', O.getPauseReason());
  // (b) Resuming restarts the loop.
  O.onTap();
  check('resume restarts the rAF loop', rafCallback !== null);
  check('resume after loop stop works', G.mode === 'playing', G.mode);
  // (c) Sustained slow frames (3 x 60ms) park the run paused. Drive the
  // frames manually with explicit timestamps (the resume reset lastT to
  // null, so the first frame is the v0.0.12 clock-sync + forceZeroDt and
  // steps with dt = 0; the slow frames are counted from the second frame).
  let cb = rafCallback; rafCallback = null; cb(1000); // clock-sync, dt=0, lastT=1000
  const t2 = G.time;
  cb = rafCallback; rafCallback = null; cb(1060); // dt=0.06 -> slow 1
  check('one slow frame does not pause yet', G.mode === 'playing', G.mode);
  cb = rafCallback; rafCallback = null; cb(1120); // dt=0.06 -> slow 2
  check('two slow frames do not pause yet', G.mode === 'playing', G.mode);
  cb = rafCallback; rafCallback = null; cb(1180); // dt=0.06 -> slow 3 -> pause
  check('three slow frames park the run paused', G.mode === 'paused', G.mode);
  check('slow-frame pause reason', O.getPauseReason() === 'slow-frames', O.getPauseReason());
  check('slow frames barely advance the clock', G.time - t2 <= 0.11, `time advanced ${G.time - t2}`);
  // (d) Resuming after a watchdog pause resets the clock: a frame with a
  // far-future timestamp must not jump the ship or re-pause it.
  O.onTap();
  const t3 = G.time;
  cb = rafCallback; rafCallback = null;
  cb(100000); // 100s later — must use the first-frame dt, not the gap
  check('resume resets the clock (no jump, no re-pause)',
    G.mode === 'playing' && G.time - t3 < 0.05, `mode=${G.mode} time advanced ${G.time - t3}`);
  // (e) A hidden page parks the run from inside frame() (not just the event).
  sandbox.document.visibilityState = 'hidden';
  cb = rafCallback; rafCallback = null;
  cb(100016);
  check('hidden page in frame() parks the run paused', G.mode === 'paused', G.mode);
  check('hidden pause reason', O.getPauseReason() === 'visibility', O.getPauseReason());
  sandbox.document.visibilityState = 'visible';
  O.onTap();
  check('resume after visibility pause works', G.mode === 'playing', G.mode);
  // (f) A single gap over 0.12s (not just 0.25s) parks the run. The resume
  // reset lastT to null, so the first frame is the v0.0.12 clock-sync and
  // the second is forceZeroDt; the gap is measured from the third frame.
  cb = rafCallback; rafCallback = null; cb(2000); // clock-sync, lastT=2000
  cb = rafCallback; rafCallback = null; cb(2016); // forceZeroDt, dt=0, lastT=2016
  const t4 = G.time;
  cb = rafCallback; rafCallback = null; cb(2216); // dt=0.2 > 0.12 -> pause
  check('0.2s gap parks the run paused', G.mode === 'paused', G.mode);
  check('0.2s gap reason', O.getPauseReason() === 'large-dt', O.getPauseReason());
  check('0.2s gap does not move the ship', G.time === t4, `time ${t4} -> ${G.time}`);
  // (g) togglePause pauses via pauseGame (loop stops) and resumes cleanly.
  O.onTap(); // resume
  O.togglePause();
  check('togglePause pauses and stops the loop', G.mode === 'paused' && rafCallback === null,
    `mode=${G.mode} raf=${rafCallback ? 'set' : 'null'}`);
  check('togglePause pause reason', O.getPauseReason() === 'manual', O.getPauseReason());
  O.togglePause();
  check('togglePause resumes and restarts the loop', G.mode === 'playing' && rafCallback !== null,
    `mode=${G.mode} raf=${rafCallback ? 'set' : 'null'}`);
}

// 30. v0.0.8 no-input watchdog (Grok scheme B, 2026-12-03), tightened to
// 4s in v0.0.9 and to 1.5s in v0.0.10: 1.5s without any pointer/key
// activity while playing parks the run paused. The Worker heartbeat is a
// secondary net now (Blob URL, checked inside frame()); the 1.5s gate is
// the primary net. Timings bracket the 1.5s threshold (2s fires, 1s does
// not). Date.now is mocked in the engine's context so the test controls
// the clock.
{
  const realNow = sandbox.Date.now;
  let fakeNow = realNow();
  sandbox.Date.now = () => fakeNow;
  try {
    freshStart();
    // (a) 2s of silence parks the run paused.
    fakeNow += 2000;
    let cb = rafCallback; rafCallback = null; cb(1000);
    check('2s without input parks the run paused', G.mode === 'paused', G.mode);
    check('no-input pause reason', O.getPauseReason() === 'no-input', O.getPauseReason());
    // (b) A tap resets the clock: resume, 1s pass, tap, 1s more pass —
    // only 1s since the tap, so the run stays live (without the reset it
    // would be 2s since the resume and would pause).
    O.onTap(); // resume (resets the clock)
    fakeNow += 1000;
    O.onTap(); // reverse + reset the clock
    fakeNow += 1000;
    cb = rafCallback; rafCallback = null; cb(1016);
    check('a tap resets the no-input clock', G.mode === 'playing', G.mode);
    // (c) 2s more silence pauses again.
    fakeNow += 2000;
    cb = rafCallback; rafCallback = null; cb(1032);
    check('silence after the tap pauses again', G.mode === 'paused', G.mode);
    check('no-input pause reason again', O.getPauseReason() === 'no-input', O.getPauseReason());
  } finally {
    sandbox.Date.now = realNow;
  }
}

// 31. v0.0.10 resume hardening (Grok + Claude round 4, 2026-12-03): the
// v0.0.9 retest still jumped 90-110° on resume. startLoop now cancels any
// pending rAF before scheduling and arms forceZeroDt, so the first frame
// after a resume steps with dt = 0 and the ship cannot jump.
{
  freshStart();
  runFrames(10); // let the ship move a little
  const angleBeforePause = G.angle;
  O.togglePause();
  check('pause freezes the run', G.mode === 'paused', G.mode);
  O.onTap(); // resume
  check('resume does not move the ship', G.angle === angleBeforePause,
    `angle ${G.angle} vs ${angleBeforePause}`);
  // First frame after resume: dt = 0, angle unchanged (v0.0.12: the null
  // guard syncs the clock and forceZeroDt is consumed on this same frame).
  let cb = rafCallback; rafCallback = null; cb(1000);
  check('first frame after resume steps with dt = 0', G.angle === angleBeforePause,
    `angle ${G.angle} vs ${angleBeforePause}`);
  check('still playing after the resume frame', G.mode === 'playing', G.mode);
  // Second frame: normal small advance only (<= ~12°).
  const angleAfterFirst = G.angle;
  cb = rafCallback; rafCallback = null; cb(1016);
  const moved = Math.abs(G.angle - angleAfterFirst);
  check('second frame advances only a little', moved > 0 && moved < 0.25, `moved ${moved}`);
  // Double startLoop: still exactly one pending callback, no double loop.
  O.startLoop(); O.startLoop();
  check('double startLoop leaves one pending callback', rafCallback !== null,
    rafCallback ? 'set' : 'null');
}

// 32. v0.0.11 rAF heartbeat + hasFocus (Grok + Claude round 5, 2026-12-03):
// the phone test proved the run drifts ~60 deg (~0.5s) after switching
// apps before pausing. A main-thread setInterval pauses when rAF has not
// fired for 180ms (worst case ~260ms), and Hard gate 1 also parks the run
// when the document loses focus after focus was seen (focusSeen guard, so
// a webview that never gives focus never arms it). Date.now is mocked so
// the test controls the clock, as in test 30.
{
  const realNow = sandbox.Date.now;
  let fakeNow = realNow();
  sandbox.Date.now = () => fakeNow;
  try {
    freshStart();
    runFrames(5); // steady state: lastRafT fresh, lastT set
    // (a) 100ms since the last frame: under the 180ms threshold, no pause
    // (also inside the v0.0.12 300ms resume guard).
    fakeNow += 100;
    O.rafHeartbeatTick();
    check('heartbeat does not pause on a fresh rAF', G.mode === 'playing', G.mode);
    // (b) 350ms since the last frame: past the 300ms resume guard and over
    // the 180ms threshold, parks paused.
    fakeNow += 250;
    O.rafHeartbeatTick();
    check('heartbeat pauses when rAF stalls 350ms', G.mode === 'paused', G.mode);
    check('raf-stall pause reason', O.getPauseReason() === 'raf-stall', O.getPauseReason());
    // (c) hasFocus: resume, see focus, then lose it -> parks paused.
    O.onTap(); // resume (resets lastRafT and focusSeen)
    sandbox.document.hasFocus = () => true;
    let cb = rafCallback; rafCallback = null; cb(2000); // sees focus
    check('focus seen while playing', G.mode === 'playing', G.mode);
    sandbox.document.hasFocus = () => false;
    cb = rafCallback; rafCallback = null; cb(2016); // focus lost
    check('focus loss parks the run paused', G.mode === 'paused', G.mode);
    check('focus-loss pause reason', O.getPauseReason() === 'visibility', O.getPauseReason());
    // (d) A webview that never gives focus never arms the check: with
    // hasFocus absent, losing "focus" cannot pause the run.
    delete sandbox.document.hasFocus;
    O.onTap(); // resume again
    cb = rafCallback; rafCallback = null; cb(2032);
    check('no hasFocus stub means no focus pause', G.mode === 'playing', G.mode);
  } finally {
    sandbox.Date.now = realNow;
    delete sandbox.document.hasFocus;
  }
}

// 33. v0.0.12 resume-jump regression fix (Grok + Claude round 6, 2026-12-03):
// the v0.0.11 desktop retest showed resume jumping 67-145 deg (a regression
// from 0-3 deg in v0.0.10). Both advisors blame the rAF heartbeat: it keeps
// running while paused and can force a pause/resume cycle whose second
// resume leaves a stale time base. Merged fix: the first frame after every
// (re)start is a pure clock-sync that never steps (lastT = null guard), and
// the heartbeat is muted for 300ms after a (re)start (resumeGuardUntil).
{
  const realNow = sandbox.Date.now;
  let fakeNow = realNow();
  sandbox.Date.now = () => fakeNow;
  try {
    freshStart();
    runFrames(10);
    const angleBeforePause = G.angle;
    // (a) Double pause/resume cycle (the heartbeat scenario): resume #1,
    // run a few frames, pause again, resume #2. The first frame after
    // resume #2, with a timestamp far in the future (stale clock), must
    // only sync the clock and never step.
    O.togglePause();
    O.onTap(); // resume #1
    let cb = rafCallback; rafCallback = null; cb(1000); // clock-sync + forceZeroDt, dt=0
    cb = rafCallback; rafCallback = null; cb(1016); // first real step
    cb = rafCallback; rafCallback = null; cb(1032); // second real step
    check('resume #1 settles with only a small advance',
      Math.abs(G.angle - angleBeforePause) < 0.25, `moved ${Math.abs(G.angle - angleBeforePause)}`);
    O.togglePause(); // pause again (heartbeat-style second pause)
    const angleBeforeResume2 = G.angle;
    O.onTap(); // resume #2
    cb = rafCallback; rafCallback = null; cb(200000); // huge timestamp jump
    check('first frame after resume #2 never steps (null guard)',
      G.angle === angleBeforeResume2, `angle ${G.angle} vs ${angleBeforeResume2}`);
    const angleAfterSync = G.angle;
    cb = rafCallback; rafCallback = null; cb(200016); // first real step
    const moved2 = Math.abs(G.angle - angleAfterSync);
    check('second frame after resume #2 advances only a little',
      moved2 > 0 && moved2 < 0.25, `moved ${moved2}`);
    // (b) Heartbeat muted for 300ms after the (re)start: lastRafT is stale
    // by 200ms (over the 180ms threshold), but the tick must not pause
    // while the guard window is open.
    fakeNow += 200; // 200ms after resume #2, inside the 300ms guard
    O.rafHeartbeatTick();
    check('heartbeat muted within 300ms of a restart', G.mode === 'playing', G.mode);
    // (c) After the guard expires (400ms after the restart), a stale rAF
    // does pause again (the guard does not permanently disable it).
    fakeNow += 200; // 400ms after resume #2, past the 300ms guard
    O.rafHeartbeatTick();
    check('heartbeat pauses again once the guard expires', G.mode === 'paused', G.mode);
    check('raf-stall pause reason after guard', O.getPauseReason() === 'raf-stall', O.getPauseReason());
  } finally {
    sandbox.Date.now = realNow;
  }
}

console.log('\n' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);

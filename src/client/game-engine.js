/* ONE ORBIT — game engine (Reddit Devvit Web port).
 *
 * Ported verbatim from the Slapjam #3 entry (../../slapjam-3-game/index.html),
 * which stays frozen. The changes are the daily-seed RNG plumbing, a
 * settable title label, a game-over hook, the 2026-12-01 playtest fixes
 * (runId, resume input grace, banner/HUD brightness), the 2026-12-02
 * v0.0.5 tab-switch pause fix (pauseGame, blur/pagehide nets, frame-gap
 * guard), the 2026-12-03 v0.0.7 loop-stop + watchdog fix (pause stops
 * the rAF loop, resume resets the clock, frame hard-gates on visibility /
 * gap / sustained slow frames), the 2026-12-03 v0.0.8 no-input watchdog
 * (8s without any pointer/key activity parks the run paused), and the
 * 2026-12-03 v0.0.9 merged fix (4s no-input gate as the primary net,
 * Worker heartbeat moved into frame() as a Blob-URL secondary, no step
 * while paused, first frame dt = 0) — see scripts/port-engine.py.
 * 2026-12-03 v0.0.10 merged fix (Grok + Claude round 4): resume
 * hardening (cancel-before-schedule, forceZeroDt first frame) and the
 * no-input gate tightened to 1.5s — see scripts/port-engine.py.
 * 2026-12-03 v0.0.11 merged fix (Grok + Claude round 5): rAF heartbeat
 * (setInterval pauses when rAF stalls 180ms) and hasFocus() in Hard
 * gate 1 (focusSeen guard) for the phone app-switch drift — see
 * scripts/port-engine.py.
 * 2026-12-03 v0.0.12 merged fix (Grok + Claude round 6): resume jump
 * regression (67-145 deg) — first frame after a (re)start syncs the
 * clock so dt is 0 (lastT = null guard, falls through so the safety
 * gates still run), and the rAF heartbeat is muted for 300ms after a
 * (re)start (resumeGuardUntil) — see scripts/port-engine.py.
 * Single file, zero external dependencies. All art + audio procedural.
 * Loaded as a classic script from game.html; exposes window.__ONE_ORBIT__.
 */

'use strict';
/*
 * ONE ORBIT — Slapjam #3 (theme: "One Button")
 * A glowing orb circles a planet. You have exactly ONE input: TAP.
 * Tap reverses the orbit direction. Dodge asteroids, collect stars.
 * The same button starts, pauses, resumes and restarts the game.
 * Single file, zero external dependencies. All art + audio procedural.
 */

var W = 720, H = 1280;
var CX = 360, CY = 640;          // planet centre
var PLANET_R = 112;
var ORBIT_R = 300;
var ORB_R = 17;
var TAU = Math.PI * 2;

// ---- daily seed: gameplay randomness can run on a seeded PRNG ----
function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; var t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
var dailySeed = null;   // uint32 when a daily seed is set, else null
var RNG = Math.random;  // gameplay randomness (spawns); cosmetics keep Math.random
function setSeed(seed) { dailySeed = seed >>> 0; RNG = mulberry32(dailySeed); }
function clearSeed() { dailySeed = null; RNG = Math.random; }
var titleLabel = 'SLAPJAM #3 · THEME: ONE BUTTON';
var gameOverHook = null;
function setTitleLabel(s) { titleLabel = String(s); }
function setOnGameOver(fn) { gameOverHook = (typeof fn === 'function') ? fn : null; }
var RESUME_GRACE_MS = 300;  // taps in this window after a resume are ignored
var resumedAt = 0;          // Date.now() of the last resume (paused -> playing)

var canvas = document.getElementById('game');
var ctx = canvas.getContext('2d');

// ---- palettes: one per level, cycled ----
var PALETTES = [
  { bg: '#05060f', planet: '#3b6fd4', planetDark: '#16264d', ring: '#2c3f6e',
    orb: '#7df9ff', star: '#ffe45e', asteroid: '#8a93a6', accent: '#7df9ff', glow: 'rgba(125,249,255,0.35)' },
  { bg: '#0a0512', planet: '#8a4fd4', planetDark: '#2c1445', ring: '#4a2c6e',
    orb: '#ff7ad9', star: '#ffe45e', asteroid: '#9a8aa6', accent: '#ff7ad9', glow: 'rgba(255,122,217,0.35)' },
  { bg: '#03100b', planet: '#2fae7d', planetDark: '#0f3d2c', ring: '#1f5c44',
    orb: '#a5ff6e', star: '#ffe45e', asteroid: '#8aa69a', accent: '#a5ff6e', glow: 'rgba(165,255,110,0.35)' },
  { bg: '#120604', planet: '#d45a3b', planetDark: '#471a10', ring: '#6e3222',
    orb: '#ffb347', star: '#ffe45e', asteroid: '#a6988a', accent: '#ffb347', glow: 'rgba(255,179,71,0.35)' },
  { bg: '#040a18', planet: '#d4b23b', planetDark: '#453a10', ring: '#6e5c22',
    orb: '#fff3a0', star: '#ffe45e', asteroid: '#a6a08a', accent: '#fff3a0', glow: 'rgba(255,243,160,0.35)' }
];
var LEVEL_NAMES = ['DRIFT', 'SWIFT', 'COMETS', 'DRIFTERS', 'PULSE', 'SUPERNOVA'];

function pal() { return PALETTES[(G.level - 1) % PALETTES.length]; }
function levelName() { return LEVEL_NAMES[Math.min(G.level - 1, LEVEL_NAMES.length - 1)]; }

// ---- audio: tiny procedural beeps, created lazily on first tap ----
var audioCtx = null, muted = false;
try { muted = localStorage.getItem('oneorbit_muted') === '1'; } catch (e) { muted = false; }
function ensureAudio() {
  if (audioCtx) return;
  try {
    var AC = window.AudioContext || window.webkitAudioContext;
    if (AC) audioCtx = new AC();
  } catch (e) { audioCtx = null; }
}
function beep(freq, dur, type, vol, delay) {
  if (muted || !audioCtx) return;
  try {
    var t0 = audioCtx.currentTime + (delay || 0);
    var o = audioCtx.createOscillator(), g = audioCtx.createGain();
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t0);
    g.gain.setValueAtTime(vol || 0.12, t0);
    g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
    o.connect(g); g.connect(audioCtx.destination);
    o.start(t0); o.stop(t0 + dur + 0.02);
  } catch (e) { /* audio is best-effort */ }
}
function sfx(name) {
  if (name === 'reverse') beep(340, 0.07, 'square', 0.06);
  else if (name === 'collect') { beep(880, 0.08, 'sine', 0.12); beep(1318, 0.12, 'sine', 0.10, 0.06); }
  else if (name === 'hit') beep(110, 0.25, 'sawtooth', 0.16);
  else if (name === 'level') { beep(523, 0.1, 'sine', 0.12); beep(659, 0.1, 'sine', 0.12, 0.09); beep(784, 0.1, 'sine', 0.12, 0.18); beep(1046, 0.18, 'sine', 0.12, 0.27); }
  else if (name === 'over') { beep(392, 0.2, 'triangle', 0.14); beep(262, 0.3, 'triangle', 0.14, 0.18); beep(165, 0.5, 'triangle', 0.14, 0.4); }
  else if (name === 'start') { beep(523, 0.09, 'sine', 0.12); beep(784, 0.14, 'sine', 0.12, 0.08); }
}

// ---- state ----
var G = {
  mode: 'title',        // title | playing | paused | over
  angle: -Math.PI / 2,  // player position on the orbit
  dir: 1,               // orbit direction: 1 clockwise, -1 counter-clockwise
  angSpeed: 2.0,
  time: 0,              // survival seconds this run
  stars: 0,             // stars collected
  score: 0,
  level: 1,
  shields: 3,
  inv: 0,               // invincibility seconds left
  best: 0,
  asteroids: [],        // {angle, r, drift}
  starsOnRing: [],      // {angle}
  comets: [],           // {angle, r, speed}
  particles: [],        // {x, y, vx, vy, life, maxLife, color, size}
  trail: [],            // {x, y, life}
  asteroidTimer: 2.5,
  starTimer: 0.8,
  cometTimer: 4.0,
  banner: '', bannerT: 0,
  shake: 0, flash: 0,
  overAt: 0,
  blink: 0,
  runId: 0         // increments every reset(); lets the shell tell runs apart
};
try { G.best = parseInt(localStorage.getItem('oneorbit_best') || '0', 10) || 0; } catch (e) { G.best = 0; }

function saveBest() {
  try { localStorage.setItem('oneorbit_best', String(G.best)); } catch (e) { /* ignore */ }
}

// ---- helpers ----
function angDiff(a, b) {
  var d = (a - b) % TAU;
  if (d > Math.PI) d -= TAU;
  if (d < -Math.PI) d += TAU;
  return d;
}
function arcDist(a, b) { return Math.abs(angDiff(a, b)) * ORBIT_R; }
function posOnRing(angle) {
  return { x: CX + Math.cos(angle) * ORBIT_R, y: CY + Math.sin(angle) * ORBIT_R };
}
function randAngleFarFromPlayer(minDist) {
  for (var i = 0; i < 20; i++) {
    var a = RNG() * TAU;
    if (Math.abs(angDiff(a, G.angle)) > minDist) return a;
  }
  return (G.angle + Math.PI) % TAU;
}
function burst(x, y, color, n, speed) {
  for (var i = 0; i < n; i++) {
    var a = Math.random() * TAU, s = (0.4 + Math.random() * 0.6) * (speed || 260);
    G.particles.push({ x: x, y: y, vx: Math.cos(a) * s, vy: Math.sin(a) * s,
      life: 0.5 + Math.random() * 0.4, maxLife: 0.9, color: color, size: 2 + Math.random() * 4 });
  }
}

// ---- spawning ----
function spawnStar() {
  if (G.starsOnRing.length >= 3) return;
  G.starsOnRing.push({ angle: randAngleFarFromPlayer(0.9) });
}
function spawnAsteroid() {
  var cap = Math.min(3 + G.level, 8);
  if (G.asteroids.length >= cap) return;
  var drift = 0;
  if (G.level >= 4 && RNG() < 0.5) drift = (RNG() < 0.5 ? -1 : 1) * (0.1 + RNG() * 0.12);
  G.asteroids.push({ angle: randAngleFarFromPlayer(1.2), r: 20 + RNG() * 10, drift: drift });
}
function spawnComet() {
  G.comets.push({ angle: RNG() * TAU, r: 640, speed: 130 + G.level * 12 });
}

// ---- level ----
function levelUp() {
  G.level++;
  G.angSpeed = Math.min(2.0 + (G.level - 1) * 0.28, 4.2);
  G.banner = 'LEVEL ' + G.level + ' — ' + levelName();
  G.bannerT = 2.0;
  sfx('level');
}

// ---- flow ----
function reset() {
  G.mode = 'playing';
  if (dailySeed !== null) RNG = mulberry32(dailySeed);
  G.runId++;
  resumedAt = 0; // a new run has no resume to be graceful about
  lastInputT = Date.now(); // a new run starts with the player present
  G.angle = -Math.PI / 2;
  G.dir = 1;
  G.angSpeed = 2.0;
  G.time = 0; G.stars = 0; G.score = 0; G.level = 1;
  G.shields = 3; G.inv = 0;
  G.asteroids = []; G.starsOnRing = []; G.comets = [];
  G.particles = []; G.trail = [];
  G.asteroidTimer = 2.5; G.starTimer = 0.8; G.cometTimer = 4.0;
  G.banner = 'LEVEL 1 — ' + levelName(); G.bannerT = 2.0;
  G.shake = 0; G.flash = 0;
  spawnStar();
}
function startGame() { ensureAudio(); reset(); sfx('start'); startLoop(); }
function gameOver() {
  G.mode = 'over';
  G.overAt = Date.now();
  if (G.score > G.best) { G.best = G.score; saveBest(); }
  sfx('over');
  if (gameOverHook) { try { gameOverHook({ score: G.score, stars: G.stars, level: G.level, time: G.time, best: G.best }); } catch (e) {} }
}
function hitPlayer() {
  G.shields--;
  G.inv = 1.6;
  G.shake = 14;
  G.flash = 0.35;
  var p = posOnRing(G.angle);
  burst(p.x, p.y, '#ff5a5a', 22, 320);
  sfx('hit');
  if (G.shields <= 0) gameOver();
}

// ---- the ONE button: context-sensitive ----
// title: start | playing: reverse orbit | paused: resume | over: restart
function onTap() {
  lastInputT = Date.now();
  ensureAudio();
  if (audioCtx && audioCtx.state === 'suspended') { try { audioCtx.resume(); } catch (e) {} }
  if (G.mode === 'title') { startGame(); return; }
  if (G.mode === 'over') {
    if (Date.now() - G.overAt < 700) return; // avoid accidental instant restart
    startGame(); return;
  }
  if (G.mode === 'paused') { G.mode = 'playing'; resumedAt = Date.now(); startLoop(); return; }
  // playing: reverse direction — the whole game (but not within the grace
  // window after a resume: the resume tap itself must not reverse)
  if (Date.now() - resumedAt < RESUME_GRACE_MS) return;
  G.dir *= -1;
  sfx('reverse');
}
function togglePause() {
  if (G.mode === 'playing') pauseGame('manual');
  else if (G.mode === 'paused') { G.mode = 'playing'; resumedAt = Date.now(); lastInputT = Date.now(); startLoop(); }
}
// Pause only, never resumes: safe to call from every 'user is leaving'
// signal (hide / blur / pagehide), from the frame watchdog, and from
// the shell, even twice. Pausing stops the rAF loop entirely (so
// nothing can advance while unseen) and draws once, so the player
// returns to a visible PAUSED overlay ("Tap to resume") instead of
// a stale frame. The reason is kept for debugging (getPauseReason).
var pauseReason = ''; // visibility | large-dt | slow-frames | blur | pagehide | manual | signal | no-input | worker-timeout | freeze | raf-stall
function pauseGame(reason) {
  if (G.mode !== 'playing') return;
  G.mode = 'paused';
  pauseReason = reason || 'signal';
  stopLoop();
  draw();
}
function toggleMute() {
  muted = !muted;
  try { localStorage.setItem('oneorbit_muted', muted ? '1' : '0'); } catch (e) {}
}
function handleKey(code) {
  if (code === 'Space' || code === 'ArrowUp' || code === 'KeyW' || code === 'Enter') { onTap(); return true; }
  if (code === 'KeyP' || code === 'Escape') { togglePause(); return true; }
  if (code === 'KeyM') { toggleMute(); return true; }
  if (code === 'KeyR' && G.mode === 'over') { startGame(); return true; }
  return false;
}

// ---- update ----
function step(dt) {
  if (dt > 0.05) dt = 0.05; // clamp huge frames
  G.blink += dt;
  if (G.bannerT > 0) G.bannerT -= dt;
  if (G.shake > 0) G.shake = Math.max(0, G.shake - dt * 30);
  if (G.flash > 0) G.flash = Math.max(0, G.flash - dt);
  // particles + trail always animate (even on title/over screens)
  for (var i = G.particles.length - 1; i >= 0; i--) {
    var pt = G.particles[i];
    pt.life -= dt; pt.x += pt.vx * dt; pt.y += pt.vy * dt; pt.vx *= 0.98; pt.vy *= 0.98;
    if (pt.life <= 0) G.particles.splice(i, 1);
  }
  for (var j = G.trail.length - 1; j >= 0; j--) {
    G.trail[j].life -= dt;
    if (G.trail[j].life <= 0) G.trail.splice(j, 1);
  }
  if (G.mode !== 'playing') return;

  G.time += dt;
  if (G.inv > 0) G.inv -= dt;
  G.score = G.stars * 10 + Math.floor(G.time);

  // move along the orbit
  G.angle = (G.angle + G.dir * G.angSpeed * dt) % TAU;
  var p = posOnRing(G.angle);
  G.trail.push({ x: p.x, y: p.y, life: 0.35 });
  if (G.trail.length > 26) G.trail.shift();

  // spawning (first 6 seconds are gentle: no asteroids)
  G.starTimer -= dt;
  if (G.starTimer <= 0) { spawnStar(); G.starTimer = 1.6; }
  if (G.time > 6) {
    G.asteroidTimer -= dt;
    if (G.asteroidTimer <= 0) {
      spawnAsteroid();
      G.asteroidTimer = Math.max(0.9, 2.3 - G.level * 0.18);
    }
  }
  if (G.level >= 3) {
    G.cometTimer -= dt;
    if (G.cometTimer <= 0) { spawnComet(); G.cometTimer = Math.max(2.6, 5.0 - G.level * 0.3); }
  }

  // drifting asteroids
  for (var k = 0; k < G.asteroids.length; k++) {
    if (G.asteroids[k].drift) G.asteroids[k].angle = (G.asteroids[k].angle + G.asteroids[k].drift * dt) % TAU;
  }
  // comets fly inward across the ring
  for (var c = G.comets.length - 1; c >= 0; c--) {
    G.comets[c].r -= G.comets[c].speed * dt;
    if (G.comets[c].r < 40) G.comets.splice(c, 1);
  }

  // collect stars
  for (var s = G.starsOnRing.length - 1; s >= 0; s--) {
    if (arcDist(G.starsOnRing[s].angle, G.angle) < 36) {
      var sp = posOnRing(G.starsOnRing[s].angle);
      burst(sp.x, sp.y, '#ffe45e', 12, 200);
      G.starsOnRing.splice(s, 1);
      G.stars++;
      G.score = G.stars * 10 + Math.floor(G.time);
      sfx('collect');
      if (G.stars % 10 === 0) levelUp();
    }
  }

  // collisions (skip while invincible)
  if (G.inv <= 0) {
    for (var a = 0; a < G.asteroids.length; a++) {
      if (arcDist(G.asteroids[a].angle, G.angle) < ORB_R + G.asteroids[a].r - 6) { hitPlayer(); break; }
    }
    if (G.mode === 'playing' && G.inv <= 0) {
      for (var m = 0; m < G.comets.length; m++) {
        if (Math.abs(G.comets[m].r - ORBIT_R) < 34 &&
            Math.abs(angDiff(G.comets[m].angle, G.angle)) * ORBIT_R < 40) { hitPlayer(); break; }
      }
    }
  }
}

// ---- drawing ----
var bgStars = [];
for (var bi = 0; bi < 90; bi++) {
  bgStars.push({ x: Math.random() * W, y: Math.random() * H, r: 0.6 + Math.random() * 1.8, ph: Math.random() * TAU });
}
function drawHeart(x, y, s, filled) {
  ctx.save();
  ctx.translate(x, y); ctx.scale(s / 16, s / 16);
  ctx.beginPath();
  ctx.moveTo(0, 5);
  ctx.bezierCurveTo(-11, -4, -6, -12, 0, -6);
  ctx.bezierCurveTo(6, -12, 11, -4, 0, 5);
  ctx.closePath();
  if (filled) { ctx.fillStyle = '#ff5a7a'; ctx.fill(); }
  else { ctx.strokeStyle = 'rgba(255,255,255,0.35)'; ctx.lineWidth = 2; ctx.stroke(); }
  ctx.restore();
}
function drawStarShape(x, y, r, color, rot) {
  ctx.save(); ctx.translate(x, y); ctx.rotate(rot || 0);
  ctx.beginPath();
  for (var i = 0; i < 10; i++) {
    var rr = (i % 2 === 0) ? r : r * 0.45;
    var a = (i / 10) * TAU - Math.PI / 2;
    if (i === 0) ctx.moveTo(Math.cos(a) * rr, Math.sin(a) * rr);
    else ctx.lineTo(Math.cos(a) * rr, Math.sin(a) * rr);
  }
  ctx.closePath(); ctx.fillStyle = color; ctx.fill();
  ctx.restore();
}
function draw() {
  var P = pal();
  ctx.save();
  if (G.shake > 0) ctx.translate((Math.random() - 0.5) * G.shake, (Math.random() - 0.5) * G.shake);
  ctx.fillStyle = P.bg; ctx.fillRect(-20, -20, W + 40, H + 40);

  // background stars
  for (var i = 0; i < bgStars.length; i++) {
    var bs = bgStars[i];
    ctx.globalAlpha = 0.35 + 0.3 * Math.sin(G.blink * 2 + bs.ph);
    ctx.fillStyle = '#ffffff';
    ctx.beginPath(); ctx.arc(bs.x, bs.y, bs.r, 0, TAU); ctx.fill();
  }
  ctx.globalAlpha = 1;

  // orbit ring
  ctx.beginPath(); ctx.arc(CX, CY, ORBIT_R, 0, TAU);
  ctx.strokeStyle = P.ring; ctx.lineWidth = 3; ctx.setLineDash([4, 14]); ctx.stroke();
  ctx.setLineDash([]);
  ctx.beginPath(); ctx.arc(CX, CY, ORBIT_R, 0, TAU);
  ctx.strokeStyle = P.glow; ctx.lineWidth = 10; ctx.globalAlpha = 0.25; ctx.stroke();
  ctx.globalAlpha = 1;

  // planet
  var grad = ctx.createRadialGradient(CX - 34, CY - 40, 12, CX, CY, PLANET_R);
  grad.addColorStop(0, P.planet); grad.addColorStop(1, P.planetDark);
  ctx.beginPath(); ctx.arc(CX, CY, PLANET_R, 0, TAU); ctx.fillStyle = grad; ctx.fill();
  ctx.beginPath(); ctx.arc(CX, CY, PLANET_R, 0, TAU);
  ctx.strokeStyle = P.glow; ctx.lineWidth = 6; ctx.stroke();
  // craters (fixed spots)
  ctx.fillStyle = 'rgba(0,0,0,0.18)';
  var craters = [[-38, -18, 22], [28, 26, 16], [44, -34, 12], [-8, 44, 14], [8, -6, 9]];
  for (var ci = 0; ci < craters.length; ci++) {
    ctx.beginPath(); ctx.arc(CX + craters[ci][0], CY + craters[ci][1], craters[ci][2], 0, TAU); ctx.fill();
  }

  // stars on the ring
  for (var si = 0; si < G.starsOnRing.length; si++) {
    var sp = posOnRing(G.starsOnRing[si].angle);
    var pulse = 1 + 0.15 * Math.sin(G.blink * 5 + si);
    drawStarShape(sp.x, sp.y, 15 * pulse, P.star, G.blink + si);
  }
  // asteroids
  for (var ai = 0; ai < G.asteroids.length; ai++) {
    var ap = posOnRing(G.asteroids[ai].angle);
    ctx.save(); ctx.translate(ap.x, ap.y); ctx.rotate(G.asteroids[ai].angle * 2);
    ctx.beginPath();
    var r = G.asteroids[ai].r;
    for (var vi = 0; vi < 8; vi++) {
      var va = (vi / 8) * TAU;
      var vr = r * (0.82 + 0.18 * Math.sin(vi * 2.7 + ai));
      if (vi === 0) ctx.moveTo(Math.cos(va) * vr, Math.sin(va) * vr);
      else ctx.lineTo(Math.cos(va) * vr, Math.sin(va) * vr);
    }
    ctx.closePath(); ctx.fillStyle = P.asteroid; ctx.fill();
    ctx.strokeStyle = 'rgba(0,0,0,0.35)'; ctx.lineWidth = 2; ctx.stroke();
    ctx.restore();
  }
  // comets
  for (var mi = 0; mi < G.comets.length; mi++) {
    var cm = G.comets[mi];
    var cxp = CX + Math.cos(cm.angle) * cm.r, cyp = CY + Math.sin(cm.angle) * cm.r;
    var tx = CX + Math.cos(cm.angle) * (cm.r + 46), ty = CY + Math.sin(cm.angle) * (cm.r + 46);
    var cg = ctx.createLinearGradient(cxp, cyp, tx, ty);
    cg.addColorStop(0, 'rgba(255,120,80,0.9)'); cg.addColorStop(1, 'rgba(255,120,80,0)');
    ctx.beginPath(); ctx.moveTo(cxp, cyp); ctx.lineTo(tx, ty);
    ctx.strokeStyle = cg; ctx.lineWidth = 7; ctx.lineCap = 'round'; ctx.stroke();
    ctx.beginPath(); ctx.arc(cxp, cyp, 11, 0, TAU); ctx.fillStyle = '#ffb08a'; ctx.fill();
  }

  // trail
  for (var ti = 0; ti < G.trail.length; ti++) {
    var tr = G.trail[ti];
    ctx.globalAlpha = (tr.life / 0.35) * 0.5;
    ctx.beginPath(); ctx.arc(tr.x, tr.y, ORB_R * 0.55, 0, TAU); ctx.fillStyle = P.orb; ctx.fill();
  }
  ctx.globalAlpha = 1;

  // player orb (blink while invincible)
  if (G.mode !== 'title' && !(G.inv > 0 && Math.floor(G.blink * 12) % 2 === 0)) {
    var pp = posOnRing(G.angle);
    var og = ctx.createRadialGradient(pp.x - 5, pp.y - 6, 2, pp.x, pp.y, ORB_R + 10);
    og.addColorStop(0, '#ffffff'); og.addColorStop(0.45, P.orb); og.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.beginPath(); ctx.arc(pp.x, pp.y, ORB_R + 10, 0, TAU); ctx.fillStyle = og; ctx.fill();
    ctx.beginPath(); ctx.arc(pp.x, pp.y, ORB_R, 0, TAU); ctx.fillStyle = '#ffffff'; ctx.fill();
    ctx.beginPath(); ctx.arc(pp.x, pp.y, ORB_R - 5, 0, TAU); ctx.fillStyle = P.orb; ctx.fill();
  }

  // particles
  for (var pi = 0; pi < G.particles.length; pi++) {
    var pt = G.particles[pi];
    ctx.globalAlpha = Math.max(0, pt.life / pt.maxLife);
    ctx.beginPath(); ctx.arc(pt.x, pt.y, pt.size, 0, TAU); ctx.fillStyle = pt.color; ctx.fill();
  }
  ctx.globalAlpha = 1;

  // HUD
  if (G.mode === 'playing' || G.mode === 'paused') {
    ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 64px system-ui, sans-serif';
    ctx.fillText(String(G.score), CX, 108);
    ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.font = 'bold 26px system-ui, sans-serif';
    ctx.fillText('★ ' + G.stars + '    LV ' + G.level + ' · ' + levelName(), CX, 148);
    for (var hi = 0; hi < 3; hi++) drawHeart(300 + hi * 60, 186, 26, hi < G.shields);
    if (G.bannerT > 0) {
      // Full brightness until the last 0.5s: a fading cyan reads as dark blue on black.
      ctx.globalAlpha = Math.min(1, G.bannerT * 2);
      ctx.fillStyle = P.accent; ctx.font = 'bold 40px system-ui, sans-serif';
      ctx.fillText(G.banner, CX, 300);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = 'rgba(255,255,255,0.55)'; ctx.font = 'bold 24px system-ui, sans-serif';
    ctx.fillText('TAP = REVERSE', CX, 1210);
    ctx.fillStyle = 'rgba(255,255,255,0.35)'; ctx.font = '20px system-ui, sans-serif';
    ctx.fillText('P pause · M mute', CX, 1244);
  }

  // title screen
  if (G.mode === 'title') {
    ctx.textAlign = 'center';
    ctx.fillStyle = 'rgba(5,6,15,0.45)'; ctx.fillRect(0, 180, W, 560);
    ctx.fillStyle = P.accent; ctx.font = 'bold 34px system-ui, sans-serif';
    ctx.fillText(titleLabel, CX, 250);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 108px system-ui, sans-serif';
    ctx.fillText('ONE', CX, 380);
    ctx.fillText('ORBIT', CX, 492);
    ctx.fillStyle = 'rgba(255,255,255,0.75)'; ctx.font = '30px system-ui, sans-serif';
    ctx.fillText('One button. One orbit. One tap', CX, 556);
    ctx.fillText('flips your direction.', CX, 596);
    ctx.fillStyle = P.star; ctx.font = 'bold 28px system-ui, sans-serif';
    ctx.fillText('★ collect stars   ◆ dodge rocks', CX, 668);
    if (Math.floor(G.blink * 1.6) % 2 === 0) {
      ctx.fillStyle = '#ffffff'; ctx.font = 'bold 40px system-ui, sans-serif';
      ctx.fillText('— TAP TO START —', CX, 800);
    }
    if (G.best > 0) {
      ctx.fillStyle = 'rgba(255,255,255,0.6)'; ctx.font = '26px system-ui, sans-serif';
      ctx.fillText('BEST  ' + G.best, CX, 880);
    }
  }

  // pause overlay
  if (G.mode === 'paused') {
    ctx.fillStyle = 'rgba(5,6,15,0.6)'; ctx.fillRect(0, 0, W, H);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 72px system-ui, sans-serif';
    ctx.fillText('PAUSED', CX, 600);
    ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.font = '30px system-ui, sans-serif';
    ctx.fillText('Tap to resume', CX, 660);
  }

  // game over screen
  if (G.mode === 'over') {
    ctx.fillStyle = 'rgba(5,6,15,0.55)'; ctx.fillRect(0, 330, W, 480);
    ctx.textAlign = 'center';
    ctx.fillStyle = '#ff5a7a'; ctx.font = 'bold 76px system-ui, sans-serif';
    ctx.fillText('GAME OVER', CX, 440);
    ctx.fillStyle = '#ffffff'; ctx.font = 'bold 56px system-ui, sans-serif';
    ctx.fillText('SCORE  ' + G.score, CX, 540);
    ctx.fillStyle = 'rgba(255,255,255,0.7)'; ctx.font = '30px system-ui, sans-serif';
    ctx.fillText('★ ' + G.stars + ' stars · reached LV ' + G.level + ' · BEST ' + G.best, CX, 600);
    if (Math.floor(G.blink * 1.6) % 2 === 0) {
      ctx.fillStyle = '#ffffff'; ctx.font = 'bold 38px system-ui, sans-serif';
      ctx.fillText('— TAP TO FLY AGAIN —', CX, 700);
    }
  }

  // red flash on hit
  if (G.flash > 0) {
    ctx.fillStyle = 'rgba(255,40,60,' + (G.flash * 0.5).toFixed(3) + ')';
    ctx.fillRect(-20, -20, W + 40, H + 40);
  }
  ctx.restore();
}

// ---- main loop ----
var lastT = 0;
var rafId = null; // id of the pending rAF callback; null when the loop is stopped
var focusSeen = false; // v0.0.11: true once this run has seen the document
// focused; arms the hasFocus() loss check in Hard gate 1 (a webview that
// never gives focus never arms it, so a false "no focus" cannot pause
// the game under the player's fingers - the v0.0.8 concern).
var lastRafT = 0; // v0.0.11: Date.now() of the last frame() call; the rAF
// heartbeat below pauses when this goes stale.
var resumeGuardUntil = 0; // v0.0.12: Date.now() until which the rAF
// heartbeat must not pause (set on every (re)start, +300ms).
var forceZeroDt = false; // v0.0.10: armed by startLoop, consumed by the
// first frame — that frame steps with dt = 0 even if lastT was not
// reset on this resume path (Grok C / Claude).
// A single frame gap over this long means the loop was suspended (hidden
// tab, throttled rAF, device sleep) — park the run paused at once.
var FRAME_GAP_S = 0.12;
// A frame over this long counts as throttled; this many in a row parks the
// run paused. Background rAF runs ~10fps (dt ~0.1s), which slips past the
// single-gap guard, so the sustained-slow check is what catches it.
var SLOW_FRAME_S = 0.05;
var SLOW_FRAMES_MAX = 3;
var slowFrames = 0;
// v0.0.8 no-input watchdog (see group 12), tightened to 4s in v0.0.9
// (see group 13) and to 1.5s in v0.0.10 (see group 14): 1.5s without
// any pointer/key activity while playing means the player left, however
// the embed reports visibility. Updated on every input (document level,
// so taps on the shell's buttons count too) and on every start / resume.
// 1.5s is the primary net now: the v0.0.9 retest showed the 4s gate
// fires (30s test: +2, no Game Over) but 4s is too slow — the 5s test
// cannot prove an immediate freeze (+22 = ~4s of normal play). Grok
// recommends 1.5s (Claude's strict range is 0.5-1s); 1.5s is the least
// likely to false-pause normal play (a real player taps every 1-2s).
var NO_INPUT_MS = 1500;
var lastInputT = 0; // Date.now() of the last pointer/key activity
// v0.0.9 Worker heartbeat, moved into the engine (see group 13): the
// shell tick() check is gone — two rAF loops meant pauseGame only ever
// stopped one of them. The Worker is an inline Blob URL now: a file
// URL can silently fail to load in the Devvit webview (new Worker()
// does not throw; onerror only flips workerOK false, and the check
// was then skipped forever — fail-open). A beat must arrive within
// 500ms of start or the Worker is declared dead; either way the 4s
// no-input gate above is the primary net, the heartbeat is secondary.
var workerLastBeat = 0; // performance.now() of the last Worker beat
var workerOK = false;
var workerBeatSeen = false;
function initWorker() {
  var src = 'var t=null;self.onmessage=function(e){'
    + 'if(e.data===\'start\'&&t===null)t=setInterval(function(){self.postMessage(\'beat\');},200);'
    + 'if(e.data===\'stop\'&&t!==null){clearInterval(t);t=null;}};';
  try {
    var blob = new Blob([src], { type: 'application/javascript' });
    var w = new Worker(URL.createObjectURL(blob));
    w.onmessage = function () { workerBeatSeen = true; workerLastBeat = performance.now(); };
    w.onerror = function () { workerOK = false; };
    w.postMessage('start');
    workerOK = true;
    workerLastBeat = performance.now();
    setTimeout(function () { if (!workerBeatSeen) workerOK = false; }, 500);
  } catch (e) {
    workerOK = false;
  }
}
function startLoop() {
  // v0.0.10: harden the (re)start. Cancel any pending callback first
  // so a stale rAF can never fire after the clock reset (Grok B /
  // Claude double-loop); then reset the clock and arm forceZeroDt so
  // the first frame steps with dt = 0 no matter which path got here
  // (lastT = 0 alone did not survive every resume path — the v0.0.9
  // retest still jumped 90-110° on resume).
  if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
  lastT = null; // v0.0.12: clock not synced yet; the null guard in frame()
  // turns the first frame after every (re)start into a pure clock-sync
  // that never steps, so a stale dt can never reach the run (Claude A).
  slowFrames = 0;
  forceZeroDt = true;
  lastRafT = Date.now(); // v0.0.11: fresh heartbeat clock, so the interval
  // below cannot false-pause on the first frames after a (re)start.
  focusSeen = false; // v0.0.11: re-arm the hasFocus() check on the next
  // frame that actually sees focus.
  resumeGuardUntil = Date.now() + 300; // v0.0.12: the rAF heartbeat must
  // not pause within 300ms of a (re)start, so a fresh loop can get going
  // before the stall check can fire (Grok step 3).
  if (typeof requestAnimationFrame !== 'function') return;
  rafId = requestAnimationFrame(frame);
}
function stopLoop() {
  if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }
}
function frame(t) {
  rafId = null; // this callback fired; clear before deciding whether to re-schedule
  lastRafT = Date.now(); // v0.0.11: rAF heartbeat - the interval below pauses
  // when this timestamp goes stale (rAF stopped while playing).
  // Hard gate 0 (v0.0.9): Worker heartbeat — no beat for 800ms while
  // playing means the page is hidden. Secondary only: the 1.5s
  // no-input gate below is the primary net (v0.0.10), so a dead Worker
  // can never leave the run unprotected (the v0.0.8 shell check was
  // fail-open).
  if (workerOK && G.mode === 'playing' && performance.now() - workerLastBeat > 800) { pauseGame('worker-timeout'); return; }
  // Hard gate 1: the page is not visible — park the run paused, do not schedule.
  // v0.0.11: also park when the document loses focus, but only after focus
  // was actually seen during this run (focusSeen). Grok: on some Android
  // WebViews hasFocus() flips false slightly before visibilitychange fires.
  if (G.mode === 'playing' && typeof document.hasFocus === 'function' && document.hasFocus()) { focusSeen = true; }
  var pageHidden = document.hidden ||
    (typeof document.visibilityState !== 'undefined' && document.visibilityState !== 'visible') ||
    (focusSeen && typeof document.hasFocus === 'function' && !document.hasFocus());
  if (pageHidden) { pauseGame('visibility'); return; }
  // v0.0.12: first frame after a (re)start only syncs the clock - dt below
  // is 0, so it cannot step with a stale dt no matter how many pause/resume
  // cycles the heartbeat caused (Claude fix A, Grok step 2). Falls through
  // (no early return) so the safety gates below still run on this frame;
  // the playing branch keeps its dt = 0 / forceZeroDt path as a backup.
  if (lastT === null) { lastT = t; }
  if (G.mode === 'playing') {
    // First frame after a (re)start uses dt = 0 (lastT was reset by
    // startLoop): the ship cannot jump on resume (v0.0.9, Grok).
    var dt = lastT ? (t - lastT) / 1000 : 0;
    lastT = t;
    // v0.0.10: force the first frame after a (re)start to dt = 0 even
    // if lastT was not reset on this path (Grok C / Claude). Consumed
    // here, before any gate or step, so a stale dt can never reach the
    // run or trip a spurious large-dt pause.
    if (forceZeroDt) { dt = 0; forceZeroDt = false; }
    // Hard gate 2: a single frame gap too big — park the run paused at once.
    if (dt > FRAME_GAP_S) { pauseGame('large-dt'); return; }
    // Hard gate 3: sustained slow frames (throttled rAF) — park the run paused.
    if (dt > SLOW_FRAME_S) {
      slowFrames++;
      if (slowFrames >= SLOW_FRAMES_MAX) { pauseGame('slow-frames'); return; }
    } else {
      slowFrames = 0;
    }
    // Hard gate 4: no input for a while — the player left, even if the
    // page still reports visible and rAF still runs at full speed.
    // (The Worker heartbeat in the shell is the fast net for this
    // case; this is the engine-side backup when it cannot run.)
    if (Date.now() - lastInputT > NO_INPUT_MS) { pauseGame('no-input'); return; }
    step(Math.min(dt, 0.05));
  } else if (G.mode !== 'paused') {
    // Title / game-over: no run to advance, but keep the ambient
    // animation (particles, twinkling stars) moving and the clock fresh.
    // Paused: step nothing — the run is frozen (v0.0.9).
    step(0.016);
    lastT = t;
  }
  draw();
  // Keep the loop alive unless paused; title / game-over keep their ambient
  // animation, and the loop only ever stops while paused.
  if (G.mode !== 'paused') rafId = requestAnimationFrame(frame);
}
initWorker(); // v0.0.9: Blob-URL heartbeat, liveness-checked (see group 13)
// v0.0.11 rAF heartbeat (Claude's main fix): a main-thread setInterval
// that pauses when rAF has not fired for 180ms. When the app is switched
// away, rAF stops while setInterval keeps ticking for a few hundred ms,
// so this catches the switch ~260ms in (80ms interval + 180ms threshold)
// instead of waiting ~500ms for the OS visibility event. It only fires
// while playing, and normal play refreshes lastRafT every ~16ms, so it
// cannot false-pause a 0.5s no-input pause (the player sometimes does
// not tap for 0.5s). Guarded by typeof so the Node test harness, which
// does not stub setInterval, can still load the engine.
function rafHeartbeatTick() {
  if (Date.now() < resumeGuardUntil) { return; } // v0.0.12: muted for 300ms
  // after a (re)start so a fresh loop can get going (Grok step 3).
  if (G.mode === 'playing' && Date.now() - lastRafT > 180) { pauseGame('raf-stall'); }
}
if (typeof setInterval === 'function') { setInterval(rafHeartbeatTick, 80); }
startLoop();

// ---- input ----
canvas.addEventListener('pointerdown', function (e) { e.preventDefault(); onTap(); });
canvas.addEventListener('touchstart', function (e) { e.preventDefault(); }, { passive: false });
document.addEventListener('keydown', function (e) {
  lastInputT = Date.now();
  if (handleKey(e.code)) e.preventDefault();
});
// Any pointer tap counts as activity too (canvas taps go through onTap,
// but taps on the shell's buttons do not reach it).
document.addEventListener('pointerdown', function () { lastInputT = Date.now(); }, { passive: true });
// The player left the page: park the run paused. visibilitychange
// alone is not enough — in an embedded webview the document may never
// report hidden while the game keeps running, so blur and pagehide
// are second and third nets for the same signal.
document.addEventListener('visibilitychange', function () {
  if (document.hidden) pauseGame('visibility');
});
window.addEventListener('blur', function () { pauseGame('blur'); });
window.addEventListener('pagehide', function () { pauseGame('pagehide'); });
document.addEventListener('freeze', function () { pauseGame('freeze'); }); // v0.0.11: bonus net, usually later than visibility (Grok)

// expose internals for the Node logic test harness
if (typeof globalThis !== 'undefined') {
  globalThis.__ONE_ORBIT__ = {
    G: G, step: step, onTap: onTap, reset: reset, startGame: startGame,
    togglePause: togglePause, toggleMute: toggleMute, handleKey: handleKey,
    spawnStar: spawnStar, spawnAsteroid: spawnAsteroid, spawnComet: spawnComet,
    levelUp: levelUp, hitPlayer: hitPlayer, gameOver: gameOver,
    isMuted: function () { return muted; },
    setSeed: setSeed, clearSeed: clearSeed,
    setTitleLabel: setTitleLabel, setOnGameOver: setOnGameOver,
    getDailySeed: function () { return dailySeed; },
    RESUME_GRACE_MS: RESUME_GRACE_MS,
    NO_INPUT_MS: NO_INPUT_MS,
    pauseGame: pauseGame,
    startLoop: startLoop,
    initWorker: initWorker,
    rafHeartbeatTick: rafHeartbeatTick,
    workerOK: function () { return workerOK; },
    getPauseReason: function () { return pauseReason; },
    constants: { W: W, H: H, ORBIT_R: ORBIT_R, ORB_R: ORB_R }
  };
}

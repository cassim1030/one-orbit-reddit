#!/usr/bin/env python3
"""Port ONE ORBIT's game script (from the Slapjam #3 index.html) to the
Reddit Devvit Web client as src/client/game-engine.js.

The game logic is copied VERBATIM except for these surgical changes:
  1. Seeded RNG for gameplay randomness (spawns): the daily seed makes the
     spawn stream identical for every player on the same UTC day.
     Cosmetic randomness (particles, background stars, screen shake) keeps
     Math.random.
  2. reset() re-seeds from the daily seed, so every attempt on the same day
     starts from the same stream.
  3. The title-screen label becomes settable (default keeps the original
     'SLAPJAM #3 · THEME: ONE BUTTON' text) so the Reddit version can show
     the daily date instead.
  4. A game-over hook (setOnGameOver) so the client shell can submit the
     score and show the daily result card.
  5. setSeed / clearSeed / setTitleLabel / setOnGameOver are exposed on the
     existing __ONE_ORBIT__ object.
  6. Playtest fixes (2026-12-01, Hark via 02's report):
     - runId increments every reset() so the shell can tell a stale
       game-over handler (previous run) from the current run.
     - 300ms input grace after a resume: the resume tap must not reverse.
     - Level banner stays at full brightness until its last 0.5s (a fading
       cyan reads as dark blue on black) and the HUD stars line is brighter.
  7. Playtest fixes (2026-12-02, v0.0.5: tab-switch pause + resume jump):
     - pauseGame() pauses without ever resuming (safe to call twice).
     - blur + pagehide join visibilitychange as pause signals: in an
       embedded webview the document may never report hidden while the
       game keeps running, so one signal alone loses runs.
     - frame() drops any frame whose gap exceeds 0.25s and parks the run
       paused: throttled background frames used to creep the run forward
       0.05s at a time (step()'s clamp) until it died unseen, and the
       ship looked like it jumped half a circle on return.
  8. v0.0.7 (2026-12-03, C after Grok + Claude consultation): the run must
     freeze the moment the player leaves, however the embed throttles rAF.
     Grok (scheme 1) + Claude (schemes 1+2) agree on the core:
     - pauseGame(reason) stops the rAF loop entirely (cancelAnimationFrame),
       records why it paused, and draws once so the player returns to a
       visible PAUSED overlay. Resume (onTap / togglePause / startGame)
       restarts the loop and resets the clock (lastT = 0) so the ship
       cannot jump on return.
     - frame() hard gates: page not visible -> pause; single gap > 0.12s
       -> pause; 3 consecutive frames with dt > 0.05s (throttled rAF) ->
       pause. The loop only re-schedules while not paused.
     - Devvit heartbeat (Claude's idea) dropped: Grok confirmed Devvit has
       no webview-visibility lifecycle event (onUnmount is deprecated) and
       the host interval would be throttled the same way. Wall-clock
       driver deferred (both: a refactor for later).
  9. v0.0.8 (2026-12-03, after Grok + Claude round 2 on the v0.0.7 retest):
     the retest proved the game can run at full 60fps in the background
     with NO visibility signal at all, so all three v0.0.7 gates miss it.
     - Worker heartbeat (Claude's scheme A, the fast net) lives in the
       shell (game.js + public/heartbeat.worker.js): the Worker's timer is
       throttled to ~1fps in the background while main-thread rAF keeps
       running, so a missing beat means hidden. The shell pauses the run
       when no beat arrives for 800ms.
     - Engine-side no-input watchdog (Grok's scheme B, the backup): 8s
       without any pointer/key activity while playing parks the run
       paused. The game is tap-to-reverse, so a real player taps every
       second or two.
     - NOT used: hasFocus() (both advisors only as a supplement; a false
       "no focus" in a native-app webview would pause the game under the
       player's fingers), wall-clock / drift (at full-speed background play
       the gap and the drift are both ~0, so they only catch the throttled
       case v0.0.7 already covers), and the Blocks useInterval heartbeat
       (this is a Devvit Web app, not Blocks — there is no Blocks host).
  10. v0.0.9 (2026-12-03, after Grok + Claude round 3 on the v0.0.8
     retest, merged plan — no more asking Hsiao, just build it):
     the retest proved the Worker heartbeat never fired (either it never
     started in the Devvit webview, or it kept beating at full speed in
     02's cloud browser — the two advisors disagree on which, but agree
     the heartbeat is unreliable there and cannot be the main net), and
     the 8s no-input watchdog DID fire (30s test: 68 = 6 stars + 8s) but
     8s is too slow — the 5s test dies before it can fire.
     - No-input timeout is the primary net now, tightened to 4s for
       verification (a real player taps every second or two).
     - The heartbeat check moves into frame() and the shell tick()
       heartbeat goes away: two rAF loops meant pauseGame only ever
       stopped one of them. The Worker becomes an inline Blob URL with
       a 500ms liveness check (a file URL can silently fail to load:
       new Worker() does not throw, onerror only flips workerOK false,
       and the check was then skipped forever — fail-open).
     - frame() no longer steps while paused (title / game-over keep
       their ambient step); first frame after a (re)start uses dt = 0.
     - NOT changed: hasFocus() (same reason as before), wall-clock /
       drift detection (same reason as before).
  11. v0.0.10 (2026-12-03, after Grok + Claude round 4): resume
     hardening (startLoop cancels any pending rAF before scheduling,
     forceZeroDt makes the first frame step with dt = 0) and the
     no-input gate tightened to 1.5s.
  12. v0.0.11 (2026-12-03, after Grok + Claude round 5 on the v0.0.10
     phone retest): the phone test proved the run drifts ~60 deg (~0.5s)
     after switching apps before pausing - the OS visibility event
     arrives late, and no DOM event fires earlier (both advisors agree;
     freeze fires later, not earlier). The fix is active detection:
     a main-thread setInterval pauses when rAF has not fired for 180ms
     (worst case ~260ms), and Hard gate 1 also parks the run when the
     document loses focus after focus was seen (focusSeen guard, so a
     webview that never gives focus never arms it). freeze is a bonus
     net. NOT changed: FRAME_GAP_S already 0.12, pauseGame already
     cancels rAF, NO_INPUT_MS stays 1.5s.
  13. v0.0.12 (2026-12-03, after Grok + Claude round 6 on the v0.0.11
     desktop retest): resume jumped 67-145 deg (a regression from 0-3
     deg in v0.0.10). Both advisors blame the rAF heartbeat: it keeps
     running while paused and can force a pause/resume cycle whose
     second resume leaves a stale time base, so a later frame eats a
     huge dt. Merged fix: startLoop sets lastT = null and the first
     frame after every (re)start syncs the clock so dt is 0 (it falls
     through so the safety gates still run) (Claude fix A, Grok step 2),
     and the heartbeat is muted for 300ms after a (re)start via
     resumeGuardUntil (Grok step 3). forceZeroDt stays as a backup. NOT changed: the heartbeat itself, hasFocus(),
     freeze, FRAME_GAP_S, NO_INPUT_MS.

Re-run: python3 scripts/port-engine.py
Source (read-only, never modified): ../slapjam-3-game/index.html
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
SRC = ROOT.parent / 'slapjam-3-game' / 'index.html'
DST = ROOT / 'src' / 'client' / 'game-engine.js'

html = SRC.read_text(encoding='utf-8')
m = re.search(r'<script>([\s\S]*?)</script>', html)
if not m:
    sys.exit('FAIL: no <script> block in source index.html')
src = m.group(1)

HEADER = """/* ONE ORBIT — game engine (Reddit Devvit Web port).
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
"""

edits = []


def sub(old, new, label):
    global src
    if old not in src:
        sys.exit(f'FAIL: pattern not found for {label}:\n{old[:120]}')
    src = src.replace(old, new, 1)
    edits.append(label)


# 1. RNG plumbing after TAU.
sub(
    "var TAU = Math.PI * 2;\n",
    "var TAU = Math.PI * 2;\n"
    "\n"
    "// ---- daily seed: gameplay randomness can run on a seeded PRNG ----\n"
    "function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; "
    "var t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; "
    "return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }\n"
    "var dailySeed = null;   // uint32 when a daily seed is set, else null\n"
    "var RNG = Math.random;  // gameplay randomness (spawns); cosmetics keep Math.random\n"
    "function setSeed(seed) { dailySeed = seed >>> 0; RNG = mulberry32(dailySeed); }\n"
    "function clearSeed() { dailySeed = null; RNG = Math.random; }\n"
    "var titleLabel = 'SLAPJAM #3 · THEME: ONE BUTTON';\n"
    "var gameOverHook = null;\n"
    "function setTitleLabel(s) { titleLabel = String(s); }\n"
    "function setOnGameOver(fn) { gameOverHook = (typeof fn === 'function') ? fn : null; }\n",
    'rng-plumbing',
)

# 2. reset() re-seeds so every attempt on the same day starts identically.
sub(
    "function reset() {\n  G.mode = 'playing';\n",
    "function reset() {\n  G.mode = 'playing';\n"
    "  if (dailySeed !== null) RNG = mulberry32(dailySeed);\n",
    'reset-reseed',
)

# 3. Gameplay randomness -> RNG() (spawns only).
sub(
    "    var a = Math.random() * TAU;\n",
    "    var a = RNG() * TAU;\n",
    'randAngleFarFromPlayer',
)
sub(
    "  if (G.level >= 4 && Math.random() < 0.5) drift = (Math.random() < 0.5 ? -1 : 1) * (0.1 + Math.random() * 0.12);\n",
    "  if (G.level >= 4 && RNG() < 0.5) drift = (RNG() < 0.5 ? -1 : 1) * (0.1 + RNG() * 0.12);\n",
    'asteroid-drift',
)
sub(
    "  G.asteroids.push({ angle: randAngleFarFromPlayer(1.2), r: 20 + Math.random() * 10, drift: drift });\n",
    "  G.asteroids.push({ angle: randAngleFarFromPlayer(1.2), r: 20 + RNG() * 10, drift: drift });\n",
    'asteroid-size',
)
sub(
    "  G.comets.push({ angle: Math.random() * TAU, r: 640, speed: 130 + G.level * 12 });\n",
    "  G.comets.push({ angle: RNG() * TAU, r: 640, speed: 130 + G.level * 12 });\n",
    'comet-angle',
)

# 4. Title label becomes settable.
sub(
    "    ctx.fillText('SLAPJAM #3 · THEME: ONE BUTTON', CX, 250);\n",
    "    ctx.fillText(titleLabel, CX, 250);\n",
    'title-label',
)

# 5. Game-over hook.
sub(
    "  if (G.score > G.best) { G.best = G.score; saveBest(); }\n  sfx('over');\n",
    "  if (G.score > G.best) { G.best = G.score; saveBest(); }\n  sfx('over');\n"
    "  if (gameOverHook) { try { gameOverHook({ score: G.score, stars: G.stars, level: G.level, time: G.time, best: G.best }); } catch (e) {} }\n",
    'game-over-hook',
)

# 6. Expose the new functions on __ONE_ORBIT__.
sub(
    "    isMuted: function () { return muted; },\n",
    "    isMuted: function () { return muted; },\n"
    "    setSeed: setSeed, clearSeed: clearSeed,\n"
    "    setTitleLabel: setTitleLabel, setOnGameOver: setOnGameOver,\n"
    "    getDailySeed: function () { return dailySeed; },\n",
    'expose-api',
)

# 7. runId: increments every reset() so the shell can tell runs apart.
sub(
    "  overAt: 0,\n  blink: 0\n};\n",
    "  overAt: 0,\n  blink: 0,\n  runId: 0         // increments every reset(); lets the shell tell runs apart\n};\n",
    'run-id-field',
)
sub(
    "  if (dailySeed !== null) RNG = mulberry32(dailySeed);\n",
    "  if (dailySeed !== null) RNG = mulberry32(dailySeed);\n"
    "  G.runId++;\n"
    "  resumedAt = 0; // a new run has no resume to be graceful about\n",
    'run-id-increment',
)

# 8. Resume grace: the tap that resumes must not also reverse the ship.
sub(
    "function setOnGameOver(fn) { gameOverHook = (typeof fn === 'function') ? fn : null; }\n",
    "function setOnGameOver(fn) { gameOverHook = (typeof fn === 'function') ? fn : null; }\n"
    "var RESUME_GRACE_MS = 300;  // taps in this window after a resume are ignored\n"
    "var resumedAt = 0;          // Date.now() of the last resume (paused -> playing)\n",
    'resume-grace-vars',
)
sub(
    "  if (G.mode === 'paused') { G.mode = 'playing'; return; }\n"
    "  // playing: reverse direction — the whole game\n"
    "  G.dir *= -1;\n",
    "  if (G.mode === 'paused') { G.mode = 'playing'; resumedAt = Date.now(); return; }\n"
    "  // playing: reverse direction — the whole game (but not within the grace\n"
    "  // window after a resume: the resume tap itself must not reverse)\n"
    "  if (Date.now() - resumedAt < RESUME_GRACE_MS) return;\n"
    "  G.dir *= -1;\n",
    'resume-grace-ontap',
)
sub(
    "function togglePause() {\n"
    "  if (G.mode === 'playing') G.mode = 'paused';\n"
    "  else if (G.mode === 'paused') G.mode = 'playing';\n"
    "}\n",
    "function togglePause() {\n"
    "  if (G.mode === 'playing') G.mode = 'paused';\n"
    "  else if (G.mode === 'paused') { G.mode = 'playing'; resumedAt = Date.now(); }\n"
    "}\n",
    'resume-grace-toggle',
)
sub(
    "    getDailySeed: function () { return dailySeed; },\n",
    "    getDailySeed: function () { return dailySeed; },\n"
    "    RESUME_GRACE_MS: RESUME_GRACE_MS,\n",
    'expose-grace',
)

# 9. Level banner: full brightness until its last 0.5s (a fading cyan reads
#    as dark blue on black), and a brighter HUD stars line.
sub(
    "      ctx.globalAlpha = Math.min(1, G.bannerT);\n",
    "      // Full brightness until the last 0.5s: a fading cyan reads as dark blue on black.\n"
    "      ctx.globalAlpha = Math.min(1, G.bannerT * 2);\n",
    'banner-brightness',
)
sub(
    "    ctx.fillStyle = 'rgba(255,255,255,0.65)'; ctx.font = 'bold 26px system-ui, sans-serif';\n",
    "    ctx.fillStyle = 'rgba(255,255,255,0.85)'; ctx.font = 'bold 26px system-ui, sans-serif';\n",
    'hud-brightness',
)

# 10. v0.0.5 tab-switch pause fix (2026-12-02): the run must freeze the
#     moment the player leaves the page, however the embed reports it.
sub(
    "function togglePause() {\n"
    "  if (G.mode === 'playing') G.mode = 'paused';\n"
    "  else if (G.mode === 'paused') { G.mode = 'playing'; resumedAt = Date.now(); }\n"
    "}\n",
    "function togglePause() {\n"
    "  if (G.mode === 'playing') G.mode = 'paused';\n"
    "  else if (G.mode === 'paused') { G.mode = 'playing'; resumedAt = Date.now(); }\n"
    "}\n"
    "// Pause only, never resumes: safe to call from every 'user is leaving'\n"
    "// signal (hide / blur / pagehide) and from the shell, even twice.\n"
    "function pauseGame() {\n"
    "  if (G.mode === 'playing') G.mode = 'paused';\n"
    "}\n",
    'pause-game-fn',
)
sub(
    "document.addEventListener('visibilitychange', function () {\n"
    "  if (document.hidden && G.mode === 'playing') G.mode = 'paused';\n"
    "});\n",
    "// The player left the page: park the run paused. visibilitychange\n"
    "// alone is not enough — in an embedded webview the document may never\n"
    "// report hidden while the game keeps running, so blur and pagehide\n"
    "// are second and third nets for the same signal.\n"
    "document.addEventListener('visibilitychange', function () {\n"
    "  if (document.hidden) pauseGame();\n"
    "});\n"
    "window.addEventListener('blur', function () { pauseGame(); });\n"
    "window.addEventListener('pagehide', function () { pauseGame(); });\n",
    'pause-signals',
)
sub(
    "var lastT = 0;\n"
    "function frame(t) {\n"
    "  var dt = lastT ? (t - lastT) / 1000 : 0.016;\n"
    "  lastT = t;\n"
    "  step(dt);\n"
    "  draw();\n"
    "  requestAnimationFrame(frame);\n"
    "}\n",
    "var lastT = 0;\n"
    "// A frame gap over this long means the loop was suspended (hidden tab,\n"
    "// throttled rAF, device sleep) — see the guard in frame() below.\n"
    "var FRAME_GAP_S = 0.25;\n"
    "function frame(t) {\n"
    "  var dt = lastT ? (t - lastT) / 1000 : 0.016;\n"
    "  lastT = t;\n"
    "  if (dt > FRAME_GAP_S) {\n"
    "    // Drop this frame so the run cannot advance while unseen, and park\n"
    "    // the run paused so the player returns to a frozen game, not a\n"
    "    // game-over screen. step() already clamps one dt to 0.05s, but\n"
    "    // throttled background frames would still creep the run forward\n"
    "    // 0.05s at a time — that creep is what killed runs on tab switches.\n"
    "    pauseGame();\n"
    "    dt = 0;\n"
    "  }\n"
    "  step(dt);\n"
    "  draw();\n"
    "  requestAnimationFrame(frame);\n"
    "}\n",
    'frame-gap-guard',
)
sub(
    "    RESUME_GRACE_MS: RESUME_GRACE_MS,\n",
    "    RESUME_GRACE_MS: RESUME_GRACE_MS,\n"
    "    pauseGame: pauseGame,\n",
    'expose-pause',
)

# 11. v0.0.7 loop-stop + watchdog (2026-12-03, C after Grok + Claude
#     consultation — see the docstring item 8 for the reasoning).
sub(
    "// Pause only, never resumes: safe to call from every 'user is leaving'\n"
    "// signal (hide / blur / pagehide) and from the shell, even twice.\n"
    "function pauseGame() {\n"
    "  if (G.mode === 'playing') G.mode = 'paused';\n"
    "}\n",
    "// Pause only, never resumes: safe to call from every 'user is leaving'\n"
    "// signal (hide / blur / pagehide), from the frame watchdog, and from\n"
    "// the shell, even twice. Pausing stops the rAF loop entirely (so\n"
    "// nothing can advance while unseen) and draws once, so the player\n"
    "// returns to a visible PAUSED overlay (\"Tap to resume\") instead of\n"
    "// a stale frame. The reason is kept for debugging (getPauseReason).\n"
    "var pauseReason = ''; // visibility | large-dt | slow-frames | blur | pagehide | manual | signal\n"
    "function pauseGame(reason) {\n"
    "  if (G.mode !== 'playing') return;\n"
    "  G.mode = 'paused';\n"
    "  pauseReason = reason || 'signal';\n"
    "  stopLoop();\n"
    "  draw();\n"
    "}\n",
    'pause-game-v007',
)
sub(
    "  if (G.mode === 'paused') { G.mode = 'playing'; resumedAt = Date.now(); return; }\n",
    "  if (G.mode === 'paused') { G.mode = 'playing'; resumedAt = Date.now(); startLoop(); return; }\n",
    'ontap-resume-restart',
)
sub(
    "function togglePause() {\n"
    "  if (G.mode === 'playing') G.mode = 'paused';\n"
    "  else if (G.mode === 'paused') { G.mode = 'playing'; resumedAt = Date.now(); }\n"
    "}\n",
    "function togglePause() {\n"
    "  if (G.mode === 'playing') pauseGame('manual');\n"
    "  else if (G.mode === 'paused') { G.mode = 'playing'; resumedAt = Date.now(); startLoop(); }\n"
    "}\n",
    'toggle-pause-v007',
)
sub(
    "function startGame() { ensureAudio(); reset(); sfx('start'); }\n",
    "function startGame() { ensureAudio(); reset(); sfx('start'); startLoop(); }\n",
    'startgame-restart-loop',
)
sub(
    "var lastT = 0;\n"
    "// A frame gap over this long means the loop was suspended (hidden tab,\n"
    "// throttled rAF, device sleep) — see the guard in frame() below.\n"
    "var FRAME_GAP_S = 0.25;\n"
    "function frame(t) {\n"
    "  var dt = lastT ? (t - lastT) / 1000 : 0.016;\n"
    "  lastT = t;\n"
    "  if (dt > FRAME_GAP_S) {\n"
    "    // Drop this frame so the run cannot advance while unseen, and park\n"
    "    // the run paused so the player returns to a frozen game, not a\n"
    "    // game-over screen. step() already clamps one dt to 0.05s, but\n"
    "    // throttled background frames would still creep the run forward\n"
    "    // 0.05s at a time — that creep is what killed runs on tab switches.\n"
    "    pauseGame();\n"
    "    dt = 0;\n"
    "  }\n"
    "  step(dt);\n"
    "  draw();\n"
    "  requestAnimationFrame(frame);\n"
    "}\n"
    "if (typeof requestAnimationFrame === 'function') requestAnimationFrame(frame);\n",
    "var lastT = 0;\n"
    "var rafId = null; // id of the pending rAF callback; null when the loop is stopped\n"
    "// A single frame gap over this long means the loop was suspended (hidden\n"
    "// tab, throttled rAF, device sleep) — park the run paused at once.\n"
    "var FRAME_GAP_S = 0.12;\n"
    "// A frame over this long counts as throttled; this many in a row parks the\n"
    "// run paused. Background rAF runs ~10fps (dt ~0.1s), which slips past the\n"
    "// single-gap guard, so the sustained-slow check is what catches it.\n"
    "var SLOW_FRAME_S = 0.05;\n"
    "var SLOW_FRAMES_MAX = 3;\n"
    "var slowFrames = 0;\n"
    "function startLoop() {\n"
    "  // Reset the clock so the next frame uses the first-frame dt (0.016) —\n"
    "  // this is what stops the ship jumping on resume.\n"
    "  lastT = 0;\n"
    "  slowFrames = 0;\n"
    "  if (rafId !== null) return; // already running\n"
    "  if (typeof requestAnimationFrame !== 'function') return;\n"
    "  rafId = requestAnimationFrame(frame);\n"
    "}\n"
    "function stopLoop() {\n"
    "  if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }\n"
    "}\n"
    "function frame(t) {\n"
    "  rafId = null; // this callback fired; clear before deciding whether to re-schedule\n"
    "  // Hard gate 1: the page is not visible — park the run paused, do not schedule.\n"
    "  var pageHidden = document.hidden ||\n"
    "    (typeof document.visibilityState !== 'undefined' && document.visibilityState !== 'visible');\n"
    "  if (pageHidden) { pauseGame('visibility'); return; }\n"
    "  if (G.mode === 'playing') {\n"
    "    var dt = lastT ? (t - lastT) / 1000 : 0.016;\n"
    "    lastT = t;\n"
    "    // Hard gate 2: a single frame gap too big — park the run paused at once.\n"
    "    if (dt > FRAME_GAP_S) { pauseGame('large-dt'); return; }\n"
    "    // Hard gate 3: sustained slow frames (throttled rAF) — park the run paused.\n"
    "    if (dt > SLOW_FRAME_S) {\n"
    "      slowFrames++;\n"
    "      if (slowFrames >= SLOW_FRAMES_MAX) { pauseGame('slow-frames'); return; }\n"
    "    } else {\n"
    "      slowFrames = 0;\n"
    "    }\n"
    "    step(Math.min(dt, 0.05));\n"
    "  } else {\n"
    "    // Title / game-over / paused: no run to advance, but keep the ambient\n"
    "    // animation (particles, twinkling stars) moving and the clock fresh.\n"
    "    step(0.016);\n"
    "    lastT = t;\n"
    "  }\n"
    "  draw();\n"
    "  // Keep the loop alive unless paused; title / game-over keep their ambient\n"
    "  // animation, and the loop only ever stops while paused.\n"
    "  if (G.mode !== 'paused') rafId = requestAnimationFrame(frame);\n"
    "}\n"
    "startLoop();\n",
    'frame-loop-v007',
)
sub(
    "document.addEventListener('visibilitychange', function () {\n"
    "  if (document.hidden) pauseGame();\n"
    "});\n"
    "window.addEventListener('blur', function () { pauseGame(); });\n"
    "window.addEventListener('pagehide', function () { pauseGame(); });\n",
    "document.addEventListener('visibilitychange', function () {\n"
    "  if (document.hidden) pauseGame('visibility');\n"
    "});\n"
    "window.addEventListener('blur', function () { pauseGame('blur'); });\n"
    "window.addEventListener('pagehide', function () { pauseGame('pagehide'); });\n",
    'pause-signals-reasons',
)
sub(
    "    RESUME_GRACE_MS: RESUME_GRACE_MS,\n"
    "    pauseGame: pauseGame,\n",
    "    RESUME_GRACE_MS: RESUME_GRACE_MS,\n"
    "    pauseGame: pauseGame,\n"
    "    startLoop: startLoop,\n"
    "    getPauseReason: function () { return pauseReason; },\n",
    'expose-loop-v007',
)

# 12. v0.0.8 no-input watchdog (2026-12-03, after Grok + Claude round 2):
# v0.0.7's retest proved the game can run at full 60fps in the background
# with NO visibility signal at all (visibilitychange / blur / pagehide never
# fire, rAF dt stays 0.016) — so all three v0.0.7 hard gates miss it and the
# run dies unseen at the fixed 105-point point. The Worker heartbeat in the
# shell (game.js) is the fast net for that case; this engine-side watchdog
# is the backup when the Worker cannot run. Grok's scheme B: the game is
# tap-to-reverse, a real player taps every second or two, so 8s without any
# pointer/key activity means the player is gone. hasFocus() is NOT used:
# both advisors suggested it only as a supplement, and in a native-app
# webview a false "no focus" during normal play would pause the game
# under the player's fingers. Wall-clock / drift detection is NOT used
# either: at full-speed background play dt is 0.016, so the wall gap and
# the game/wall drift are both ~0 — it only catches the throttled case the
# v0.0.7 gates already cover. The Blocks useInterval heartbeat both
# advisors sketched does not apply here: this is a Devvit Web app
# (devvit.json, src/client + src/server), not Blocks, so there is no
# Blocks host to postMessage from.
sub(
    "var SLOW_FRAMES_MAX = 3;\n"
    "var slowFrames = 0;\n",
    "var SLOW_FRAMES_MAX = 3;\n"
    "var slowFrames = 0;\n"
    "// v0.0.8 no-input watchdog (see group 12): 8s without any pointer/key\n"
    "// activity while playing means the player left, however the embed\n"
    "// reports visibility. Updated on every input (document level, so taps\n"
    "// on the shell's buttons count too) and on every start / resume.\n"
    "var NO_INPUT_MS = 8000;\n"
    "var lastInputT = 0; // Date.now() of the last pointer/key activity\n",
    'no-input-vars',
)
sub(
    "  G.runId++;\n"
    "  resumedAt = 0; // a new run has no resume to be graceful about\n",
    "  G.runId++;\n"
    "  resumedAt = 0; // a new run has no resume to be graceful about\n"
    "  lastInputT = Date.now(); // a new run starts with the player present\n",
    'no-input-reset',
)
sub(
    "function onTap() {\n"
    "  ensureAudio();\n",
    "function onTap() {\n"
    "  lastInputT = Date.now();\n"
    "  ensureAudio();\n",
    'no-input-ontap',
)
sub(
    "  else if (G.mode === 'paused') { G.mode = 'playing'; resumedAt = Date.now(); startLoop(); }\n"
    "}\n"
    "// Pause only, never resumes: safe to call from every 'user is leaving'\n",
    "  else if (G.mode === 'paused') { G.mode = 'playing'; resumedAt = Date.now(); lastInputT = Date.now(); startLoop(); }\n"
    "}\n"
    "// Pause only, never resumes: safe to call from every 'user is leaving'\n",
    'no-input-toggle-resume',
)
sub(
    "var pauseReason = ''; // visibility | large-dt | slow-frames | blur | pagehide | manual | signal\n",
    "var pauseReason = ''; // visibility | large-dt | slow-frames | blur | pagehide | manual | signal | no-input | worker-timeout\n",
    'pause-reason-no-input',
)
sub(
    "    // Hard gate 3: sustained slow frames (throttled rAF) — park the run paused.\n"
    "    if (dt > SLOW_FRAME_S) {\n"
    "      slowFrames++;\n"
    "      if (slowFrames >= SLOW_FRAMES_MAX) { pauseGame('slow-frames'); return; }\n"
    "    } else {\n"
    "      slowFrames = 0;\n"
    "    }\n"
    "    step(Math.min(dt, 0.05));\n",
    "    // Hard gate 3: sustained slow frames (throttled rAF) — park the run paused.\n"
    "    if (dt > SLOW_FRAME_S) {\n"
    "      slowFrames++;\n"
    "      if (slowFrames >= SLOW_FRAMES_MAX) { pauseGame('slow-frames'); return; }\n"
    "    } else {\n"
    "      slowFrames = 0;\n"
    "    }\n"
    "    // Hard gate 4: no input for a while — the player left, even if the\n"
    "    // page still reports visible and rAF still runs at full speed.\n"
    "    // (The Worker heartbeat in the shell is the fast net for this\n"
    "    // case; this is the engine-side backup when it cannot run.)\n"
    "    if (Date.now() - lastInputT > NO_INPUT_MS) { pauseGame('no-input'); return; }\n"
    "    step(Math.min(dt, 0.05));\n",
    'frame-no-input-gate',
)
sub(
    "document.addEventListener('keydown', function (e) {\n"
    "  if (handleKey(e.code)) e.preventDefault();\n"
    "});\n",
    "document.addEventListener('keydown', function (e) {\n"
    "  lastInputT = Date.now();\n"
    "  if (handleKey(e.code)) e.preventDefault();\n"
    "});\n"
    "// Any pointer tap counts as activity too (canvas taps go through onTap,\n"
    "// but taps on the shell's buttons do not reach it).\n"
    "document.addEventListener('pointerdown', function () { lastInputT = Date.now(); }, { passive: true });\n",
    'no-input-listeners',
)
sub(
    "    RESUME_GRACE_MS: RESUME_GRACE_MS,\n"
    "    pauseGame: pauseGame,\n"
    "    startLoop: startLoop,\n",
    "    RESUME_GRACE_MS: RESUME_GRACE_MS,\n"
    "    NO_INPUT_MS: NO_INPUT_MS,\n"
    "    pauseGame: pauseGame,\n"
    "    startLoop: startLoop,\n",
    'expose-no-input-v008',
)

# 13. v0.0.9 merged fix (2026-12-03, after Grok + Claude round 3):
# the v0.0.8 retest proved the Worker heartbeat never fired and the 8s
# no-input watchdog fired but too late (30s test: 68 = 6 stars + 8s).
# Grok and Claude disagree on WHY the heartbeat failed (Grok: the Worker
# kept beating at full speed in 02's cloud browser, so >800ms never held;
# Claude: it never started in the Devvit webview at all) but agree it is
# unreliable there and cannot be the main net. Both agree on the fix:
# make the no-input timeout the hardest gate and shorten it, merge the
# heartbeat check into frame(), and kill the shell tick() heartbeat.
# The 4s gate is the primary net now; the Worker is a Blob-URL secondary
# with a 500ms liveness check. No step while paused; first frame dt = 0.
sub(
    "// v0.0.8 no-input watchdog (see group 12): 8s without any pointer/key\n"
    "// activity while playing means the player left, however the embed\n"
    "// reports visibility. Updated on every input (document level, so taps\n"
    "// on the shell's buttons count too) and on every start / resume.\n"
    "var NO_INPUT_MS = 8000;\n"
    "var lastInputT = 0; // Date.now() of the last pointer/key activity\n",
    "// v0.0.8 no-input watchdog (see group 12), tightened to 4s in v0.0.9\n"
    "// (see group 13): 4s without any pointer/key activity while playing\n"
    "// means the player left, however the embed reports visibility. Updated\n"
    "// on every input (document level, so taps on the shell's buttons count\n"
    "// too) and on every start / resume. 4s is the primary net now: the\n"
    "// v0.0.8 retest showed the 8s gate fires (30s test: 68 = 6 stars + 8s)\n"
    "// but 8s is too slow — the 5s test dies before it can fire.\n"
    "var NO_INPUT_MS = 4000;\n"
    "var lastInputT = 0; // Date.now() of the last pointer/key activity\n"
    "// v0.0.9 Worker heartbeat, moved into the engine (see group 13): the\n"
    "// shell tick() check is gone — two rAF loops meant pauseGame only ever\n"
    "// stopped one of them. The Worker is an inline Blob URL now: a file\n"
    "// URL can silently fail to load in the Devvit webview (new Worker()\n"
    "// does not throw; onerror only flips workerOK false, and the check\n"
    "// was then skipped forever — fail-open). A beat must arrive within\n"
    "// 500ms of start or the Worker is declared dead; either way the 4s\n"
    "// no-input gate above is the primary net, the heartbeat is secondary.\n"
    "var workerLastBeat = 0; // performance.now() of the last Worker beat\n"
    "var workerOK = false;\n"
    "var workerBeatSeen = false;\n"
    "function initWorker() {\n"
    "  var src = 'var t=null;self.onmessage=function(e){'\n"
    "    + 'if(e.data===\\'start\\'&&t===null)t=setInterval(function(){self.postMessage(\\'beat\\');},200);'\n"
    "    + 'if(e.data===\\'stop\\'&&t!==null){clearInterval(t);t=null;}};';\n"
    "  try {\n"
    "    var blob = new Blob([src], { type: 'application/javascript' });\n"
    "    var w = new Worker(URL.createObjectURL(blob));\n"
    "    w.onmessage = function () { workerBeatSeen = true; workerLastBeat = performance.now(); };\n"
    "    w.onerror = function () { workerOK = false; };\n"
    "    w.postMessage('start');\n"
    "    workerOK = true;\n"
    "    workerLastBeat = performance.now();\n"
    "    setTimeout(function () { if (!workerBeatSeen) workerOK = false; }, 500);\n"
    "  } catch (e) {\n"
    "    workerOK = false;\n"
    "  }\n"
    "}\n",
    'no-input-4s-worker',
)
sub(
    "function frame(t) {\n"
    "  rafId = null; // this callback fired; clear before deciding whether to re-schedule\n",
    "function frame(t) {\n"
    "  rafId = null; // this callback fired; clear before deciding whether to re-schedule\n"
    "  // Hard gate 0 (v0.0.9): Worker heartbeat — no beat for 800ms while\n"
    "  // playing means the page is hidden. Secondary only: the 4s no-input\n"
    "  // gate below is the primary net, so a dead Worker can never leave\n"
    "  // the run unprotected (the v0.0.8 shell check was fail-open).\n"
    "  if (workerOK && G.mode === 'playing' && performance.now() - workerLastBeat > 800) { pauseGame('worker-timeout'); return; }\n",
    'frame-heartbeat-gate',
)
sub(
    "  // Reset the clock so the next frame uses the first-frame dt (0.016) —\n"
    "  // this is what stops the ship jumping on resume.\n",
    "  // Reset the clock so the next frame uses the first-frame dt (0) —\n"
    "  // this is what stops the ship jumping on resume (v0.0.9, Grok).\n",
    'startloop-dt0-comment',
)
sub(
    "    var dt = lastT ? (t - lastT) / 1000 : 0.016;\n",
    "    // First frame after a (re)start uses dt = 0 (lastT was reset by\n"
    "    // startLoop): the ship cannot jump on resume (v0.0.9, Grok).\n"
    "    var dt = lastT ? (t - lastT) / 1000 : 0;\n",
    'frame-first-dt-0',
)
sub(
    "  } else {\n"
    "    // Title / game-over / paused: no run to advance, but keep the ambient\n"
    "    // animation (particles, twinkling stars) moving and the clock fresh.\n"
    "    step(0.016);\n"
    "    lastT = t;\n"
    "  }\n",
    "  } else if (G.mode !== 'paused') {\n"
    "    // Title / game-over: no run to advance, but keep the ambient\n"
    "    // animation (particles, twinkling stars) moving and the clock fresh.\n"
    "    // Paused: step nothing — the run is frozen (v0.0.9).\n"
    "    step(0.016);\n"
    "    lastT = t;\n"
    "  }\n",
    'frame-no-paused-step',
)
sub(
    "startLoop();\n"
    "\n"
    "// ---- input ----\n",
    "initWorker(); // v0.0.9: Blob-URL heartbeat, liveness-checked (see group 13)\n"
    "startLoop();\n"
    "\n"
    "// ---- input ----\n",
    'initworker-boot',
)
sub(
    "    RESUME_GRACE_MS: RESUME_GRACE_MS,\n"
    "    NO_INPUT_MS: NO_INPUT_MS,\n"
    "    pauseGame: pauseGame,\n"
    "    startLoop: startLoop,\n",
    "    RESUME_GRACE_MS: RESUME_GRACE_MS,\n"
    "    NO_INPUT_MS: NO_INPUT_MS,\n"
    "    pauseGame: pauseGame,\n"
    "    startLoop: startLoop,\n"
    "    initWorker: initWorker,\n"
    "    workerOK: function () { return workerOK; },\n",
    'expose-worker-v009',
)

# 14. v0.0.10 merged fix (2026-12-03, after Grok + Claude round 4):
# the v0.0.9 retest proved the 4s gate works as the primary net (30s test:
# +2, no Game Over) but resume still jumps 90-110° and the 5s test cannot
# prove an immediate freeze (+22 = ~4s of normal play before the gate).
# Both advisors agree: the jump is multiple frames / a huge dt at resume
# (one frame can turn at most ~12°), the 30s 130° is normal pre-freeze
# movement, and the 5s +22 is expected under a 4s gate. Merged fix:
# (a) harden the resume — cancel any pending rAF before scheduling, arm a
# forceZeroDt flag consumed by the first frame (lastT = 0 alone did not
# survive every resume path); (b) tighten the no-input gate to 1.5s
# (Grok's recommendation; Claude's strict range is 0.5-1s) so the 5s test
# can prove a near-immediate freeze. NOT taken: Grok's step() guard
# (dt > 0.08 -> return) — step() is designed to clamp large dt to 0.05
# and still advance (test 3 relies on O.step(0.5) moving the ship), and
# frame() already clamps dt to 0.05 before calling step(), so the guard
# is redundant here and would break the clamp contract. The 5s acceptance
# is now: no Game Over and a small score increase (<= ~12: 1.5s of play
# plus at most one star); the 30s test the same; pause/resume must jump
# <= 15°.
sub(
    "var lastT = 0;\n"
    "var rafId = null; // id of the pending rAF callback; null when the loop is stopped\n",
    "var lastT = 0;\n"
    "var rafId = null; // id of the pending rAF callback; null when the loop is stopped\n"
    "var forceZeroDt = false; // v0.0.10: armed by startLoop, consumed by the\n"
    "// first frame — that frame steps with dt = 0 even if lastT was not\n"
    "// reset on this resume path (Grok C / Claude).\n",
    'force-zero-dt-var',
)
sub(
    "function startLoop() {\n"
    "  // Reset the clock so the next frame uses the first-frame dt (0) —\n"
    "  // this is what stops the ship jumping on resume (v0.0.9, Grok).\n"
    "  lastT = 0;\n"
    "  slowFrames = 0;\n"
    "  if (rafId !== null) return; // already running\n"
    "  if (typeof requestAnimationFrame !== 'function') return;\n"
    "  rafId = requestAnimationFrame(frame);\n"
    "}\n",
    "function startLoop() {\n"
    "  // v0.0.10: harden the (re)start. Cancel any pending callback first\n"
    "  // so a stale rAF can never fire after the clock reset (Grok B /\n"
    "  // Claude double-loop); then reset the clock and arm forceZeroDt so\n"
    "  // the first frame steps with dt = 0 no matter which path got here\n"
    "  // (lastT = 0 alone did not survive every resume path — the v0.0.9\n"
    "  // retest still jumped 90-110° on resume).\n"
    "  if (rafId !== null) { cancelAnimationFrame(rafId); rafId = null; }\n"
    "  lastT = 0;\n"
    "  slowFrames = 0;\n"
    "  forceZeroDt = true;\n"
    "  if (typeof requestAnimationFrame !== 'function') return;\n"
    "  rafId = requestAnimationFrame(frame);\n"
    "}\n",
    'startloop-harden-v010',
)
sub(
    "    // First frame after a (re)start uses dt = 0 (lastT was reset by\n"
    "    // startLoop): the ship cannot jump on resume (v0.0.9, Grok).\n"
    "    var dt = lastT ? (t - lastT) / 1000 : 0;\n"
    "    lastT = t;\n",
    "    // First frame after a (re)start uses dt = 0 (lastT was reset by\n"
    "    // startLoop): the ship cannot jump on resume (v0.0.9, Grok).\n"
    "    var dt = lastT ? (t - lastT) / 1000 : 0;\n"
    "    lastT = t;\n"
    "    // v0.0.10: force the first frame after a (re)start to dt = 0 even\n"
    "    // if lastT was not reset on this path (Grok C / Claude). Consumed\n"
    "    // here, before any gate or step, so a stale dt can never reach the\n"
    "    // run or trip a spurious large-dt pause.\n"
    "    if (forceZeroDt) { dt = 0; forceZeroDt = false; }\n",
    'frame-consume-force-zero-dt',
)
sub(
    "// v0.0.8 no-input watchdog (see group 12), tightened to 4s in v0.0.9\n"
    "// (see group 13): 4s without any pointer/key activity while playing\n"
    "// means the player left, however the embed reports visibility. Updated\n"
    "// on every input (document level, so taps on the shell's buttons count\n"
    "// too) and on every start / resume. 4s is the primary net now: the\n"
    "// v0.0.8 retest showed the 8s gate fires (30s test: 68 = 6 stars + 8s)\n"
    "// but 8s is too slow — the 5s test dies before it can fire.\n"
    "var NO_INPUT_MS = 4000;\n",
    "// v0.0.8 no-input watchdog (see group 12), tightened to 4s in v0.0.9\n"
    "// (see group 13) and to 1.5s in v0.0.10 (see group 14): 1.5s without\n"
    "// any pointer/key activity while playing means the player left, however\n"
    "// the embed reports visibility. Updated on every input (document level,\n"
    "// so taps on the shell's buttons count too) and on every start / resume.\n"
    "// 1.5s is the primary net now: the v0.0.9 retest showed the 4s gate\n"
    "// fires (30s test: +2, no Game Over) but 4s is too slow — the 5s test\n"
    "// cannot prove an immediate freeze (+22 = ~4s of normal play). Grok\n"
    "// recommends 1.5s (Claude's strict range is 0.5-1s); 1.5s is the least\n"
    "// likely to false-pause normal play (a real player taps every 1-2s).\n"
    "var NO_INPUT_MS = 1500;\n",
    'no-input-1p5s',
)
sub(
    "  // Hard gate 0 (v0.0.9): Worker heartbeat — no beat for 800ms while\n"
    "  // playing means the page is hidden. Secondary only: the 4s no-input\n"
    "  // gate below is the primary net, so a dead Worker can never leave\n"
    "  // the run unprotected (the v0.0.8 shell check was fail-open).\n",
    "  // Hard gate 0 (v0.0.9): Worker heartbeat — no beat for 800ms while\n"
    "  // playing means the page is hidden. Secondary only: the 1.5s\n"
    "  // no-input gate below is the primary net (v0.0.10), so a dead Worker\n"
    "  // can never leave the run unprotected (the v0.0.8 shell check was\n"
    "  // fail-open).\n",
    'heartbeat-gate-comment-1p5s',
)

# 15. v0.0.11 merged fix (2026-12-03, after Grok + Claude round 5 on the
# v0.0.10 phone retest): the phone test proved the run drifts ~60 deg
# (~0.5s) after switching apps before pausing - the OS visibility event
# arrives late, and no DOM event fires earlier (both advisors agree;
# freeze fires later, not earlier). The fix is active detection, not
# waiting for an event:
#   - rAF heartbeat (Claude's main fix): a main-thread setInterval that
#     pauses when rAF has not fired for 180ms. Worst case ~260ms.
#   - hasFocus() in Hard gate 1 (Grok's #1), guarded by focusSeen so a
#     false "no focus" can never pause the game under the player's
#     fingers (the v0.0.8 concern).
#   - freeze listener as a bonus net (Claude; Grok: usually later).
#   - NOT changed: FRAME_GAP_S is already 0.12 (Grok's tighten target),
#     pauseGame already cancels rAF (Grok #3), NO_INPUT_MS stays 1500
#     (both: do not shorten it - a real player sometimes does not tap
#     for 0.5s). Date.now() (not performance.now()) for the heartbeat
#     clock, so the Node test harness, which stubs Date but not
#     performance, can drive the engine.
sub(
    "window.addEventListener('pagehide', function () { pauseGame('pagehide'); });\n",
    "window.addEventListener('pagehide', function () { pauseGame('pagehide'); });\n"
    "document.addEventListener('freeze', function () { pauseGame('freeze'); }); // v0.0.11: bonus net, usually later than visibility (Grok)\n",
    'pause-signal-freeze',
)
sub(
    "var pauseReason = ''; // visibility | large-dt | slow-frames | blur | pagehide | manual | signal | no-input | worker-timeout\n",
    "var pauseReason = ''; // visibility | large-dt | slow-frames | blur | pagehide | manual | signal | no-input | worker-timeout | freeze | raf-stall\n",
    'pause-reason-v0011',
)
sub(
    "var lastT = 0;\n"
    "var rafId = null; // id of the pending rAF callback; null when the loop is stopped\n",
    "var lastT = 0;\n"
    "var rafId = null; // id of the pending rAF callback; null when the loop is stopped\n"
    "var focusSeen = false; // v0.0.11: true once this run has seen the document\n"
    "// focused; arms the hasFocus() loss check in Hard gate 1 (a webview that\n"
    "// never gives focus never arms it, so a false \"no focus\" cannot pause\n"
    "// the game under the player's fingers - the v0.0.8 concern).\n"
    "var lastRafT = 0; // v0.0.11: Date.now() of the last frame() call; the rAF\n"
    "// heartbeat below pauses when this goes stale.\n",
    'raf-heartbeat-vars',
)
sub(
    "  var pageHidden = document.hidden ||\n"
    "    (typeof document.visibilityState !== 'undefined' && document.visibilityState !== 'visible');\n"
    "  if (pageHidden) { pauseGame('visibility'); return; }\n",
    "  // v0.0.11: also park when the document loses focus, but only after focus\n"
    "  // was actually seen during this run (focusSeen). Grok: on some Android\n"
    "  // WebViews hasFocus() flips false slightly before visibilitychange fires.\n"
    "  if (G.mode === 'playing' && typeof document.hasFocus === 'function' && document.hasFocus()) { focusSeen = true; }\n"
    "  var pageHidden = document.hidden ||\n"
    "    (typeof document.visibilityState !== 'undefined' && document.visibilityState !== 'visible') ||\n"
    "    (focusSeen && typeof document.hasFocus === 'function' && !document.hasFocus());\n"
    "  if (pageHidden) { pauseGame('visibility'); return; }\n",
    'frame-hard-gate-1-focus',
)
sub(
    "function frame(t) {\n"
    "  rafId = null; // this callback fired; clear before deciding whether to re-schedule\n",
    "function frame(t) {\n"
    "  rafId = null; // this callback fired; clear before deciding whether to re-schedule\n"
    "  lastRafT = Date.now(); // v0.0.11: rAF heartbeat - the interval below pauses\n"
    "  // when this timestamp goes stale (rAF stopped while playing).\n",
    'frame-raf-heartbeat-stamp',
)
sub(
    "  lastT = 0;\n"
    "  slowFrames = 0;\n"
    "  forceZeroDt = true;\n",
    "  lastT = 0;\n"
    "  slowFrames = 0;\n"
    "  forceZeroDt = true;\n"
    "  lastRafT = Date.now(); // v0.0.11: fresh heartbeat clock, so the interval\n"
    "  // below cannot false-pause on the first frames after a (re)start.\n"
    "  focusSeen = false; // v0.0.11: re-arm the hasFocus() check on the next\n"
    "  // frame that actually sees focus.\n",
    'startloop-raf-heartbeat-reset',
)
sub(
    "initWorker(); // v0.0.9: Blob-URL heartbeat, liveness-checked (see group 13)\n"
    "startLoop();\n",
    "initWorker(); // v0.0.9: Blob-URL heartbeat, liveness-checked (see group 13)\n"
    "// v0.0.11 rAF heartbeat (Claude's main fix): a main-thread setInterval\n"
    "// that pauses when rAF has not fired for 180ms. When the app is switched\n"
    "// away, rAF stops while setInterval keeps ticking for a few hundred ms,\n"
    "// so this catches the switch ~260ms in (80ms interval + 180ms threshold)\n"
    "// instead of waiting ~500ms for the OS visibility event. It only fires\n"
    "// while playing, and normal play refreshes lastRafT every ~16ms, so it\n"
    "// cannot false-pause a 0.5s no-input pause (the player sometimes does\n"
    "// not tap for 0.5s). Guarded by typeof so the Node test harness, which\n"
    "// does not stub setInterval, can still load the engine.\n"
    "function rafHeartbeatTick() {\n"
    "  if (G.mode === 'playing' && Date.now() - lastRafT > 180) { pauseGame('raf-stall'); }\n"
    "}\n"
    "if (typeof setInterval === 'function') { setInterval(rafHeartbeatTick, 80); }\n"
    "startLoop();\n",
    'raf-heartbeat-boot',
)
sub(
    "    initWorker: initWorker,\n",
    "    initWorker: initWorker,\n"
    "    rafHeartbeatTick: rafHeartbeatTick,\n",
    'expose-raf-heartbeat',
)

# ---- group 16: v0.0.12 resume-jump regression fix (Grok + Claude round 6) ----
sub(
    "var lastRafT = 0; // v0.0.11: Date.now() of the last frame() call; the rAF\n"
    "// heartbeat below pauses when this goes stale.\n",
    "var lastRafT = 0; // v0.0.11: Date.now() of the last frame() call; the rAF\n"
    "// heartbeat below pauses when this goes stale.\n"
    "var resumeGuardUntil = 0; // v0.0.12: Date.now() until which the rAF\n"
    "// heartbeat must not pause (set on every (re)start, +300ms).\n",
    'resume-guard-var',
)
sub(
    "  lastT = 0;\n"
    "  slowFrames = 0;\n"
    "  forceZeroDt = true;\n"
    "  lastRafT = Date.now(); // v0.0.11: fresh heartbeat clock, so the interval\n"
    "  // below cannot false-pause on the first frames after a (re)start.\n"
    "  focusSeen = false; // v0.0.11: re-arm the hasFocus() check on the next\n"
    "  // frame that actually sees focus.\n",
    "  lastT = null; // v0.0.12: clock not synced yet; the null guard in frame()\n"
    "  // turns the first frame after every (re)start into a pure clock-sync\n"
    "  // that never steps, so a stale dt can never reach the run (Claude A).\n"
    "  slowFrames = 0;\n"
    "  forceZeroDt = true;\n"
    "  lastRafT = Date.now(); // v0.0.11: fresh heartbeat clock, so the interval\n"
    "  // below cannot false-pause on the first frames after a (re)start.\n"
    "  focusSeen = false; // v0.0.11: re-arm the hasFocus() check on the next\n"
    "  // frame that actually sees focus.\n"
    "  resumeGuardUntil = Date.now() + 300; // v0.0.12: the rAF heartbeat must\n"
    "  // not pause within 300ms of a (re)start, so a fresh loop can get going\n"
    "  // before the stall check can fire (Grok step 3).\n",
    'startloop-v0012-clock-reset',
)
sub(
    "  if (pageHidden) { pauseGame('visibility'); return; }\n"
    "  if (G.mode === 'playing') {\n",
    "  if (pageHidden) { pauseGame('visibility'); return; }\n"
    "  // v0.0.12: first frame after a (re)start only syncs the clock - dt below\n"
    "  // is 0, so it cannot step with a stale dt no matter how many pause/resume\n"
    "  // cycles the heartbeat caused (Claude fix A, Grok step 2). Falls through\n"
    "  // (no early return) so the safety gates below still run on this frame;\n"
    "  // the playing branch keeps its dt = 0 / forceZeroDt path as a backup.\n"
    "  if (lastT === null) { lastT = t; }\n"
    "  if (G.mode === 'playing') {\n",
    'frame-first-frame-clock-sync',
)
sub(
    "function rafHeartbeatTick() {\n"
    "  if (G.mode === 'playing' && Date.now() - lastRafT > 180) { pauseGame('raf-stall'); }\n"
    "}\n",
    "function rafHeartbeatTick() {\n"
    "  if (Date.now() < resumeGuardUntil) { return; } // v0.0.12: muted for 300ms\n"
    "  // after a (re)start so a fresh loop can get going (Grok step 3).\n"
    "  if (G.mode === 'playing' && Date.now() - lastRafT > 180) { pauseGame('raf-stall'); }\n"
    "}\n",
    'resume-jump-v0012',
)

DST.write_text(HEADER + src, encoding='utf-8')
print(f'wrote {DST} ({len(edits)} edits: {", ".join(edits)})')

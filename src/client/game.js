// ONE ORBIT — game entrypoint bootstrap (Devvit Web port).
// Wires the ported engine (game-engine.js, classic script) to the daily
// loop: seeded day, streak + best from the server (localStorage fallback),
// score submission, and the shareable result card.
//
// Playtest fixes (2026-12-01):
// - A stale game-over handler (previous run) can no longer pop its result
//   card over a newer run: every run has an engine runId, and the async
//   submit path only touches the card while its run is still current. The
//   card also shows immediately from local state instead of waiting for
//   the server round-trip (up to 5s).
// - A run interrupted by a tab switch / webview remount is saved to
//   sessionStorage and restored as paused on the next boot.
// - The pause button shows ▶ while paused (what a tap will do next).
// - v0.0.5 (2026-12-02): leaving the page pauses the run (hide / blur /
//   pagehide) and the engine drops any frame after a >0.25s gap, so a
//   throttled background loop can no longer creep the run to game over.
import {
  todayString,
  isValidDateString,
  seedFromDate,
  prettyDate,
  dailyLabel,
  buildResultCard,
  validateScore,
  streakAfter,
} from '../shared/daily.js';
import * as devvit from './devvit.js';
import * as api from './api.js';

const O = window.__ONE_ORBIT__;
const $ = (id) => document.getElementById(id);

const chip = $('daily-chip');
const overlay = $('result-overlay');
const resultText = $('result-text');
const resultBoard = $('result-board');
const resultNote = $('result-note');

// ---- local fallback (server unreachable / logged out) ----
const localStore = {
  get(key) {
    try {
      return JSON.parse(localStorage.getItem(key) || 'null');
    } catch (e) {
      return null;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
    } catch (e) {
      /* ignore */
    }
  },
};

// ---- run snapshot (survive a tab switch / webview remount) ----
// An in-progress run is saved to sessionStorage whenever the game pauses
// or the page hides; the next boot restores it as paused. Finished runs
// and new runs clear it, so a stale snapshot can never resurrect a dead run.
const SNAP_KEY = 'oneorbit_run_snapshot';
function snapshotRun() {
  if (O.G.mode !== 'playing' && O.G.mode !== 'paused') return null;
  const g = O.G;
  return {
    v: 1,
    date,
    mode: g.mode,
    angle: g.angle,
    dir: g.dir,
    angSpeed: g.angSpeed,
    time: g.time,
    stars: g.stars,
    score: g.score,
    level: g.level,
    shields: g.shields,
    inv: g.inv,
    asteroids: g.asteroids,
    starsOnRing: g.starsOnRing,
    comets: g.comets,
    asteroidTimer: g.asteroidTimer,
    starTimer: g.starTimer,
    cometTimer: g.cometTimer,
    banner: g.banner,
    bannerT: g.bannerT,
  };
}
function saveRunSnapshot() {
  const snap = snapshotRun();
  try {
    if (snap) sessionStorage.setItem(SNAP_KEY, JSON.stringify(snap));
    else sessionStorage.removeItem(SNAP_KEY);
  } catch (e) {
    /* storage unavailable — the run just won't survive a remount */
  }
}
function readRunSnapshot() {
  try {
    const raw = sessionStorage.getItem(SNAP_KEY);
    if (!raw) return null;
    const snap = JSON.parse(raw);
    if (!snap || snap.v !== 1 || snap.date !== date) return null;
    return snap;
  } catch (e) {
    return null;
  }
}
function clearRunSnapshot() {
  try {
    sessionStorage.removeItem(SNAP_KEY);
  } catch (e) {
    /* ignore */
  }
}
function restoreRunSnapshot(snap) {
  const g = O.G;
  g.angle = snap.angle;
  g.dir = snap.dir;
  g.angSpeed = snap.angSpeed;
  g.time = snap.time;
  g.stars = snap.stars;
  g.score = snap.score;
  g.level = snap.level;
  g.shields = snap.shields;
  g.inv = snap.inv;
  g.asteroids = snap.asteroids || [];
  g.starsOnRing = snap.starsOnRing || [];
  g.comets = snap.comets || [];
  g.asteroidTimer = snap.asteroidTimer;
  g.starTimer = snap.starTimer;
  g.cometTimer = snap.cometTimer;
  g.banner = snap.banner || '';
  g.bannerT = snap.bannerT || 0;
  g.particles = [];
  g.trail = [];
  g.shake = 0;
  g.flash = 0;
  // The spawn stream restarts from the day seed (the PRNG closure state
  // cannot be serialized); spawns stay fair because they always spawn
  // away from the player.
  O.setSeed(seedFromDate(date));
  g.mode = 'paused'; // restored runs always resume paused
}

let date = todayString();
let streak = 0;
let best = 0;
let serverOnline = false;
let loggedIn = false;
let board = [];

function renderChip() {
  // Short date (no year) so the chip fits narrow screens without the
  // right-hand buttons covering it (v0.0.7: "BES…" truncation on 02's retest).
  chip.textContent = `📅 ${prettyDate(date).replace(/, \d{4}$/, '')}  ·  🔥 ${streak}  ·  BEST ${best}`;
}

function renderBoard(el, rows) {
  el.innerHTML = '';
  if (!rows || rows.length === 0) {
    el.textContent = '';
    return;
  }
  const title = document.createElement('div');
  title.className = 'board-title';
  title.textContent = 'Today’s leaders';
  el.appendChild(title);
  rows.slice(0, 5).forEach((row, i) => {
    const div = document.createElement('div');
    div.className = 'board-row';
    div.textContent = `${i + 1}. ${row.username} — ${row.score}`;
    el.appendChild(div);
  });
}

function hideOverlay() {
  overlay.classList.add('hidden');
}

async function handleGameOver(stats) {
  // This run's id: the async submit below may resolve after a newer run
  // has started (canvas-tap restart), and that stale handler must not
  // touch the new run's screen.
  const runId = O.G.runId;
  const timeMs = Math.round(stats.time * 1000);
  const payload = { date, score: stats.score, stars: stats.stars, level: stats.level, timeMs };
  const prevBest = best;
  let isNewBest = stats.score > prevBest;

  // Show the card immediately from local state. The old code awaited the
  // server round-trip (up to 5s) before showing anything.
  clearRunSnapshot(); // this run is finished; nothing to resume
  best = Math.max(best, stats.score);
  O.G.best = best;
  renderChip();
  resultText.textContent = buildResultCard({
    date,
    score: stats.score,
    stars: stats.stars,
    level: stats.level,
    streak,
    best,
    isNewBest,
  });
  renderBoard(resultBoard, board);
  resultNote.textContent = 'Saving…';
  overlay.classList.remove('hidden');

  // Reconcile with the server. State (streak / best / board) is global
  // and always applies; the card itself only updates while this run is
  // still the current one.
  let note = '';
  if (serverOnline && loggedIn && validateScore(payload).ok) {
    const res = await api.submitResult(payload);
    if (res) {
      streak = res.streak;
      best = res.best;
      isNewBest = res.isNewBest;
      board = res.leaderboard || [];
      note = 'Saved to today’s leaderboard.';
    } else {
      note = 'Couldn’t reach the server — result kept on this device only.';
      best = Math.max(best, stats.score);
    }
  } else if (!loggedIn) {
    note = 'Sign in to Reddit to save your streak and leaderboard score.';
    best = Math.max(best, stats.score);
  } else {
    note = 'Played offline — streak saved on this device only.';
    const rec = localStore.get('oneorbit_streak') || { count: 0, lastDate: null };
    streak = streakAfter(rec.lastDate, rec.count, date);
    localStore.set('oneorbit_streak', { count: streak, lastDate: date });
    best = Math.max(best, stats.score);
  }
  O.G.best = best;
  if (O.G.runId !== runId || O.G.mode !== 'over') return;
  renderChip();
  resultText.textContent = buildResultCard({
    date,
    score: stats.score,
    stars: stats.stars,
    level: stats.level,
    streak,
    best,
    isNewBest,
  });
  renderBoard(resultBoard, board);
  resultNote.textContent = note;
}

async function boot() {
  // 1. The day: this post's date when available, else today (UTC).
  const postDate = await devvit.getPostDate();
  if (postDate && isValidDateString(postDate)) date = postDate;

  // 2. Server state (seed is derived locally too, so the game works even
  //    when the server is unreachable).
  const init = await api.init(date);
  if (init && init.date) {
    serverOnline = true;
    date = init.date;
    loggedIn = !!init.loggedIn;
    streak = init.streak || 0;
    best = init.best || 0;
    board = init.leaderboard || [];
  } else {
    const rec = localStore.get('oneorbit_streak') || { count: 0, lastDate: null };
    streak = rec.lastDate === date ? rec.count : 0;
    best = O.G.best || 0;
  }

  // 3. Engine: daily seed + daily title label + game-over hook.
  O.setSeed(seedFromDate(date));
  O.setTitleLabel(dailyLabel(date));
  O.G.best = best;
  O.setOnGameOver(handleGameOver);
  renderChip();

  // 3b. A run interrupted by a tab switch / webview remount resumes paused.
  const snap = readRunSnapshot();
  if (snap) {
    restoreRunSnapshot(snap);
    hideOverlay();
    renderChip();
  }

  // 4. Buttons.
  $('btn-mute').addEventListener('click', () => {
    O.toggleMute();
    $('btn-mute').textContent = O.isMuted() ? '🔇' : '🔊';
  });
  if (O.isMuted()) $('btn-mute').textContent = '🔇';
  $('btn-pause').addEventListener('click', () => O.togglePause());
  $('btn-copy').addEventListener('click', async () => {
    const r = await devvit.copyText(resultText.textContent);
    devvit.toast(r === 'copied' ? 'Result copied.' : 'Copy failed — long-press the card to copy.');
  });
  $('btn-share').addEventListener('click', async () => {
    const r = await devvit.shareResult(resultText.textContent);
    if (r === 'shared') devvit.toast('Shared.');
    else if (r === 'copied') devvit.toast('Copied — paste it in a comment');
    else if (r === 'failed') devvit.toast('Sharing isn’t available here.');
    // 'cancelled' (user dismissed the share sheet): stay silent.
  });
  $('btn-again').addEventListener('click', () => {
    hideOverlay();
    O.startGame();
  });
  // The overlay background lets taps through to the canvas (pointer-events:
  // none in CSS), so tapping anywhere restarts — there is no separate
  // tap-to-dismiss handler to keep in sync.

  // 5. Lifecycle: park the run paused and save it whenever the player
  // leaves (tab switch / app switch / navigation). The engine pauses on
  // the same signals; the shell pauses too (idempotent) and saves the
  // snapshot synchronously, because rAF stops while hidden and the tick
  // loop below cannot be relied on for this. A saved run is restored as
  // paused on the next boot (3b).
  function pauseAndSave() {
    O.pauseGame();
    saveRunSnapshot();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) pauseAndSave();
  });
  window.addEventListener('blur', pauseAndSave);
  window.addEventListener('pagehide', pauseAndSave);
  document.addEventListener('pageshow', (e) => {
    if (e.persisted && O.G.mode !== 'over') hideOverlay();
  });

  // 5b. Worker heartbeat (v0.0.8). A Web Worker posts 'beat' every 200ms;
  // its timer is throttled to ~1fps in a background tab / webview while
  // the main-thread rAF can keep running at full speed, so a missing beat
  // means the page is hidden — no visibility API needed. tick() below
  // pauses the run when no beat arrives for 800ms. If the Worker cannot
  // start (no Worker support, CSP, missing file), the game still works:
  // workerOK stays false and the engine's own gates (incl. the no-input
  // watchdog) are the fallback. Never auto-resumes: the player taps to
  // continue, as with every other pause.
  let workerLastBeat = 0;
  let workerOK = false;
  try {
    const worker = new Worker('./heartbeat.worker.js');
    worker.onmessage = () => { workerLastBeat = performance.now(); };
    worker.onerror = () => { workerOK = false; };
    worker.postMessage('start');
    workerOK = true;
    workerLastBeat = performance.now();
  } catch (e) {
    workerOK = false;
  }

  // 6. Per-frame shell sync. Keep the chip visible only on the title /
  // game-over screens; while playing the result card must stay hidden (a
  // canvas-tap restart must not leave the previous run's card on screen);
  // a new run clears the superseded snapshot; pausing freezes the run for
  // a remount; the pause button shows what a tap will do next.
  let prevMode = O.G.mode;
  const pauseBtn = $('btn-pause');
  const tick = () => {
    // Worker heartbeat timeout (v0.0.8): no beat for 800ms while playing
    // means the page is hidden — park the run paused (pauseGame is
    // idempotent; the paused branch below saves the snapshot).
    if (workerOK && O.G.mode === 'playing' && performance.now() - workerLastBeat > 800) {
      O.pauseGame('worker-timeout');
    }
    const mode = O.G.mode;
    if (mode === 'playing') {
      hideOverlay();
      if (prevMode !== 'playing') clearRunSnapshot();
    }
    if (mode === 'paused' && prevMode !== 'paused') saveRunSnapshot();
    pauseBtn.textContent = mode === 'paused' ? '▶' : '⏸';
    chip.classList.toggle('hidden', mode !== 'title' && mode !== 'over');
    if (mode === 'title' || mode === 'over') renderChip();
    prevMode = mode;
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

boot();

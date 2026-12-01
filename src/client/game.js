// ONE ORBIT — game entrypoint bootstrap (Devvit Web port).
// Wires the ported engine (game-engine.js, classic script) to the daily
// loop: seeded day, streak + best from the server (localStorage fallback),
// score submission, and the shareable result card.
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

let date = todayString();
let streak = 0;
let best = 0;
let serverOnline = false;
let loggedIn = false;
let board = [];

function renderChip() {
  chip.textContent = `📅 ${prettyDate(date)}  ·  🔥 ${streak}  ·  BEST ${best}`;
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
  const timeMs = Math.round(stats.time * 1000);
  const payload = { date, score: stats.score, stars: stats.stars, level: stats.level, timeMs };
  const prevBest = best;
  let isNewBest = false;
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
      isNewBest = stats.score > prevBest;
    }
  } else if (!loggedIn) {
    note = 'Sign in to Reddit to save your streak and leaderboard score.';
    best = Math.max(best, stats.score);
    isNewBest = stats.score > prevBest;
  } else {
    note = 'Played offline — streak saved on this device only.';
    const rec = localStore.get('oneorbit_streak') || { count: 0, lastDate: null };
    streak = streakAfter(rec.lastDate, rec.count, date);
    localStore.set('oneorbit_streak', { count: streak, lastDate: date });
    best = Math.max(best, stats.score);
    isNewBest = stats.score > prevBest;
  }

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
  resultNote.textContent = note;
  overlay.classList.remove('hidden');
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
    if (r === 'copied') devvit.toast('Result copied — paste it in a comment.');
    else if (r === 'failed') devvit.toast('Sharing isn’t available here.');
  });
  $('btn-again').addEventListener('click', () => {
    hideOverlay();
    O.startGame();
  });
  overlay.addEventListener('pointerdown', (e) => {
    if (e.target === overlay) hideOverlay();
  });
  // Keep the chip visible only on the title / game-over screens.
  const tick = () => {
    const mode = O.G.mode;
    chip.classList.toggle('hidden', mode !== 'title' && mode !== 'over');
    if (mode === 'title' || mode === 'over') renderChip();
    requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

boot();

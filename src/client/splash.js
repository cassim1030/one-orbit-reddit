// ONE ORBIT — splash entrypoint (default, shown inline in the feed).
// Light and fast: cover image, today's date, streak + best, top 3, PLAY.
// PLAY opens the game entrypoint in expanded mode; outside Reddit it just
// navigates to game.html (local preview).
import { todayString, prettyDate } from '../shared/daily.js';
import * as devvit from './devvit.js';
import * as api from './api.js';

async function boot() {
  const date = todayString();
  document.getElementById('splash-date').textContent = `Daily orbit · ${prettyDate(date)}`;

  const statsEl = document.getElementById('splash-stats');
  const boardEl = document.getElementById('splash-board');
  const init = await api.init(date);
  if (init) {
    const bits = [];
    if (init.loggedIn) {
      bits.push(`🔥 ${init.streak || 0}-day streak`);
      bits.push(`Best ${init.best || 0}`);
      if (init.dailyBest) bits.push(`Today ${init.dailyBest}`);
    } else {
      bits.push('Sign in to track your streak');
    }
    statsEl.textContent = bits.join('  ·  ');
    const rows = (init.leaderboard || []).slice(0, 3);
    boardEl.innerHTML = '';
    rows.forEach((row, i) => {
      const li = document.createElement('li');
      li.textContent = `${i + 1}. ${row.username} — ${row.score}`;
      boardEl.appendChild(li);
    });
    if (rows.length === 0) {
      // No scores yet today: say so instead of removing the Top 3 block.
      const li = document.createElement('li');
      li.textContent = 'No scores yet today — be the first';
      boardEl.appendChild(li);
    }
  } else {
    statsEl.textContent = 'Same orbit for everyone, every day.';
    boardEl.remove();
  }

  document.getElementById('btn-play').addEventListener('click', async (event) => {
    const expanded = await devvit.expandToGame(event);
    if (!expanded) window.location.href = './game.html';
  });
}

boot();

// End-to-end test for the built server in local mode (ONE_ORBIT_LOCAL=1).
// Spins up dist/server/index.cjs on a scratch port and exercises the real
// HTTP endpoints: /api/init, /api/result (streaks, validation, leaderboard),
// /api/leaderboard, and the static client pages.
// Run: npm run build && node test/server.test.mjs
'use strict';
const { spawn } = require('node:child_process');
const assert = require('node:assert/strict');

const PORT = 18081;
const BASE = `http://127.0.0.1:${PORT}`;
const TODAY = new Date().toISOString().slice(0, 10);
const YESTERDAY = new Date(Date.now() - 86400000).toISOString().slice(0, 10);

let passed = 0;
function check(name, cond, extra) {
  if (cond) {
    passed++;
    console.log('  ok  ' + name);
  } else {
    console.log('FAIL  ' + name + (extra !== undefined ? '  [' + extra + ']' : ''));
    throw new Error('failed: ' + name);
  }
}

async function req(path, { method = 'GET', headers = {}, body } = {}) {
  const res = await fetch(BASE + path, {
    method,
    headers: { 'Content-Type': 'application/json', ...headers },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    /* not JSON */
  }
  return { status: res.status, json, text };
}

async function main() {
  const child = spawn('node', ['dist/server/index.cjs'], {
    cwd: process.cwd(),
    env: { ...process.env, ONE_ORBIT_LOCAL: '1', PORT: String(PORT) },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let serverLog = '';
  child.stdout.on('data', (d) => { serverLog += d; });
  child.stderr.on('data', (d) => { serverLog += d; });
  const stop = () => {
    try {
      child.kill('SIGTERM');
    } catch {
      /* ignore */
    }
  };
  try {
    // Wait for the server to listen.
    for (let i = 0; i < 50; i++) {
      try {
        await fetch(BASE + '/api/init');
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 200));
      }
      if (i === 49) throw new Error('server did not start:\n' + serverLog);
    }
    console.log('ONE ORBIT server tests — ' + new Date().toISOString());

    // 1. init without a user: logged out, but date + seed are present.
    {
      const r = await req('/api/init');
      check('init returns 200', r.status === 200, r.status);
      check('init date is today (UTC)', r.json.date === TODAY, r.json.date);
      check('init seed is a uint32', Number.isInteger(r.json.seed) && r.json.seed >= 0);
      check('logged out without a user', r.json.loggedIn === false);
      check('leaderboard starts empty', Array.isArray(r.json.leaderboard) && r.json.leaderboard.length === 0);
    }

    // 2. init with a dev user.
    {
      const r = await req('/api/init', { headers: { 'x-dev-user': 'u1' } });
      check('dev user is logged in', r.json.loggedIn === true);
      check('new user streak 0', r.json.streak === 0);
      check('new user best 0', r.json.best === 0);
    }

    // 3. result without a user -> 401.
    {
      const r = await req('/api/result', {
        method: 'POST',
        body: { date: TODAY, score: 62, stars: 5, level: 1, timeMs: 12300 },
      });
      check('result without user is 401', r.status === 401, r.status);
    }

    // 4. first valid run for u1: 5 stars, 12.3s -> 62 points, streak 1.
    {
      const r = await req('/api/result', {
        method: 'POST',
        headers: { 'x-dev-user': 'u1' },
        body: { date: TODAY, score: 62, stars: 5, level: 1, timeMs: 12300 },
      });
      check('first result accepted', r.status === 200, r.status + ' ' + r.text);
      check('first streak is 1', r.json.streak === 1, r.json.streak);
      check('best is 62', r.json.best === 62, r.json.best);
      check('isNewBest true', r.json.isNewBest === true);
      check('rank 1', r.json.rank === 1, r.json.rank);
      check('1 player today', r.json.totalPlayers === 1, r.json.totalPlayers);
    }

    // 5. better run same day: 10 stars, 20.4s -> 120, level 2; streak stays 1.
    {
      const r = await req('/api/result', {
        method: 'POST',
        headers: { 'x-dev-user': 'u1' },
        body: { date: TODAY, score: 120, stars: 10, level: 2, timeMs: 20400 },
      });
      check('second result accepted', r.status === 200, r.status);
      check('streak stays 1 on same day', r.json.streak === 1, r.json.streak);
      check('best updates to 120', r.json.best === 120, r.json.best);
      check('dailyBest is 120', r.json.dailyBest === 120, r.json.dailyBest);
    }

    // 6. implausible scores are rejected.
    {
      const bad1 = await req('/api/result', {
        method: 'POST',
        headers: { 'x-dev-user': 'u1' },
        body: { date: TODAY, score: 999, stars: 0, level: 1, timeMs: 1000 },
      });
      check('inflated score rejected', bad1.status === 400, bad1.status);
      const bad2 = await req('/api/result', {
        method: 'POST',
        headers: { 'x-dev-user': 'u1' },
        body: { date: TODAY, score: 120, stars: 10, level: 3, timeMs: 20000 },
      });
      check('wrong level rejected', bad2.status === 400, bad2.status);
      const bad3 = await req('/api/result', {
        method: 'POST',
        headers: { 'x-dev-user': 'u1' },
        body: { date: '2999-01-01', score: 10, stars: 1, level: 1, timeMs: 1000 },
      });
      check('future date rejected', bad3.status === 400, bad3.status);
    }

    // 7. second player joins the leaderboard.
    {
      const r = await req('/api/result', {
        method: 'POST',
        headers: { 'x-dev-user': 'u2' },
        body: { date: TODAY, score: 25, stars: 2, level: 1, timeMs: 5000 },
      });
      check('u2 rank 2', r.json.rank === 2, r.json.rank);
      check('2 players today', r.json.totalPlayers === 2, r.json.totalPlayers);
      const lb = await req('/api/leaderboard');
      check('leaderboard has 2 rows', lb.json.leaderboard.length === 2, JSON.stringify(lb.json));
      check('leaderboard is sorted desc', lb.json.leaderboard[0].score === 120 && lb.json.leaderboard[1].score === 25);
    }

    // 8. streak across days: u3 plays yesterday, then today -> streak 2.
    {
      const y = await req('/api/result', {
        method: 'POST',
        headers: { 'x-dev-user': 'u3' },
        body: { date: YESTERDAY, score: 30, stars: 2, level: 1, timeMs: 10000 },
      });
      check('yesterday run accepted', y.status === 200, y.status + ' ' + y.text);
      check('yesterday streak is 1', y.json.streak === 1, y.json.streak);
      const t = await req('/api/result', {
        method: 'POST',
        headers: { 'x-dev-user': 'u3' },
        body: { date: TODAY, score: 40, stars: 3, level: 1, timeMs: 10000 },
      });
      check('today streak becomes 2', t.json.streak === 2, t.json.streak);
    }

    // 9. static client pages: no inline scripts, no external URLs.
    for (const page of ['game.html', 'splash.html']) {
      const r = await req('/' + page);
      check(page + ' serves 200', r.status === 200, r.status);
      check(page + ' has no inline <script>', !/<script(?![^>]*\bsrc=)[^>]*>/i.test(r.text));
      check(page + ' has no external URLs', !/https?:\/\//.test(r.text));
    }
    {
      const r = await req('/api/init?date=not-a-date');
      check('bad date param falls back to today', r.json.date === TODAY, r.json.date);
    }

    // 10. test-post menu route is wired (local mode has no subreddit).
    {
      const r = await req('/internal/menu/post-test', { method: 'POST' });
      check('post-test route returns 400 without subreddit', r.status === 400, r.status + ' ' + r.text);
      check('post-test error is no-subreddit', r.json && r.json.error === 'no-subreddit', r.text);
    }

    console.log(`\n${passed} passed`);
  } finally {
    stop();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

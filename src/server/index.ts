// ONE ORBIT — Devvit Web server.
//
// Express app wrapped by createServer() from @devvit/web/server (0.15.6).
// Routes:
//   GET  /api/init?date=YYYY-MM-DD   day seed, streak, best, leaderboard
//   POST /api/result                 submit a finished run (logged-in only)
//   GET  /api/leaderboard?date=...   today's top scores
//   POST /internal/menu/post-daily        moderator menu: post today's game
//   POST /internal/menu/post-test         moderator menu: post a fresh test game
//   POST /internal/scheduler/daily-post   midnight UTC: post today's game
//
// Local mode (ONE_ORBIT_LOCAL=1): in-memory store instead of Redis, static
// files served from dist/client, and a dev-only `x-dev-user` header stands
// in for the Reddit user id. Run with `npm run dev:local`.
import express, { type Request, type Response } from 'express';
import { createServer as nodeCreateServer } from 'node:http';
import { context, createServer } from '@devvit/web/server';
import {
  isValidDateString,
  seedFromDate,
  streakAfter,
  todayString,
  validateScore,
} from '../shared/daily.js';
import { createDailyPost, createTestPost, APP_VERSION } from './dailyPost.js';
import { getStore } from './store.js';

const LOCAL = process.env.ONE_ORBIT_LOCAL === '1';
const PORT = Number(process.env.PORT || 8080);

const app = express();
app.use(express.json());

interface CtxInfo {
  userId?: string;
  username?: string;
  subredditName?: string;
}

/** Request context, tolerant of missing Devvit headers (local mode). */
function ctxInfo(): CtxInfo {
  try {
    return {
      userId: context.userId ?? undefined,
      username: context.username ?? undefined,
      subredditName: context.subredditName ?? undefined,
    };
  } catch {
    return {};
  }
}

/** Dev-only user id for local testing; ignored in production. */
function devUserId(req: Request): string | undefined {
  if (!LOCAL) return undefined;
  const h = req.header('x-dev-user');
  return typeof h === 'string' && h.length > 0 ? h : undefined;
}

function reqDate(req: Request): string {
  const q = typeof req.query.date === 'string' ? req.query.date : '';
  if (q && isValidDateString(q) && q <= todayString()) return q;
  return todayString();
}

// ---- client API ----

app.get('/api/init', async (req: Request, res: Response) => {
  const date = reqDate(req);
  const store = getStore();
  const { userId, username } = ctxInfo();
  const id = userId ?? devUserId(req);
  const base = {
    date,
    seed: seedFromDate(date),
    loggedIn: !!id,
    username: username ?? null,
    streak: 0,
    best: 0,
    dailyBest: 0,
    leaderboard: [] as { username: string; score: number }[],
  };
  if (!id) {
    res.json(base);
    return;
  }
  const user = await store.getUser(id);
  base.streak = user.streak;
  base.best = user.best;
  base.dailyBest = await store.getDailyBest(date, id);
  base.leaderboard = await store.getLeaderboard(date, 5);
  res.json(base);
});

app.post('/api/result', async (req: Request, res: Response) => {
  const { userId, username } = ctxInfo();
  const id = userId ?? devUserId(req);
  if (!id) {
    res.status(401).json({ error: 'login-required' });
    return;
  }
  const body = req.body as { date?: unknown; score?: unknown; stars?: unknown; level?: unknown; timeMs?: unknown };
  const date = typeof body.date === 'string' && isValidDateString(body.date) ? body.date : '';
  if (!date || date > todayString()) {
    res.status(400).json({ error: 'invalid-date' });
    return;
  }
  const run = {
    score: Number(body.score),
    stars: Number(body.stars),
    level: Number(body.level),
    timeMs: Number(body.timeMs),
  };
  const check = validateScore(run);
  if (!check.ok) {
    res.status(400).json({ error: 'invalid-score', reason: check.reason });
    return;
  }
  const store = getStore();
  const user = await store.getUser(id);
  const isNewBest = run.score > user.best;
  const best = Math.max(user.best, run.score);
  const streak = streakAfter(user.lastDate, user.streak, date);
  await store.saveUser(id, { best, streak, lastDate: date, plays: user.plays + 1 });
  if (username) await store.setUsername(id, username);
  const prevDailyBest = await store.getDailyBest(date, id);
  const dailyBest = Math.max(prevDailyBest, run.score);
  await store.setDailyBest(date, id, dailyBest);
  // Leaderboard stores the player's best score for the day.
  await store.setDailyScore(date, id, dailyBest);
  const lb = await store.getLeaderboard(date, 5);
  const rank = await store.getRank(date, id);
  const totalPlayers = await store.getDailyPlayerCount(date);
  res.json({ streak, best, dailyBest, isNewBest, rank, totalPlayers, leaderboard: lb });
});

app.get('/api/leaderboard', async (req: Request, res: Response) => {
  const date = reqDate(req);
  const store = getStore();
  res.json({ date, leaderboard: await store.getLeaderboard(date, 10) });
});

// ---- internal: daily posts ----

async function handleDailyPost(_req: Request, res: Response, toast: boolean): Promise<void> {
  try {
    const store = getStore();
    const { subredditName } = ctxInfo();
    if (!subredditName) {
      res.status(400).json({ error: 'no-subreddit' });
      return;
    }
    const result = await createDailyPost(store, subredditName);
    if (toast) {
      res.json({
        showToast: {
          text: result.skipped
            ? `Today's ONE ORBIT post already exists.`
            : `Posted today's ONE ORBIT.`,
          appearance: 'success',
        },
      });
      return;
    }
    res.json({ ok: true, ...result });
  } catch (err) {
    console.error('daily post failed:', err);
    res.status(500).json({ error: 'daily-post-failed' });
  }
}

app.post('/internal/menu/post-daily', (req: Request, res: Response) => {
  void handleDailyPost(req, res, true);
});

// Fresh test post with the current build (v0.0.6). Bypasses the daily
// once-a-day rule on purpose: after an upload, the retest needs a new post
// so the tester can confirm the version tag before playing.
app.post('/internal/menu/post-test', async (req: Request, res: Response) => {
  try {
    const { subredditName } = ctxInfo();
    if (!subredditName) {
      res.status(400).json({ error: 'no-subreddit' });
      return;
    }
    const result = await createTestPost(subredditName, APP_VERSION);
    res.json({
      showToast: {
        text: `Posted a test game (${APP_VERSION}).`,
        appearance: 'success',
      },
      ...result,
    });
  } catch (err) {
    console.error('test post failed:', err);
    res.status(500).json({ error: 'test-post-failed' });
  }
});

app.post('/internal/scheduler/daily-post', (req: Request, res: Response) => {
  void handleDailyPost(req, res, false);
});

// ---- boot ----

// Devvit's createServer wraps every request in a context built from Devvit
// headers — and throws when the subreddit header is missing. That is fine
// on Reddit (the platform always sends it) but breaks plain local requests,
// so local mode uses a plain Node server instead. The Express app is the
// same either way; ctxInfo() degrades to {} locally and the x-dev-user
// header stands in for the Reddit user id.
const server = LOCAL ? nodeCreateServer(app) : createServer(app);
server.on('error', (err) => console.error('server error:', err));

if (LOCAL) {
  // Local test mode: serve the built client and listen on a fixed port.
  app.use(express.static('dist/client'));
  app.get('/', (_req: Request, res: Response) => res.redirect('/game.html'));
  server.listen(PORT, () => {
    console.log(`ONE ORBIT local server: http://localhost:${PORT}/ (game.html, splash.html)`);
  });
} else {
  // On Reddit the platform owns the socket. The platform always fetches
  // the server at http://webbit.local:<port>/, where <port> is $WEBBIT_PORT
  // or 3000 (see getServerPort() in @devvit/shared-types) — so the server
  // MUST listen on that port. A bare listen() binds a random port, which
  // is why every platform call (install trigger, menu item) failed with
  // "fetch failed" (2026-12-01): nothing was listening on port 3000.
  const webbitPort = Number(process.env.WEBBIT_PORT);
  server.listen(Number.isNaN(webbitPort) ? 3000 : webbitPort);
}

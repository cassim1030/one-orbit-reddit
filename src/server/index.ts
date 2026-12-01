// ONE ORBIT — Devvit Web server.
//
// Express app wrapped by createServer() from @devvit/web/server (0.15.6).
// Routes:
//   GET  /api/init?date=YYYY-MM-DD   day seed, streak, best, leaderboard
//   POST /api/result                 submit a finished run (logged-in only)
//   GET  /api/leaderboard?date=...   today's top scores
//   POST /internal/menu/post-daily        moderator menu: post today's game
//   POST /internal/scheduler/daily-post   midnight UTC: post today's game
//   POST /internal/triggers/on-app-install  first post on install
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
import { createDailyPost } from './dailyPost.js';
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

app.post('/internal/scheduler/daily-post', (req: Request, res: Response) => {
  void handleDailyPost(req, res, false);
});

app.post('/internal/triggers/on-app-install', async (_req: Request, res: Response) => {
  // Install trigger: attempt today's post, but NEVER fail the install.
  // Posting can fail while the app is still being installed (the app
  // cannot post to a subreddit it is not installed in yet), so any error
  // is logged and swallowed. The first post then comes from the midnight
  // scheduler or the moderator menu item ("Post today's ONE ORBIT").
  try {
    const store = getStore();
    const { subredditName } = ctxInfo();
    if (subredditName) {
      await createDailyPost(store, subredditName);
    }
  } catch (err) {
    console.error('install post skipped:', err);
  }
  res.json({ ok: true });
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
  // On Reddit the platform owns the socket; listen() with no arguments is
  // the template pattern (createServer behaves like node:http createServer).
  server.listen();
}

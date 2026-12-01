// Storage for ONE ORBIT daily state.
//
// Two implementations behind one interface:
//   - RedisStore: Devvit Redis (installation-scoped, per subreddit), used in
//     production. Keys are prefixed `oo:`.
//   - MemoryStore: in-memory, used when ONE_ORBIT_LOCAL=1 so the server can
//     be tested end-to-end without a Reddit login.
//
// NOTE: localStorage is NOT used for streaks/best on Reddit — Devvit clears
// it when the app version changes, so server-side Redis is the source of
// truth. localStorage is only an offline fallback in the client.
import { redis } from '@devvit/web/server';

export interface UserState {
  best: number;
  streak: number;
  lastDate: string | null;
  plays: number;
}

export interface LeaderboardRow {
  username: string;
  score: number;
}

export interface SubmitOutcome {
  streak: number;
  best: number;
  dailyBest: number;
  isNewBest: boolean;
  rank: number | null;
  totalPlayers: number;
  leaderboard: LeaderboardRow[];
}

export interface Store {
  getUser(userId: string): Promise<UserState>;
  saveUser(userId: string, state: UserState): Promise<void>;
  getUsername(userId: string): Promise<string | null>;
  setUsername(userId: string, username: string): Promise<void>;
  getDailyBest(date: string, userId: string): Promise<number>;
  setDailyBest(date: string, userId: string, score: number): Promise<void>;
  /** Best score of the day on the leaderboard (sorted set). */
  setDailyScore(date: string, userId: string, score: number): Promise<void>;
  getLeaderboard(date: string, limit: number): Promise<LeaderboardRow[]>;
  getRank(date: string, userId: string): Promise<number | null>;
  getDailyPlayerCount(date: string): Promise<number>;
  getLastDailyPost(): Promise<string | null>;
  setLastDailyPost(date: string): Promise<void>;
}

const EMPTY_USER: UserState = { best: 0, streak: 0, lastDate: null, plays: 0 };

function userKey(userId: string): string {
  return `oo:user:${userId}`;
}
function nameKey(userId: string): string {
  return `oo:name:${userId}`;
}
function dailyBestKey(date: string): string {
  return `oo:daily:${date}:best`;
}
function dailyLbKey(date: string): string {
  return `oo:daily:${date}:lb`;
}

class RedisStore implements Store {
  async getUser(userId: string): Promise<UserState> {
    const h = await redis.hGetAll(userKey(userId));
    if (!h || Object.keys(h).length === 0) return { ...EMPTY_USER };
    return {
      best: Number(h.best || 0),
      streak: Number(h.streak || 0),
      lastDate: h.lastDate || null,
      plays: Number(h.plays || 0),
    };
  }

  async saveUser(userId: string, state: UserState): Promise<void> {
    await redis.hSet(userKey(userId), {
      best: String(state.best),
      streak: String(state.streak),
      lastDate: state.lastDate || '',
      plays: String(state.plays),
    });
  }

  async getUsername(userId: string): Promise<string | null> {
    const v = await redis.get(nameKey(userId));
    return v === undefined ? null : v;
  }

  async setUsername(userId: string, username: string): Promise<void> {
    await redis.set(nameKey(userId), username);
  }

  async getDailyBest(date: string, userId: string): Promise<number> {
    const v = await redis.hGet(dailyBestKey(date), userId);
    return v === undefined ? 0 : Number(v);
  }

  async setDailyBest(date: string, userId: string, score: number): Promise<void> {
    await redis.hSet(dailyBestKey(date), { [userId]: String(score) });
  }

  async setDailyScore(date: string, userId: string, score: number): Promise<void> {
    await redis.zAdd(dailyLbKey(date), { member: userId, score });
  }

  async getLeaderboard(date: string, limit: number): Promise<LeaderboardRow[]> {
    const rows = await redis.zRange(dailyLbKey(date), 0, limit - 1, { by: 'rank', reverse: true });
    const out: LeaderboardRow[] = [];
    for (const row of rows) {
      const name = await this.getUsername(row.member);
      out.push({ username: name || row.member.slice(0, 12), score: row.score });
    }
    return out;
  }

  async getRank(date: string, userId: string): Promise<number | null> {
    const total = await redis.zCard(dailyLbKey(date));
    const asc = await redis.zRank(dailyLbKey(date), userId);
    if (asc === undefined) return null;
    return total - asc; // 1-based, highest score first
  }

  async getDailyPlayerCount(date: string): Promise<number> {
    return redis.zCard(dailyLbKey(date));
  }

  async getLastDailyPost(): Promise<string | null> {
    const v = await redis.get('oo:meta:lastDailyPost');
    return v === undefined ? null : v;
  }

  async setLastDailyPost(date: string): Promise<void> {
    await redis.set('oo:meta:lastDailyPost', date);
  }
}

class MemoryStore implements Store {
  private users = new Map<string, UserState>();
  private names = new Map<string, string>();
  private dailyBest = new Map<string, Map<string, number>>();
  private dailyLb = new Map<string, Map<string, number>>();
  private lastDailyPost: string | null = null;

  async getUser(userId: string): Promise<UserState> {
    return { ...(this.users.get(userId) || EMPTY_USER) };
  }

  async saveUser(userId: string, state: UserState): Promise<void> {
    this.users.set(userId, { ...state });
  }

  async getUsername(userId: string): Promise<string | null> {
    return this.names.get(userId) || null;
  }

  async setUsername(userId: string, username: string): Promise<void> {
    this.names.set(userId, username);
  }

  async getDailyBest(date: string, userId: string): Promise<number> {
    return this.dailyBest.get(date)?.get(userId) || 0;
  }

  async setDailyBest(date: string, userId: string, score: number): Promise<void> {
    let m = this.dailyBest.get(date);
    if (!m) {
      m = new Map();
      this.dailyBest.set(date, m);
    }
    m.set(userId, score);
  }

  async setDailyScore(date: string, userId: string, score: number): Promise<void> {
    let m = this.dailyLb.get(date);
    if (!m) {
      m = new Map();
      this.dailyLb.set(date, m);
    }
    m.set(userId, score);
  }

  private sortedLb(date: string): { userId: string; score: number }[] {
    const m = this.dailyLb.get(date);
    if (!m) return [];
    return [...m.entries()]
      .map(([userId, score]) => ({ userId, score }))
      .sort((a, b) => b.score - a.score);
  }

  async getLeaderboard(date: string, limit: number): Promise<LeaderboardRow[]> {
    const rows = this.sortedLb(date).slice(0, limit);
    return rows.map((r) => ({
      username: this.names.get(r.userId) || r.userId.slice(0, 12),
      score: r.score,
    }));
  }

  async getRank(date: string, userId: string): Promise<number | null> {
    const rows = this.sortedLb(date);
    const idx = rows.findIndex((r) => r.userId === userId);
    return idx === -1 ? null : idx + 1;
  }

  async getDailyPlayerCount(date: string): Promise<number> {
    return this.dailyLb.get(date)?.size || 0;
  }

  async getLastDailyPost(): Promise<string | null> {
    return this.lastDailyPost;
  }

  async setLastDailyPost(date: string): Promise<void> {
    this.lastDailyPost = date;
  }

  // Test-only helper: record a score directly on the daily leaderboard.
  async addDailyScore(date: string, userId: string, score: number): Promise<void> {
    await this.setDailyScore(date, userId, score);
  }
}

let store: Store | null = null;

/** The store for this process. Local mode (ONE_ORBIT_LOCAL=1) -> memory. */
export function getStore(): Store {
  if (!store) {
    store = process.env.ONE_ORBIT_LOCAL === '1' ? new MemoryStore() : new RedisStore();
  }
  return store;
}

/** Test-only: replace the process store (used by the local server tests). */
export function setStoreForTest(s: Store): void {
  store = s;
}

export { MemoryStore, RedisStore };

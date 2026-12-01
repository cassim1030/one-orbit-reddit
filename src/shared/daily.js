// Shared daily-game logic for ONE ORBIT (Reddit port).
// Pure JavaScript, no dependencies, no Devvit imports — used by the client
// (via Vite), the server (via esbuild) and the Node tests as-is.
//
// The "day" is always a UTC calendar date (YYYY-MM-DD) so every player on
// Reddit shares the same daily challenge regardless of timezone.
'use strict';

// ---- dates (UTC) ----

/** 'YYYY-MM-DD' for a Date, in UTC. */
export function utcDateString(d) {
  const y = d.getUTCFullYear();
  const m = String(d.getUTCMonth() + 1).padStart(2, '0');
  const day = String(d.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Today's UTC date string. */
export function todayString(now) {
  return utcDateString(now || new Date());
}

/** True when s is a valid YYYY-MM-DD date (real calendar day). */
export function isValidDateString(s) {
  if (typeof s !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const d = new Date(`${s}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && utcDateString(d) === s;
}

/** The UTC date string for the day before the given date string. */
export function yesterdayString(dateStr) {
  const d = new Date(`${dateStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() - 1);
  return utcDateString(d);
}

/** 'Dec 1, 2026' style display for a date string. */
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export function prettyDate(dateStr) {
  if (!isValidDateString(dateStr)) return dateStr;
  const [y, m, d] = dateStr.split('-').map(Number);
  return `${MONTHS[m - 1]} ${d}, ${y}`;
}

/** Uppercase title-screen label, e.g. 'DAILY · DEC 1, 2026'. */
export function dailyLabel(dateStr) {
  return `DAILY · ${prettyDate(dateStr).toUpperCase()}`;
}

// ---- seeded randomness ----

/** FNV-1a 32-bit hash of a string -> uint32. The daily seed. */
export function seedFromDate(dateStr) {
  let h = 0x811c9dc5;
  for (let i = 0; i < dateStr.length; i++) {
    h ^= dateStr.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** mulberry32 PRNG. Deterministic for a given seed. */
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// ---- streaks ----

/**
 * Streak after playing on `today`.
 * lastDate: the last UTC date the player submitted a score (or null).
 * streak: the current streak count.
 * Returns the new streak: +1 when lastDate was yesterday, 1 when the last
 * play was earlier (or never), unchanged when today was already played.
 */
export function streakAfter(lastDate, streak, today) {
  if (lastDate === today) return streak;
  if (lastDate && yesterdayString(today) === lastDate) return streak + 1;
  return 1;
}

// ---- score validation (anti-cheat, first line of defence) ----

/**
 * A run is plausible when its score matches its own stars and survival time:
 * score = stars*10 + floor(timeSeconds), level = 1 + floor(stars/10).
 * `timeMs` is the run length in milliseconds as measured by the client.
 * Returns { ok: true } or { ok: false, reason }.
 */
export function validateScore({ score, stars, level, timeMs }) {
  const nums = { score, stars, level, timeMs };
  for (const [k, v] of Object.entries(nums)) {
    if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) {
      return { ok: false, reason: `${k} must be a non-negative number` };
    }
  }
  if (!Number.isInteger(score) || !Number.isInteger(stars) || !Number.isInteger(level)) {
    return { ok: false, reason: 'score, stars and level must be integers' };
  }
  if (timeMs > 24 * 60 * 60 * 1000) return { ok: false, reason: 'run too long' };
  if (score > 100000) return { ok: false, reason: 'score too high' };
  const expectedLevel = 1 + Math.floor(stars / 10);
  if (level !== expectedLevel) {
    return { ok: false, reason: `level ${level} does not match ${stars} stars` };
  }
  const expectedScore = stars * 10 + Math.floor(timeMs / 1000);
  // 2 points of tolerance for frame-timing differences between client and
  // server clocks; the client also clamps dt per frame.
  if (score > expectedScore + 2 || score < expectedScore - 2) {
    return { ok: false, reason: `score ${score} does not match ${stars} stars + ${timeMs}ms` };
  }
  return { ok: true };
}

// ---- result card (shareable daily result, Wordle-style) ----

const GRID_PER_ROW = 5;
const GRID_MAX = 15;

/**
 * Build the shareable result text for a finished daily run.
 * Example:
 *   ONE ORBIT — Dec 1, 2026
 *   Score 123 · ★ 9 · LV 2
 *   🔥 3-day streak · Best 123 🏆 NEW BEST
 *   🟨🟨🟨🟨🟨
 *   🟨🟨🟨🟨⬜
 */
export function buildResultCard({ date, score, stars, level, streak, best, isNewBest }) {
  const lines = [];
  lines.push(`ONE ORBIT — ${prettyDate(date)}`);
  lines.push(`Score ${score} · ★ ${stars} · LV ${level}`);
  const streakBit = streak > 1 ? `🔥 ${streak}-day streak` : '🔥 streak started';
  lines.push(`${streakBit} · Best ${best}${isNewBest ? ' 🏆 NEW BEST' : ''}`);
  const shown = Math.min(stars, GRID_MAX);
  for (let row = 0; row < Math.ceil(shown / GRID_PER_ROW); row++) {
    let line = '';
    for (let i = 0; i < GRID_PER_ROW; i++) {
      const idx = row * GRID_PER_ROW + i;
      line += idx < shown ? '🟨' : '⬜';
    }
    lines.push(line);
  }
  if (stars > GRID_MAX) lines.push(`+${stars - GRID_MAX} ★`);
  return lines.join('\n');
}

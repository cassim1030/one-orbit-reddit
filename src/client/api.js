// Thin fetch wrapper for the app's own /api routes.
// Every call fails soft (returns null) so the game always stays playable
// when the server is unreachable (local preview, logged-out web view, ...).
'use strict';

const TIMEOUT_MS = 5000;

async function fetchJSON(url, options) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, { ...options, signal: ctrl.signal });
    if (!res.ok) return null;
    return await res.json();
  } catch (e) {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** GET /api/init?date=YYYY-MM-DD — day seed, streak, best, leaderboard. */
export function init(date) {
  return fetchJSON(`/api/init?date=${encodeURIComponent(date)}`);
}

/** POST /api/result — submit a finished run. */
export function submitResult(payload) {
  return fetchJSON('/api/result', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
}

/** GET /api/leaderboard?date=YYYY-MM-DD — today's top scores. */
export function leaderboard(date) {
  return fetchJSON(`/api/leaderboard?date=${encodeURIComponent(date)}`);
}

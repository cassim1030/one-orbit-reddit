// Tests for src/shared/daily.js — pure daily logic (dates, seeds, streaks,
// score validation, result card). Run: node --test test/daily.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  utcDateString,
  todayString,
  isValidDateString,
  yesterdayString,
  prettyDate,
  dailyLabel,
  seedFromDate,
  mulberry32,
  streakAfter,
  validateScore,
  buildResultCard,
} from '../src/shared/daily.js';

test('utcDateString formats a UTC date', () => {
  assert.equal(utcDateString(new Date('2026-12-01T10:00:00Z')), '2026-12-01');
  assert.equal(utcDateString(new Date('2026-12-01T23:59:59Z')), '2026-12-01');
  // A time that is Dec 2 in Taipei is still Dec 1 in UTC.
  assert.equal(utcDateString(new Date('2026-12-01T16:00:00Z')), '2026-12-01');
});

test('todayString is a valid date string', () => {
  assert.equal(isValidDateString(todayString()), true);
});

test('isValidDateString rejects bad dates', () => {
  assert.equal(isValidDateString('2026-02-30'), false);
  assert.equal(isValidDateString('2026-13-01'), false);
  assert.equal(isValidDateString('2026-1-1'), false);
  assert.equal(isValidDateString('not-a-date'), false);
  assert.equal(isValidDateString('2026-12-01'), true);
});

test('yesterdayString steps back one UTC day', () => {
  assert.equal(yesterdayString('2026-12-01'), '2026-11-30');
  assert.equal(yesterdayString('2026-01-01'), '2025-12-31');
  assert.equal(yesterdayString('2026-03-01'), '2026-02-28');
});

test('prettyDate and dailyLabel', () => {
  assert.equal(prettyDate('2026-12-01'), 'Dec 1, 2026');
  assert.equal(dailyLabel('2026-12-01'), 'DAILY · DEC 1, 2026');
});

test('seedFromDate is deterministic and date-sensitive', () => {
  assert.equal(seedFromDate('2026-12-01'), seedFromDate('2026-12-01'));
  assert.notEqual(seedFromDate('2026-12-01'), seedFromDate('2026-12-02'));
  const s = seedFromDate('2026-12-01');
  assert.ok(Number.isInteger(s) && s >= 0 && s <= 0xffffffff);
});

test('mulberry32 is deterministic per seed', () => {
  const a = [mulberry32(42)(), mulberry32(42)(), mulberry32(42)()];
  const b = [mulberry32(42)(), mulberry32(42)(), mulberry32(42)()];
  assert.deepEqual(a, b);
  const c = mulberry32(43)();
  assert.notEqual(c, a[0]);
  for (const v of a) assert.ok(v >= 0 && v < 1);
});

test('streakAfter: same day, consecutive day, gap, first play', () => {
  assert.equal(streakAfter('2026-12-01', 5, '2026-12-01'), 5);
  assert.equal(streakAfter('2026-11-30', 5, '2026-12-01'), 6);
  assert.equal(streakAfter('2026-11-29', 5, '2026-12-01'), 1);
  assert.equal(streakAfter(null, 0, '2026-12-01'), 1);
});

test('validateScore accepts a consistent run', () => {
  // 5 stars, 12 s survival -> 5*10 + 12 = 62, level 1.
  assert.deepEqual(validateScore({ score: 62, stars: 5, level: 1, timeMs: 12300 }), { ok: true });
  // 10 stars, 20 s -> 120, level 2.
  assert.deepEqual(validateScore({ score: 120, stars: 10, level: 2, timeMs: 20400 }), { ok: true });
});

test('validateScore rejects inconsistent runs', () => {
  assert.equal(validateScore({ score: 999, stars: 0, level: 1, timeMs: 1000 }).ok, false);
  assert.equal(validateScore({ score: 120, stars: 10, level: 3, timeMs: 20000 }).ok, false);
  assert.equal(validateScore({ score: 62, stars: 5, level: 1, timeMs: -5 }).ok, false);
  assert.equal(validateScore({ score: 62.5, stars: 5, level: 1, timeMs: 12000 }).ok, false);
});

test('buildResultCard golden text', () => {
  const card = buildResultCard({
    date: '2026-12-01',
    score: 123,
    stars: 9,
    level: 1,
    streak: 3,
    best: 123,
    isNewBest: true,
  });
  assert.equal(
    card,
    [
      'ONE ORBIT — Dec 1, 2026',
      'Score 123 · ★ 9 · LV 1',
      '🔥 3-day streak · Best 123 🏆 NEW BEST',
      '🟨🟨🟨🟨🟨',
      '🟨🟨🟨🟨⬜',
    ].join('\n'),
  );
});

test('buildResultCard caps the grid at 15 squares', () => {
  const card = buildResultCard({
    date: '2026-12-01',
    score: 400,
    stars: 30,
    level: 4,
    streak: 1,
    best: 400,
    isNewBest: false,
  });
  assert.ok(card.includes('🟨🟨🟨🟨🟨\n🟨🟨🟨🟨🟨\n🟨🟨🟨🟨🟨'));
  assert.ok(card.includes('+15 ★'));
  assert.ok(card.includes('🔥 streak started'));
});

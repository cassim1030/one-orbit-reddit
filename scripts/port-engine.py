#!/usr/bin/env python3
"""Port ONE ORBIT's game script (from the Slapjam #3 index.html) to the
Reddit Devvit Web client as src/client/game-engine.js.

The game logic is copied VERBATIM except for these surgical changes:
  1. Seeded RNG for gameplay randomness (spawns): the daily seed makes the
     spawn stream identical for every player on the same UTC day.
     Cosmetic randomness (particles, background stars, screen shake) keeps
     Math.random.
  2. reset() re-seeds from the daily seed, so every attempt on the same day
     starts from the same stream.
  3. The title-screen label becomes settable (default keeps the original
     'SLAPJAM #3 · THEME: ONE BUTTON' text) so the Reddit version can show
     the daily date instead.
  4. A game-over hook (setOnGameOver) so the client shell can submit the
     score and show the daily result card.
  5. setSeed / clearSeed / setTitleLabel / setOnGameOver are exposed on the
     existing __ONE_ORBIT__ object.

Re-run: python3 scripts/port-engine.py
Source (read-only, never modified): ../slapjam-3-game/index.html
"""
import re
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent
SRC = ROOT.parent / 'slapjam-3-game' / 'index.html'
DST = ROOT / 'src' / 'client' / 'game-engine.js'

html = SRC.read_text(encoding='utf-8')
m = re.search(r'<script>([\s\S]*?)</script>', html)
if not m:
    sys.exit('FAIL: no <script> block in source index.html')
src = m.group(1)

HEADER = """/* ONE ORBIT — game engine (Reddit Devvit Web port).
 *
 * Ported verbatim from the Slapjam #3 entry (../../slapjam-3-game/index.html),
 * which stays frozen. The only changes are the daily-seed RNG plumbing, a
 * settable title label, and a game-over hook — see scripts/port-engine.py.
 * Single file, zero external dependencies. All art + audio procedural.
 * Loaded as a classic script from game.html; exposes window.__ONE_ORBIT__.
 */
"""

edits = []


def sub(old, new, label):
    global src
    if old not in src:
        sys.exit(f'FAIL: pattern not found for {label}:\n{old[:120]}')
    src = src.replace(old, new, 1)
    edits.append(label)


# 1. RNG plumbing after TAU.
sub(
    "var TAU = Math.PI * 2;\n",
    "var TAU = Math.PI * 2;\n"
    "\n"
    "// ---- daily seed: gameplay randomness can run on a seeded PRNG ----\n"
    "function mulberry32(a) { return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; "
    "var t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; "
    "return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }\n"
    "var dailySeed = null;   // uint32 when a daily seed is set, else null\n"
    "var RNG = Math.random;  // gameplay randomness (spawns); cosmetics keep Math.random\n"
    "function setSeed(seed) { dailySeed = seed >>> 0; RNG = mulberry32(dailySeed); }\n"
    "function clearSeed() { dailySeed = null; RNG = Math.random; }\n"
    "var titleLabel = 'SLAPJAM #3 · THEME: ONE BUTTON';\n"
    "var gameOverHook = null;\n"
    "function setTitleLabel(s) { titleLabel = String(s); }\n"
    "function setOnGameOver(fn) { gameOverHook = (typeof fn === 'function') ? fn : null; }\n",
    'rng-plumbing',
)

# 2. reset() re-seeds so every attempt on the same day starts identically.
sub(
    "function reset() {\n  G.mode = 'playing';\n",
    "function reset() {\n  G.mode = 'playing';\n"
    "  if (dailySeed !== null) RNG = mulberry32(dailySeed);\n",
    'reset-reseed',
)

# 3. Gameplay randomness -> RNG() (spawns only).
sub(
    "    var a = Math.random() * TAU;\n",
    "    var a = RNG() * TAU;\n",
    'randAngleFarFromPlayer',
)
sub(
    "  if (G.level >= 4 && Math.random() < 0.5) drift = (Math.random() < 0.5 ? -1 : 1) * (0.1 + Math.random() * 0.12);\n",
    "  if (G.level >= 4 && RNG() < 0.5) drift = (RNG() < 0.5 ? -1 : 1) * (0.1 + RNG() * 0.12);\n",
    'asteroid-drift',
)
sub(
    "  G.asteroids.push({ angle: randAngleFarFromPlayer(1.2), r: 20 + Math.random() * 10, drift: drift });\n",
    "  G.asteroids.push({ angle: randAngleFarFromPlayer(1.2), r: 20 + RNG() * 10, drift: drift });\n",
    'asteroid-size',
)
sub(
    "  G.comets.push({ angle: Math.random() * TAU, r: 640, speed: 130 + G.level * 12 });\n",
    "  G.comets.push({ angle: RNG() * TAU, r: 640, speed: 130 + G.level * 12 });\n",
    'comet-angle',
)

# 4. Title label becomes settable.
sub(
    "    ctx.fillText('SLAPJAM #3 · THEME: ONE BUTTON', CX, 250);\n",
    "    ctx.fillText(titleLabel, CX, 250);\n",
    'title-label',
)

# 5. Game-over hook.
sub(
    "  if (G.score > G.best) { G.best = G.score; saveBest(); }\n  sfx('over');\n",
    "  if (G.score > G.best) { G.best = G.score; saveBest(); }\n  sfx('over');\n"
    "  if (gameOverHook) { try { gameOverHook({ score: G.score, stars: G.stars, level: G.level, time: G.time, best: G.best }); } catch (e) {} }\n",
    'game-over-hook',
)

# 6. Expose the new functions on __ONE_ORBIT__.
sub(
    "    isMuted: function () { return muted; },\n",
    "    isMuted: function () { return muted; },\n"
    "    setSeed: setSeed, clearSeed: clearSeed,\n"
    "    setTitleLabel: setTitleLabel, setOnGameOver: setOnGameOver,\n"
    "    getDailySeed: function () { return dailySeed; },\n",
    'expose-api',
)

DST.write_text(HEADER + src, encoding='utf-8')
print(f'wrote {DST} ({len(edits)} edits: {", ".join(edits)})')

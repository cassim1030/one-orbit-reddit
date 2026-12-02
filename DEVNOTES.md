# ONE ORBIT — Reddit Devvit Web port (developer notes)

Port of the Slapjam #3 game ONE ORBIT to Reddit Devvit Web, for the Reddit
Game of the Day hackathon ("Best Ported Daily Game", $6,000). Original IP is
owned by the developer (game written by Muse; all art/audio procedural).
The Slapjam files under `../slapjam-3-game/` are frozen and were NOT modified.

## What was built

Devvit Web app `one-orbit-daily` (Devvit 0.15.6, Node 24, Vite 6 client,
esbuild-bundled Express server — the server build mirrors the official
`@devvit/build-pack` esbuild config: CJS, node platform, es2020).

- **Client** (`src/client/`): two entrypoints. `splash.html` (default,
  inline in the feed: cover, date, streak/best, top 3, PLAY button) and
  `game.html` (expanded mode: the game canvas + daily chip, mute/pause
  buttons, result-card overlay with Copy/Share/Fly again).
  `game-engine.js` is the ported engine (see `scripts/port-engine.py` —
  verbatim copy of the Slapjam script plus seeded RNG, settable title label
  and a game-over hook; no inline `<script>` anywhere, no external URLs).
- **Daily loop** (`src/shared/daily.js`, used by client and server):
  UTC day (`YYYY-MM-DD`) → FNV-1a seed → mulberry32 PRNG. The engine's
  spawn randomness runs on the seeded stream, so every player on the same
  day faces the same spawn sequence; cosmetics (particles, background stars,
  shake) stay unseeded. Streaks: +1 on consecutive days, reset on a gap.
  Result card: Wordle-style share text with a star grid. Score validation
  (score = stars×10 + survival seconds, level = 1 + floor(stars/10)).
- **Server** (`src/server/`): Express on `createServer` from
  `@devvit/web/server`. `GET /api/init` (day, seed, streak, best, top 5),
  `POST /api/result` (logged-in only, validates the run, updates streak /
  daily best / leaderboard), `GET /api/leaderboard`. Redis (installation
  scoped) in production; in-memory store in local mode. Daily posts via
  `submitCustomPost` with `postData: { date }`: scheduler at 00:00 UTC,
  moderator menu item, and onAppInstall trigger — idempotent (one post/day).
- **Tests** (`test/`): 12 daily-logic tests, 75 engine checks (the Slapjam
  suite plus seed determinism / re-seed / hook / title-label / runId /
  resume-grace / tab-switch-pause tests), 36 server end-to-end checks (streaks across days,
  validation rejections, leaderboard ordering), 31 client smoke checks
  (the real built bundle executed in a vm: boot → play → game over →
  result card, plus the optimistic card, the stale-handler race, the
  pause icon, tab-hide snapshot save, a full remount, the share clipboard
  fallback, the splash placeholder, blur pause, and the frame-gap guard).

## How to run / test (no Reddit login needed)

```sh
npm install
npm run type-check   # tsc --noEmit
npm test             # daily + engine suites
npm run test:client  # built-bundle smoke test (needs --experimental-vm-modules)
npm run test:server  # builds, then spins up the local server and hits it
npm run dev:local    # build + local server on http://localhost:8080/
```

Local mode (`ONE_ORBIT_LOCAL=1`) serves `dist/client` and uses the memory
store; pass `x-dev-user: <name>` to simulate a signed-in player. The Devvit
client bridge (`@devvit/web/client`) is loaded behind a safe adapter with
plain-web fallbacks, so the game is fully playable offline.

## What remains (needs Hsiao, in order)

1. **Create the app** — DONE 2026-12-01 from Hsiao's PC: `devvit login`
   (Cassim1030), developer account registered (free), app created as
   `one-orbit-daily` (the name `one-orbit` was already taken by someone
   else). v0.0.1 and v0.0.2 uploaded; the auto-install failed both times
   (onAppInstall trigger — removed in v0.0.3, see the lesson below).
   **v0.0.3 uploaded and auto-installed OK 2026-12-01 17:23 Taipei**;
   playtest subreddit: https://www.reddit.com/r/one_orbit_daily_dev2.
   The moderator menu post works (first daily post created 2026-12-01
   22:03 Taipei, after the port fix). **v0.0.4 is NOT uploaded yet** — it
   must carry the server-port fix AND the 2026-12-01 playtest fixes below,
   and it must be uploaded BEFORE 12/02 08:00 Taipei (00:00 UTC), or the
   Dec 2 scheduled post will not appear (deployed v0.0.3 has the port bug).
   Do NOT publish yet — the hackathon requires the app to stay private;
   `devvit publish` is only for after the hackathon if we want it listed.
2. **Playtest** — `npm run dev` (`devvit playtest`), open the playtest
   subreddit (auto-created, <200 members, Hsiao moderates), create a post
   from the subreddit menu, play on phone + desktop, logged in + logged out.
   Verify the real Redis streak/leaderboard and the scheduled daily post.
   Retest list after v0.0.4 (from Hark): Space reverses; tab switch 5s and
   30s (same run, paused, score unchanged); resume does not reverse the
   ship; desktop Share responds; after 12/02 08:00 Taipei exactly one Dec 2
   post appears and streak/leaderboard roll over.
3. **Demo post** — create a public test subreddit, install the app, create a
   public post running the game (menu item or onAppInstall).
4. **Devpost submission** — by **Taipei 2026-12-09 10:00** (Dec 8, 18:00 PT):
   register at redditgameofday2026.devpost.com, submit the text description
   (note it is a port — required for the Best Ported category), the app
   listing link, the demo post link, and the README. Optional: <1 min demo
   video, public code repo.
5. **After the hackathon** (optional): `devvit publish` to list the app.

## Blockers / known limits

- **onAppInstall trigger REMOVED (lesson 2026-12-01)**: the first two
  uploads' auto-install to the playtest subreddit both failed with
  "Installation failed during OnAppInstall trigger ... fetch failed".
  v0.0.2's never-fail handler did not help — the `submitCustomPost` call
  most likely hangs in the install context (the app cannot reach Reddit's
  API before it is installed), past the platform's trigger timeout, so
  even a handler that never throws cannot save the install. The trigger
  is removed entirely in v0.0.3 (devvit.json + route); install must not
  depend on the server at all. The first post comes from the midnight
  scheduler or the moderator menu item instead. If the menu item's post
  also hangs after a successful install, the problem is server-to-Reddit
  API connectivity — check with `devvit logs` on the playtest subreddit.
- **playtest dev script (lesson 2026-12-01)**: `scripts/build-watch.mjs`
  had two bugs that only showed up in `devvit playtest` (never exercised
  before): it spawned bare `npx` (ENOENT on Hsiao's PC — Node is not on
  PATH, so the script died before the first build), and it called
  `ctx.watch()` on esbuild's `build()` result (no such method — must use
  `context()` for watch mode). Fixed: run Vite via `process.execPath` +
  local `node_modules/vite/bin/vite.js`, and use `esbuild.context()`.
  Verified on this VM: the watcher stays alive and rebuilds both sides.
- **server port (lesson 2026-12-01, the real menu-post blocker)**: the
  platform fetches the server at `http://webbit.local:3000/` (or
  `$WEBBIT_PORT`; see `getServerPort()` in @devvit/shared-types, whose
  doc example is `createServer(...).listen(getServerPort())`).
  `createServer` from @devvit/web/server is a plain node:http server, so
  a bare `server.listen()` binds a RANDOM port — nothing was on 3000, and
  every platform call (install trigger, menu item) failed with
  "fetch failed" without our code ever running. Fixed in index.ts: listen
  on `$WEBBIT_PORT` or 3000. Verified: type-check + 56 tests pass, build
  clean, port resolves to 3000. The same bug affected the deployed
  v0.0.3 — after the playtest verifies the menu post, upload a new
  version (v0.0.4) so the scheduler post works too.
- **Not yet verified on Reddit itself**: playtest, real Redis, the scheduler
  and `submitCustomPost` are implemented exactly per the 0.15.6 package
  types and the current Devvit docs, but they have only been exercised
  against the local memory store. The first playtest is the real check.
- `developers.reddit.com` is not reachable from this VM, so the official
  docs were verified via the Devvit 0.15.6 npm packages' type definitions,
  the devvit-expert-skill API reference, and the Kharma/Iron Talon tutorial
  (checked against Devvit 0.14.8). The `devvit.json` `scripts` field and the
  `server.listen()`-with-no-args pattern follow that tutorial; confirm them
  in the first playtest — if the CLI complains, drop `scripts` from
  `devvit.json` (package.json scripts already cover build/dev).
- The menu-action response uses only `showToast`; no navigation to the new
  post is returned (kept minimal — the moderator finds the post in the
  subreddit).
- Daily posts are per subreddit installation (Redis is installation-scoped):
  streaks and leaderboards do not carry across subreddits.

## Playtest fixes (2026-12-01, from 02's playtest report via Hark)

Playtest 12/01 (10 screenshots, desktop + mobile) found 9 issues; all fixed
in this repo, none published yet. The menu post works now (first daily post
created 22:03 Taipei after the port fix).

- **C — tab switch loses the run (must-fix)**: two separate causes.
  (1) The game-over handler awaited the server round-trip (up to 5s)
  before showing the card; if the player restarted in between (canvas tap
  after the 700ms guard), the stale handler popped the previous run's card
  over the new run. Fix: the card now shows immediately from local state
  ("Saving…" until the server answers), and the async path only touches
  the card while its run is still current (engine `runId`, incremented
  every `reset()`). (2) A canvas-tap restart never hid the card — the
  overlay's tap-to-dismiss listener was dead code (the overlay has
  `pointer-events: none`, so it can never be the event target). Fix: the
  per-frame shell sync hides the card whenever the mode is `playing`, and
  the dead listener is removed. (3) A webview remount loses the run
  entirely: the run is now saved to `sessionStorage` on pause, on
  `visibilitychange` hidden and on `pagehide`, and the next boot restores
  it as paused (score/stars/level/shields/entities/timers; the spawn
  stream restarts from the day seed — the PRNG closure state cannot be
  serialized — spawns stay fair because they always spawn away from the
  player). The engine already paused on `visibilitychange`; the shell now
  saves at the same moment.
- **Resume tap counted as a reverse (must-fix)**: the tap that resumes
  could also flip the ship. Fix: 300ms input grace after a resume
  (`RESUME_GRACE_MS`, in both `onTap` and `togglePause` paths; a new run
  clears it in `reset()`). Tests cover both paths.
- **D — desktop Share did nothing (must-fix)**: `showShareSheet` (Devvit's
  own share API) resolves silently on desktop web — the Reddit client
  handles the effect by copying the post link, with no visible feedback —
  so the button appeared dead. Fix: try the Web Share API first (always
  shows a visible sheet where it exists; a dismissal is a cancel, not a
  failure), then `showShareSheet`, then the clipboard with the result text
  and the toast "Copied — paste it in a comment". Verified: Devvit Web
  HAS a share API (`showShareSheet`) but NO comment-posting API, so the
  clipboard is the only way to get the result card into a comment.
- **A — cover banner clipped "SLAPJAM #3"**: the 630×500 cover was shown
  at 460×150 with `object-fit: cover` (crops ~70% vertically). Fix:
  `object-fit: contain`, height 180px — the whole image shows.
- **B — no Top 3 when there are no scores**: the splash removed the board
  entirely. Fix: it now shows "No scores yet today — be the first".
- **"LEVEL 1 — DRIFT" too dark**: the banner faded with
  `globalAlpha = bannerT`, so its cyan spent its last second as a dim dark
  blue on black. Fix: full brightness until the last 0.5s
  (`bannerT * 2`); the HUD stars line brightened 0.65 → 0.85 white.
- **Pill row covered by the mute button**: the centered chip ran under the
  corner buttons on narrow screens. Fix: the chip is left-anchored with
  `max-width: calc(100% - 118px)` and ellipsis.
- **Pause button stayed ⏸ while paused**: the shell now syncs the icon
  every frame (▶ while paused, ⏸ otherwise).
- **GAME OVER → result card took seconds**: the card waited for the
  submit round-trip; it now shows immediately ("Saving…" then the server
  note), and tapping anywhere restarts (the overlay lets taps through).

Tests: 12 daily + 75 engine + 36 server + 31 client smoke = 154 (the old
139 all still pass). The smoke test now covers the optimistic card, the
stale-handler race (restart before the submit resolves), the pause icon,
tab-hide snapshot save, a full remount (fresh bundle evaluation with the
snapshot in storage), the share clipboard fallback, and the splash
placeholder. The engine test covers runId and the 300ms grace (both resume
paths). Not yet verified on Reddit itself: the Dec 2 auto-post (00:00 UTC
= 08:00 Taipei) needs the deployed version to carry the port fix — upload
v0.0.4 BEFORE 12/02 08:00 Taipei, or the Dec 2 post will not appear.

## v0.0.5 — tab-switch pause + resume jump (2026-12-02)

Team 02's v0.0.4 retest found two linked failures: switching tabs for 5s
or 30s let the run keep going (back to a Game Over at 115), and resuming
from pause showed the ship ~half a circle forward of where it was left.
Root cause, reproduced locally with a real tab switch: in the embedded
webview the document never reports hidden, so the visibilitychange pause
never fired — and throttled background rAF frames still crept the run
forward 0.05s at a time (step()'s clamp), which both killed the run and
looked like a jump on return. The fix is three layers, all in the port
(the Slapjam original stays frozen):
- `pauseGame()` (engine, exposed for the shell): pauses without ever
  resuming, safe to call twice. The engine now pauses on visibilitychange
  hidden, `window` blur, and pagehide; the shell pauses and saves the
  snapshot on the same three signals.
- `frame()` drops any frame whose gap exceeds 0.25s and parks the run
  paused: the backstop when no leave-signal fires at all. Verified with
  a real browser tab switch — the run freezes within ~0.5s of leaving
  (the browser's own throttle lag) and resumes with no jump (max 0.23 rad
  per 100ms frame after resume, vs ~0.2 normal).
- The port script (`scripts/port-engine.py`, edit 10) owns the engine
  changes, so a re-port keeps them; the shell change is in
  `src/client/game.js`. Repro script: `~/workspace/makefun/repro-oneorbit-v005.mjs`.
- Uploading is not installing: `devvit upload` (20:41, version 0.0.5,
  private, no publish) left the test subreddit on v0.0.4 — the "already
  installed" warning means the install step was skipped. Always verify
  with `devvit list installs <subreddit>` and update explicitly with
  `devvit install <subreddit> one-orbit-daily@<version>` (20:41: installed
  0.0.5, verified). The upload itself needed a fresh login first
  (`devvit login --copy-paste`, Hsiao authorizing in his own Chrome);
  the trailing `403 Blocked` on user-info is the VM egress block and
  does not stop the upload.

## v0.0.6 — version tag + test-post menu (2026-12-02, Hark decision A)
- Team 02 retest (21:26) failed tab-switch 3/8 and could not confirm the
  version anywhere on screen (no version shown on cover, HUD, pause,
  results, or the "..." menu). Hark: pick A, plus one step — do NOT change
  the pause logic (C) yet (it would mix two unknowns) and do NOT wait for
  tomorrow's auto-post (B, wastes ~10h). Instead: show the version on
  screen, re-upload privately, open a NEW test post, have 02 hard-refresh
  and confirm the version first, then retest; only if the new build still
  fails, do C.
- Version tag: `#version-tag` ("v0.0.6", bottom-left, 11px, translucent,
  pointer-events none) in game.html (absolute in #stage) and splash.html
  (in flow under the hint). Shell-only change — engine untouched.
- New moderator menu item "Post a test game" (`/internal/menu/post-test`,
  `createTestPost` in dailyPost.ts): submits a fresh post titled
  "ONE ORBIT — Test build v0.0.6" with the default entry. Deliberately
  bypasses the daily once-a-day store, so a retest gets a new post even
  when today's daily post already exists. A moderator must click it in
  the test subreddit; there is no CLI way to trigger a menu endpoint.
- Upload 22:29 first attempt failed at "Failed to fetch user info: 403
  Blocked" (VM egress block, login check gates the upload); immediate
  retry succeeded, auto-bumped to 0.0.6. Installed to
  r/one_orbit_daily_dev2 @0.0.6, verified with `devvit list installs`.
- 02's retest screenshots (9) kept in retest-v005-shots/ (not committed):
  cover shows no version anywhere; game-over card at 115 corroborates
  the tab-switch failure. They cannot tell the version — that is what
  the v0.0.6 tag is for.

// Client smoke test: executes the REAL built game bundle
// (dist/client/assets/game-*.js) in a Node vm with DOM stubs, proving the
// engine + bootstrap + daily shell boot together without a browser.
// Run: npm run build && node --experimental-vm-modules test/client-smoke.cjs
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const DIST = path.join(__dirname, '..', 'dist', 'client');
const ASSETS = path.join(DIST, 'assets');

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

function makeCtx() {
  const texts = [];
  return {
    texts,
    fillStyle: '', strokeStyle: '', lineWidth: 1, globalAlpha: 1, font: '',
    textAlign: '', textBaseline: '', shadowBlur: 0, shadowColor: '', lineCap: '',
    save() {}, restore() {}, beginPath() {}, closePath() {}, arc() {}, fill() {},
    stroke() {}, fillRect() {}, clearRect() {}, moveTo() {}, lineTo() {},
    quadraticCurveTo() {}, bezierCurveTo() {},
    fillText(t) { texts.push(String(t)); },
    strokeText() {}, setLineDash() {}, translate() {}, rotate() {}, scale() {},
    clip() {}, ellipse() {}, rect() {}, drawImage() {}, setTransform() {},
    createLinearGradient() { return { addColorStop() {} }; },
    createRadialGradient() { return { addColorStop() {} }; },
    measureText() { return { width: 10 }; },
  };
}

function makeEl(id) {
  const listeners = {};
  const classes = new Set();
  const el = {
    id,
    textContent: '',
    innerHTML: '',
    style: {},
    children: [],
    classList: {
      add: (c) => classes.add(c),
      remove: (c) => classes.delete(c),
      toggle: (c, force) => {
        if (force === undefined) {
          if (classes.has(c)) classes.delete(c);
          else classes.add(c);
        } else if (force) classes.add(c);
        else classes.delete(c);
      },
      contains: (c) => classes.has(c),
    },
    addEventListener: (type, fn) => {
      (listeners[type] = listeners[type] || []).push(fn);
    },
    appendChild: (child) => {
      el.children.push(child);
      return child;
    },
    remove: () => {},
    click: () => {
      for (const fn of listeners.click || []) fn({ target: el, preventDefault() {} });
    },
    _listeners: listeners,
    _classes: classes,
  };
  return el;
}

async function main() {
  const gameBundle = fs.readdirSync(ASSETS).find((f) => f.startsWith('game-') && f.endsWith('.js'));
  if (!gameBundle) throw new Error('no built game bundle in dist/client/assets');
  console.log('ONE ORBIT client smoke test — bundle ' + gameBundle);

  const ctx = makeCtx();
  const canvasStub = {
    width: 720, height: 1280, style: {},
    getContext: () => ctx,
    addEventListener() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 720, height: 1280 }),
  };
  const elements = {};
  for (const id of ['daily-chip', 'btn-mute', 'btn-pause', 'result-overlay', 'result-text',
    'result-board', 'result-note', 'btn-copy', 'btn-share', 'btn-again',
    'splash-date', 'splash-stats', 'splash-board', 'btn-play']) {
    elements[id] = makeEl(id);
  }
  // The overlay starts hidden, like the real page.
  elements['result-overlay']._classes.add('hidden');
  elements['daily-chip']._classes.add('hidden');

  const store = {};
  const sessionStore = {};
  const bodyChildren = [];
  const docListeners = {};
  const winListeners = {};
  let rafQueue = []; // pending rAF ids, in schedule order
  let rafNextId = 0;
  const rafById = new Map(); // id -> callback (v0.0.8: cancelAnimationFrame needs it)
  let resolveResult = null;
  const today = new Date().toISOString().slice(0, 10);
  const sandbox = {
    console, Math, JSON, setTimeout, clearTimeout,
    AbortController, URL, Event,
    performance: { now: () => Date.now() },
    document: {
      getElementById: (id) => (id === 'game' ? canvasStub : elements[id] || null),
      createElement: (tag) => (tag === 'link' ? { relList: { supports: () => true } } : makeEl(tag)),
      querySelectorAll: () => [],
      addEventListener: (type, fn) => { (docListeners[type] = docListeners[type] || []).push(fn); },
      hidden: false,
      body: { appendChild: (el) => bodyChildren.push(el), removeChild() {} },
    },
    MutationObserver: class { observe() {} disconnect() {} },
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; },
    },
    sessionStorage: {
      getItem: (k) => (k in sessionStore ? sessionStore[k] : null),
      setItem: (k, v) => { sessionStore[k] = String(v); },
      removeItem: (k) => { delete sessionStore[k]; },
    },
    navigator: { clipboard: { writeText: async () => {} } },
    fetch: async (url) => {
      const u = String(url);
      if (u.includes('/api/init')) {
        return { ok: true, json: async () => ({ date: today, loggedIn: true, streak: 2, best: 127, dailyBest: 0, leaderboard: [] }) };
      }
      if (u.includes('/api/result')) {
        // Deferred: the test resolves the submit when it chooses, so the
        // stale-handler race can be exercised deterministically.
        return new Promise((resolve) => {
          resolveResult = () => resolve({ ok: true, json: async () => ({ streak: 3, best: 127, isNewBest: false, leaderboard: [], rank: 1, totalPlayers: 1 }) });
        });
      }
      return { ok: false, json: async () => null };
    },
    addEventListener: (type, fn) => { (winListeners[type] = winListeners[type] || []).push(fn); },
    requestAnimationFrame: (cb) => {
      const id = ++rafNextId;
      rafById.set(id, cb);
      rafQueue.push(id);
      return id;
    },
    // v0.0.8: the engine stops its loop on pause (cancelAnimationFrame);
    // the harness must provide it or togglePause throws a ReferenceError.
    cancelAnimationFrame: (id) => {
      rafById.delete(id);
      const i = rafQueue.indexOf(id);
      if (i >= 0) rafQueue.splice(i, 1);
    },
    parent: { postMessage() {} },
    getComputedStyle: () => ({ getPropertyValue: () => '' }),
  };
  sandbox.window = sandbox;
  sandbox.globalThis = sandbox;
  vm.createContext(sandbox);

  // Linker: resolve the bundle's relative imports from dist/client/assets.
  const moduleCache = new Map();
  async function linker(specifier, referencingModule) {
    const file = path.resolve(ASSETS, specifier.replace(/^\.\//, ''));
    if (moduleCache.has(file)) return moduleCache.get(file);
    const code = fs.readFileSync(file, 'utf8');
    const mod = new vm.SourceTextModule(code, { identifier: file, context: sandbox });
    moduleCache.set(file, mod);
    await mod.link(linker);
    await mod.evaluate();
    return mod;
  }

  const gameFile = path.join(ASSETS, gameBundle);
  const gameCode = fs.readFileSync(gameFile, 'utf8');
  const gameModule = new vm.SourceTextModule(gameCode, { identifier: gameFile, context: sandbox });
  await gameModule.link(linker);
  await gameModule.evaluate();
  // Let boot()'s async work (dynamic import of the Devvit client chunk,
  // fetch stub -> offline path) settle.
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));

  const O = sandbox.__ONE_ORBIT__;
  check('engine exposed on window', !!O && !!O.G, typeof O);
  check('engine booted on title screen', O.G.mode === 'title', O.G.mode);
  check('daily seed is set', O.getDailySeed() !== null, String(O.getDailySeed()));
  check('daily chip shows today', elements['daily-chip'].textContent.includes('BEST'), elements['daily-chip'].textContent);

  // Drive frames: title screen draws (no throw), then tap to start.
  // Drive frames: every pending rAF callback runs each frame, like a browser.
  let frameT = 1000;
  function frames(n) {
    for (let i = 0; i < n; i++) {
      frameT += 16;
      const ids = rafQueue;
      rafQueue = [];
      for (const id of ids) {
        const cb = rafById.get(id);
        rafById.delete(id);
        if (cb) cb(frameT);
      }
    }
  }
  frames(5);
  check('title draws without throwing', ctx.texts.length > 0, ctx.texts.length);
  O.onTap();
  check('tap starts the game', O.G.mode === 'playing', O.G.mode);
  frames(60);
  check('game runs (score accrues)', O.G.score >= 0 && O.G.time > 0, `score=${O.G.score} time=${O.G.time}`);

  // Force a game over: the result card must appear immediately from local
  // state (no waiting for the server round-trip).
  O.G.stars = 5;
  O.G.time = 12;
  O.G.score = 62;
  O.G.shields = 1;
  O.G.inv = 0;
  O.G.asteroids = [{ angle: O.G.angle, r: 24, drift: 0 }];
  O.step(0.05);
  check('game over reached', O.G.mode === 'over', O.G.mode);
  check('result card shown immediately (no server wait)', !elements['result-overlay']._classes.has('hidden'));
  check('card shows Saving… while the submit is in flight', elements['result-note'].textContent === 'Saving…', elements['result-note'].textContent);
  check(
    'result card text is the daily card',
    elements['result-text'].textContent.includes('ONE ORBIT —') &&
      elements['result-text'].textContent.includes('Score 62'),
    elements['result-text'].textContent,
  );
  resolveResult(); // let the submit finish
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  check('server note replaces Saving…', elements['result-note'].textContent.includes('Saved to today’s leaderboard.'), elements['result-note'].textContent);

  // A stale game-over handler must not resurrect its card over a newer run:
  // restart before run 2's submit resolves, then resolve it late.
  frames(2); // let the tick loop observe 'over'
  O.startGame(); // run 2
  frames(2);
  check('new run hides the previous result card', elements['result-overlay']._classes.has('hidden'));
  O.G.stars = 3;
  O.G.time = 8;
  O.G.score = 38;
  O.G.shields = 1;
  O.G.inv = 0;
  O.G.asteroids = [{ angle: O.G.angle, r: 24, drift: 0 }];
  O.step(0.05); // game over, run 2
  check('second run card shown', !elements['result-overlay']._classes.has('hidden'));
  frames(2);
  O.startGame(); // run 3, before run 2's submit resolves
  frames(2);
  check('third run hides the second card', elements['result-overlay']._classes.has('hidden'));
  resolveResult(); // run 2's stale submit resolves now
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  check('stale game-over handler does not resurrect the card', elements['result-overlay']._classes.has('hidden'));

  // Pause button icon follows the mode: ▶ while paused, ⏸ while playing.
  O.togglePause();
  frames(2);
  check('pause button shows ▶ while paused', elements['btn-pause'].textContent === '▶', elements['btn-pause'].textContent);
  O.togglePause();
  frames(2);
  check('pause button shows ⏸ while playing', elements['btn-pause'].textContent === '⏸', elements['btn-pause'].textContent);

  // Tab switch mid-run: the engine pauses and the run is saved to
  // sessionStorage, ready to be restored as paused after a remount.
  O.G.stars = 8;
  O.G.time = 2;
  O.step(0.05); // score recomputes to 82
  sandbox.document.hidden = true;
  for (const fn of docListeners.visibilitychange || []) fn();
  check('tab hide pauses the run', O.G.mode === 'paused', O.G.mode);
  const snap = JSON.parse(sessionStore.oneorbit_run_snapshot || 'null');
  check('run snapshot saved on hide', !!snap && snap.score === 82 && snap.mode === 'paused', JSON.stringify(snap));
  // Simulate a remount: drop the old loops and re-evaluate the bundle
  // fresh with the snapshot still in storage — boot must restore it.
  rafQueue = [];
  rafById.clear();
  moduleCache.clear();
  const gameModule2 = new vm.SourceTextModule(gameCode, { identifier: gameFile, context: sandbox });
  await gameModule2.link(linker);
  await gameModule2.evaluate();
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  const O2 = sandbox.__ONE_ORBIT__;
  check('remount restores the run as paused', O2.G.mode === 'paused', O2.G.mode);
  check('remount restores the score', O2.G.score === 82 && O2.G.stars === 8, `score=${O2.G.score} stars=${O2.G.stars}`);
  frames(2);
  check('remounted run shows ▶ (paused)', elements['btn-pause'].textContent === '▶', elements['btn-pause'].textContent);
  sandbox.document.hidden = false;

  // Window blur pauses the run too (the second net for leaving the page:
  // an embedded webview may never report the document hidden).
  O2.togglePause(); // resume the remounted run
  frames(2);
  check('remounted run resumes', O2.G.mode === 'playing', O2.G.mode);
  for (const fn of winListeners.blur || []) fn();
  check('window blur pauses the run', O2.G.mode === 'paused', O2.G.mode);
  const snap2 = JSON.parse(sessionStore.oneorbit_run_snapshot || 'null');
  check('run snapshot saved on blur', !!snap2 && snap2.score === 82 && snap2.mode === 'paused', JSON.stringify(snap2));
  // A frame after a 5s gap is dropped, not played: the run must not move.
  O2.togglePause(); // resume
  frames(2);
  const aBefore = O2.G.angle, tBefore = O2.G.time;
  frameT += 5000; // the next rAF callback arrives 5s late
  frames(1);
  check('huge frame gap parks the run paused', O2.G.mode === 'paused', O2.G.mode);
  check('huge frame gap does not move the ship', O2.G.angle === aBefore && O2.G.time === tBefore,
    `angle ${aBefore} -> ${O2.G.angle}, time ${tBefore} -> ${O2.G.time}`);

  // Share on desktop (no navigator.share, no Devvit bridge here): falls
  // back to the clipboard and says so.
  elements['btn-share'].click();
  for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  check(
    'share falls back to copy with the paste-in-a-comment hint',
    bodyChildren.some((el) => el.textContent === 'Copied — paste it in a comment'),
    JSON.stringify(bodyChildren.map((el) => el.textContent)),
  );

  // Splash with no scores today: the Top 3 block shows a placeholder
  // instead of disappearing.
  const splashBundle = fs.readdirSync(ASSETS).find((f) => f.startsWith('splash-') && f.endsWith('.js'));
  if (!splashBundle) throw new Error('no built splash bundle in dist/client/assets');
  const splashCode = fs.readFileSync(path.join(ASSETS, splashBundle), 'utf8');
  const splashModule = new vm.SourceTextModule(splashCode, { identifier: path.join(ASSETS, splashBundle), context: sandbox });
  await splashModule.link(linker);
  await splashModule.evaluate();
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  check(
    'empty leaderboard shows the be-the-first placeholder',
    elements['splash-board'].children.some((li) => li.textContent === 'No scores yet today — be the first'),
    JSON.stringify(elements['splash-board'].children.map((li) => li.textContent)),
  );
  check('splash stats show the streak', elements['splash-stats'].textContent.includes('Best 127'), elements['splash-stats'].textContent);

  console.log(`\n${passed} passed`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

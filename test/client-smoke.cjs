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
    'result-board', 'result-note', 'btn-copy', 'btn-share', 'btn-again']) {
    elements[id] = makeEl(id);
  }
  // The overlay starts hidden, like the real page.
  elements['result-overlay']._classes.add('hidden');
  elements['daily-chip']._classes.add('hidden');

  const store = {};
  let rafQueue = [];
  const sandbox = {
    console, Math, JSON, setTimeout, clearTimeout,
    AbortController, URL, Event,
    performance: { now: () => Date.now() },
    document: {
      getElementById: (id) => (id === 'game' ? canvasStub : elements[id] || null),
      createElement: (tag) => (tag === 'link' ? { relList: { supports: () => true } } : makeEl(tag)),
      querySelectorAll: () => [],
      addEventListener() {},
      hidden: false,
      body: { appendChild() {}, removeChild() {} },
    },
    MutationObserver: class { observe() {} disconnect() {} },
    localStorage: {
      getItem: (k) => (k in store ? store[k] : null),
      setItem: (k, v) => { store[k] = String(v); },
      removeItem: (k) => { delete store[k]; },
    },
    navigator: { clipboard: { writeText: async () => {} } },
    fetch: async () => ({ ok: false, json: async () => null }),
    requestAnimationFrame: (cb) => {
      rafQueue.push(cb);
      return rafQueue.length;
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
      const cbs = rafQueue;
      rafQueue = [];
      for (const cb of cbs) cb(frameT);
    }
  }
  frames(5);
  check('title draws without throwing', ctx.texts.length > 0, ctx.texts.length);
  O.onTap();
  check('tap starts the game', O.G.mode === 'playing', O.G.mode);
  frames(60);
  check('game runs (score accrues)', O.G.score >= 0 && O.G.time > 0, `score=${O.G.score} time=${O.G.time}`);

  // Force a game over and check the result card appears.
  O.G.stars = 5;
  O.G.time = 12;
  O.G.score = 62;
  O.G.shields = 1;
  O.G.inv = 0;
  O.G.asteroids = [{ angle: O.G.angle, r: 24, drift: 0 }];
  O.step(0.05);
  for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r));
  check('game over reached', O.G.mode === 'over', O.G.mode);
  check('result card shown', !elements['result-overlay']._classes.has('hidden'));
  check(
    'result card text is the daily card',
    elements['result-text'].textContent.includes('ONE ORBIT —') &&
      elements['result-text'].textContent.includes('Score 62'),
    elements['result-text'].textContent,
  );
  check('offline note shown', elements['result-note'].textContent.length > 0, elements['result-note'].textContent);

  console.log(`\n${passed} passed`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});

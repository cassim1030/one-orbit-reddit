// Watch-mode build used by `devvit playtest` (devvit.json scripts.dev):
// rebuilds the client with Vite in watch mode and the server with esbuild
// in watch mode, so every save produces a fresh playtest version.
import { spawn } from 'node:child_process';
import { context } from 'esbuild';

// Run Vite through the current Node binary and the local vite package
// instead of bare `npx`: on Hsiao's PC Node is not on PATH, so
// spawn('npx', ...) fails with ENOENT and the unhandled 'error' event
// kills this script before the first build (seen 2026-12-01).
const vite = spawn(
  process.execPath,
  ['node_modules/vite/bin/vite.js', 'build', '--watch'],
  { stdio: 'inherit' },
);
vite.on('error', (err) => {
  console.error('failed to start vite watch:', err);
  process.exit(1);
});

const ctx = await context({
  entryPoints: ['src/server/index.ts'],
  bundle: true,
  platform: 'node',
  target: 'es2020',
  format: 'cjs',
  outfile: 'dist/server/index.cjs',
  sourcemap: 'external',
  logLevel: 'info',
  define: { 'globalThis.__devvit__': 'undefined' },
});
await ctx.watch();
console.log('watching client (vite) and server (esbuild)...');

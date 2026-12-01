// Watch-mode build used by `devvit playtest` (devvit.json scripts.dev):
// rebuilds the client with Vite in watch mode and the server with esbuild
// in watch mode, so every save produces a fresh playtest version.
import { spawn } from 'node:child_process';
import { build } from 'esbuild';

const vite = spawn('npx', ['vite', 'build', '--watch'], { stdio: 'inherit' });

const ctx = await build({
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

// Bundle the server to dist/server/index.cjs.
// Mirrors the official @devvit/build-pack esbuild config (0.15.6):
// bundle, CJS format, node platform, es2020 target, node builtins external.
import { build } from 'esbuild';

await build({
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
console.log('server -> dist/server/index.cjs');

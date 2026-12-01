import { resolve } from 'node:path';
import { defineConfig } from 'vite';

// Plain Vite build for the client. Two HTML entrypoints (see devvit.json):
//   splash.html -> default entrypoint, shown inline in the feed
//   game.html   -> "game" entrypoint, opened in expanded mode
// No Devvit Vite plugin is needed for the client; the server is bundled
// separately with esbuild (scripts/build-server.mjs), mirroring the official
// @devvit/build-pack esbuild config (CJS, node platform, es2020).
export default defineConfig({
  root: 'src/client',
  // Relative asset URLs: the client may be served from a sub-path in the
  // Reddit web view, and local preview serves dist/client as root.
  base: './',
  build: {
    outDir: '../../dist/client',
    emptyOutDir: true,
    rollupOptions: {
      input: {
        splash: resolve('src/client/splash.html'),
        game: resolve('src/client/game.html'),
      },
    },
  },
});

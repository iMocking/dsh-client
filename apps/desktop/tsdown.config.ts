import { defineConfig } from 'tsdown'

/**
 * Both halves of the shell ship as CommonJS:
 * - `preload.cjs` — Electron's sandbox only executes CJS preloads;
 * - `main.cjs` — Electron's ESM loader cannot resolve bare packages through
 *   the asar filesystem, while CJS `require` goes through the patched fs,
 *   so the packaged main must be CJS to boot from the archive.
 * `electron` stays external (the runtime provides it); the workspace
 * dependencies (`@deepseek-ai/dsh`, `dsh-app-boot`) stay external too
 * (dependencies are externalized by default) so `require` resolves them
 * from the packaged node_modules at runtime.
 */
export default defineConfig({
  entry: ['lib/preload.js', 'lib/main.js'],
  outDir: 'lib',
  format: ['cjs'],
  platform: 'node',
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  clean: false,
  external: ['electron'],
})

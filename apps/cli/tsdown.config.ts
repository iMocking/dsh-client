import { defineConfig } from 'tsdown'

/**
 * The dsh CLI ships the `bin` referenced by package.json `bin`, plus the
 * launcher subpath entries (`./profile-boot`, `./process-shutdown`) that
 * embedding shells — the Electron desktop app — import to boot a profile
 * in-process. The root tsdown builds only `lib/types/index.js`, so this
 * override points at the compiled entries instead; each reachable mode
 * module bundles with its entry. Declarations come from `tsc -b` (dts:
 * false), matching every package.
 */
export default defineConfig({
  entry: ['lib/types/bin.js', 'lib/types/profile-boot.js', 'lib/types/process-shutdown.js'],
  outDir: 'lib',
  format: ['esm'],
  platform: 'node',
  target: 'es2024',
  fixedExtension: false,
  dts: false,
  clean: false,
})

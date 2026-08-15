/**
 * verify-peers.mjs — packaging gate: scan a deployed node_modules tree and
 * fail when any package's peerDependency cannot be resolved there.
 *
 * `pnpm deploy` intentionally omits peerDependencies (the consumer provides
 * them), but a packaged desktop app has no external consumer: every runtime
 * peer must be closed by the app's own dependencies. The harness's
 * service-definition packages (dsh-fs, dsh-sandbox, dsh-subprocess, ...) are
 * all declared as peers by their implementations, so this gate keeps the
 * desktop package.json honest when the dependency graph changes.
 *
 * Optional/type-only peers are skipped: @types/* (types), and native
 * optional accelerators (bufferutil, utf-8-validate, platform binaries).
 *
 * Usage: node verify-peers.mjs <deploy-dir>
 */
import { readFileSync, existsSync, realpathSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { createRequire } from 'node:module'

const deployDir = process.argv[2]
if (deployDir === undefined) throw new Error('usage: node verify-peers.mjs <deploy-dir>')
const nodeModules = join(deployDir, 'node_modules')
const require = createRequire(join(nodeModules, '__probe__.js'))

/** Peers that are types or optional native accelerators — never runtime-required. */
const SKIP = new Set([
  '@types/react',
  'bufferutil',
  'utf-8-validate',
  'node-addon-require-builtin-win32-x64-msvc',
  'node-addon-require-builtin-win32-ia32-msvc',
  'node-addon-require-builtin-win32-arm64-msvc',
  'node-addon-require-builtin-darwin-x64',
  'node-addon-require-builtin-darwin-arm64',
  'node-addon-require-builtin-linux-x64-gnu',
  'node-addon-require-builtin-linux-arm64-gnu',
])

const pkgDirs = new Set()
function collect(dir) {
  for (const entry of readdirSafe(dir) ?? []) {
    if (entry.startsWith('.')) continue
    const path = join(dir, entry)
    let real
    try { real = realpathSync(path) } catch { continue }
    if (existsSync(join(real, 'package.json'))) pkgDirs.add(real)
  }
}
function readdirSafe(path) {
  try { return readdirSync(path) } catch { return undefined }
}

collect(nodeModules)
collect(join(nodeModules, '@deepseek-ai'))

const missing = new Map()
for (const dir of pkgDirs) {
  let pkg
  try { pkg = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')) } catch { continue }
  for (const name of Object.keys(pkg.peerDependencies ?? {})) {
    if (SKIP.has(name)) continue
    try { require.resolve(name, { paths: [dir] }) } catch {
      const list = missing.get(name) ?? []
      list.push(pkg.name)
      missing.set(name, list)
    }
  }
}

if (missing.size > 0) {
  console.error('verify-peers: unresolved peerDependencies in the packaged tree:')
  for (const [name, by] of [...missing.entries()].sort()) {
    console.error(`  ${name}  <- ${by.join(', ')}`)
  }
  console.error('Add every runtime peer to apps/desktop/package.json dependencies (workspace:^).')
  process.exit(1)
}
console.log(`verify-peers: ${pkgDirs.size} packages, all peers resolved`)

/**
 * dist.mjs — package the desktop installers.
 *
 * electron-builder cannot collect pnpm `workspace:` dependencies by itself
 * (the first packaging attempt shipped an asar without @deepseek-ai/dsh), so
 * the app is first materialized into a deploy directory with `pnpm deploy`
 * (--legacy: this repo does not use inject-workspace-packages), then
 * electron-builder runs inside that directory, where every dependency is a
 * real filesystem package. Installers land in apps/desktop/release/.
 *
 * Requires: pnpm install (electron download included) and a successful
 * `npm run build` (lib/main.cjs + lib/preload.cjs).
 */
import { execSync } from 'node:child_process'
import { cpSync, mkdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const desktop = join(scriptDir, '..')
const root = join(scriptDir, '..', '..', '..')
const deployDir = join(desktop, 'release-deploy')
const outputDir = join(desktop, 'release')
const electronBuilder = join(desktop, 'node_modules', '.bin',
  process.platform === 'win32' ? 'electron-builder.cmd' : 'electron-builder')

/** Run one step with output streaming to the console. */
function step(command, options = {}) {
  console.log(`\n> ${command}`)
  execSync(command, { stdio: 'inherit', ...options })
}

// 1. Materialize the production dependency tree (workspace packages become
//    real directories in the deploy directory).
rmSync(deployDir, { recursive: true, force: true })
step(`pnpm --filter @deepseek-ai/dsh-desktop deploy --prod --legacy ${deployDir}`, { cwd: root })

// 2. Bring the built shell and packaging config into the deploy directory.
cpSync(join(desktop, 'lib'), join(deployDir, 'lib'), { recursive: true })
mkdirSync(join(deployDir, 'build'), { recursive: true })
cpSync(join(desktop, 'build', 'icon.png'), join(deployDir, 'build', 'icon.png'))
cpSync(join(desktop, 'electron-builder.yml'), join(deployDir, 'electron-builder.yml'))

// 3. Peer-integrity gate: `pnpm deploy` does not collect peerDependencies, so
//    every runtime peer of the packaged closure must be closed by the app's
//    own dependencies (the harness's service-definition packages are all
//    peers). Scan the deployed tree and fail loudly on any missing peer.
step(`node ${join(scriptDir, 'verify-peers.mjs')} ${deployDir}`, { cwd: root })

// 4. Package inside the deploy directory.
step(electronBuilder, { cwd: deployDir })

// 5. Move the artifacts to the conventional output location.
rmSync(outputDir, { recursive: true, force: true })
cpSync(join(deployDir, 'release'), outputDir, { recursive: true })
console.log('\nInstaller artifacts in', outputDir)

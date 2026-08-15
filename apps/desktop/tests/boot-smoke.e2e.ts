/**
 * Desktop shell boot path e2e: boots the shipped `web` profile in-process
 * exactly as the Electron main does (runProfile with `--port 0`), waits for
 * Loader settlement, and asserts the loopback server serves the assembled
 * index (boot-manifest injection over the vite-built dist) before disposing
 * the tree. The BrowserWindow itself is Electron-only; this covers every
 * host-side step the main process performs before createWindow.
 * @module @deepseek-ai/dsh-desktop/boot-smoke
 */

import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadLayeredEnv } from '@deepseek-ai/dsh-app-boot'
import { runProfile } from '../../cli/src/profile-boot.ts'

/** The full web-profile boot mounts the whole GUI host; generous bound. */
const BOOT_TIMEOUT_MS = 180_000

describe('dsh-desktop boot path', () => {
  let previousHome: string | undefined

  beforeEach(() => {
    previousHome = process.env.DSH_HOME
  })

  afterEach(() => {
    if (previousHome === undefined) delete process.env.DSH_HOME
    else process.env.DSH_HOME = previousHome
    delete process.env.DSH_TELEMETRY_DISABLED
  })

  it('boots the web profile in-process and serves the assembled GUI index', async () => {
    const cwd = await mkdtemp(join(tmpdir(), 'dsh-desktop-boot-'))
    process.env.DSH_HOME = join(cwd, '.dsh')
    process.env.DSH_TELEMETRY_DISABLED = '1'
    try {
      const { ctx } = await runProfile({
        environment: loadLayeredEnv('dsh'),
        profile: 'web',
        patchFiles: [],
        args: ['--port', '0'],
      })
      try {
        const loader = ctx.get('loader') as { await(): Promise<void> } | undefined
        if (loader !== undefined) await loader.await()
        const webServer = ctx.get('webServer') as { port: number } | undefined
        expect(webServer).toBeDefined()
        const port = webServer?.port ?? -1
        expect(port).toBeGreaterThan(0)
        const response = await fetch(`http://127.0.0.1:${String(port)}/`)
        expect(response.status).toBe(200)
        const html = await response.text()
        // The modules node half injects the boot manifest ahead of the shell
        // bundle, and the SPA fallback serves the vite-built dist.
        expect(html).toContain('window.__DSH_BOOT__')
        expect(html).toContain('<div id="root">')
      } finally {
        await ctx.fiber.dispose()
      }
    } finally {
      await rm(cwd, { recursive: true, force: true })
    }
  }, BOOT_TIMEOUT_MS)
})

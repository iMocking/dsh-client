/**
 * Regression for the bare-import fallback of the vendored loader's
 * `tree.import`: the Electron desktop shell boots the web profile in a
 * process with NO Node internal ESM loader (`ModuleLoader.fromInternal()`
 * returns undefined there), so entry names must resolve against the config
 * tree's `baseUrl` — the profile directory — exactly like the
 * `internal.import(name, baseUrl)` path does on plain Node. A bare
 * `import(name)` would resolve against the loader bundle and fail every
 * entry (the original Electron boot failure).
 * @module @deepseek-ai/dsh-desktop/tree-import-fallback
 */

import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import { describe, expect, it } from 'vitest'

describe('loader bare-import fallback without an internal loader', () => {
  it('resolves a bare entry name against the config tree baseUrl', async () => {
    const cwd = mkdtempSync(join(tmpdir(), 'dsh-tree-import-'))
    try {
      const base = join(cwd, 'base')
      const pkg = join(base, 'node_modules', 'fixture-entry')
      mkdirSync(pkg, { recursive: true })
      writeFileSync(join(pkg, 'package.json'), JSON.stringify({
        name: 'fixture-entry',
        type: 'module',
        main: 'index.js',
      }))
      writeFileSync(join(pkg, 'index.js'), 'export const marker = "fallback-ok"\n')

      const ctx = new Context()
      // Mirrors the host boot: app-boot assigns ctx.baseUrl on the root
      // context before mounting the Loader (never through plugin config).
      ctx.baseUrl = pathToFileURL(join(base, 'x')).href
      await ctx.plugin(Loader)
      // The Electron main process has no internal loader; the fallback must
      // then resolve through the tree base instead of the loader bundle.
      ctx.loader.internal = undefined
      const mod = await ctx.loader.import('fixture-entry')
      expect(mod).toMatchObject({ marker: 'fallback-ok' })
      await ctx.fiber.dispose()
    } finally {
      rmSync(cwd, { recursive: true, force: true })
    }
  })
})

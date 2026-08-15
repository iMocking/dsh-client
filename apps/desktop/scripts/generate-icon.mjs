/**
 * One-shot icon generator: rasterizes the project's fish favicon
 * (apps/web/public/favicon.svg, the NEXUS-cyan whale) into the packaging icon
 * (apps/desktop/build/icon.png, 256x256). The favicon is drawn onto an
 * offscreen canvas whose PNG output carries real alpha — capturePage would
 * composite the browser's opaque white canvas background instead, which is
 * exactly the white-plate bug this avoids.
 *
 * Run from the repository root:
 *   apps/desktop/node_modules/.bin/electron apps/desktop/scripts/generate-icon.mjs
 *   (or: pnpm --filter @deepseek-ai/dsh-desktop exec electron apps/desktop/scripts/generate-icon.mjs)
 *
 * electron-builder picks build/icon.png up automatically (buildResources)
 * and derives the platform formats (ico/icns) from it.
 */
import { app, BrowserWindow } from 'electron'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const scriptDir = dirname(fileURLToPath(import.meta.url))
const faviconPath = join(scriptDir, '..', '..', 'web', 'public', 'favicon.svg')
const outputPath = join(scriptDir, '..', 'build', 'icon.png')

const favicon = readFileSync(faviconPath, 'utf8')
// Nest the favicon as an SVG <image> payload: canvas.drawImage accepts an
// SVGImageElement, and the nested SVG document carries the NEXUS-cyan
// `path { fill: #00f0ff }` rule. Canvas PNG output keeps real alpha.
const faviconDataUrl = 'data:image/svg+xml;base64,' + Buffer.from(favicon).toString('base64')
const svgElement = `<svg id="fish" xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">`
  + `<image href="${faviconDataUrl}" width="256" height="256"/></svg>`

const appReady = app.whenReady()
app.whenReady().then(async () => {
  try {
    const window = new BrowserWindow({
      show: false,
      webPreferences: { offscreen: true },
    })
    const pageHtml = `<!doctype html><html style="background:transparent"><head><meta charset="utf-8"></head>`
      + `<body style="margin:0;background:transparent">${svgElement}</body></html>`
    await window.loadURL('data:text/html;base64,' + Buffer.from(pageHtml).toString('base64'))
    const dataUrl = await window.webContents.executeJavaScript(`(() => {
      try {
        const element = document.getElementById('fish').querySelector('image')
        if (!element) return 'no-image-element'
        const canvas = document.createElement('canvas')
        canvas.width = 256
        canvas.height = 256
        const context = canvas.getContext('2d')
        context.drawImage(element, 0, 0, 256, 256)
        return canvas.toDataURL('image/png')
      } catch (error) {
        return 'draw-error: ' + error.message
      }
    })()`)
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png')) {
      throw new Error(`favicon rasterization failed: ${String(dataUrl)}`)
    }
    const png = Buffer.from(dataUrl.split(',')[1] ?? '', 'base64')
    mkdirSync(dirname(outputPath), { recursive: true })
    writeFileSync(outputPath, png)
    console.log(`wrote ${outputPath} (${png.length} bytes)`)
    window.destroy()
  } catch (error) {
    console.error('generate-icon failed:', error)
    process.exitCode = 1
  } finally {
    app.exit(process.exitCode ?? 0)
  }
})
void appReady

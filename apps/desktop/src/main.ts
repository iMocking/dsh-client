/**
 * @deepseek-ai/dsh-desktop — Electron main process.
 *
 * The desktop shell boots the exact same `web` profile the CLI boots for
 * `dsh web` (same runProfile composition, same patch layers), then opens a
 * native BrowserWindow against the loopback URL once the Loader tree settles.
 * The renderer is the unmodified web shell talking to the unmodified /api
 * carrier, so every GUI feature behaves identically to the browser surface.
 *
 * Window chrome: the window is frameless and the application menu is removed;
 * the preload half injects a custom header (drag region, fish logo, window
 * controls) whose styling rides the shell's `--dsw-alias-*` theme tokens, so
 * appearance plugins restyle it live. Keyboard conveniences that the menu
 * used to provide (reload, devtools) move to `before-input-event`.
 *
 * Branding: every icon the shell owns — tray, taskbar, header logo — derives
 * from the project's existing fish favicon (apps/web/public/favicon.svg).
 * The renderer rasterizes it once on a canvas and hands the PNG data URL to
 * `dsh:set-icon`; nothing is duplicated into this package.
 *
 * Security posture: contextIsolation with a sandboxed preload; navigation and
 * window.open confined to the app origin / system browser.
 * @module @deepseek-ai/dsh-desktop/main
 */

import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  app, BrowserWindow, dialog, ipcMain, Menu, nativeImage, shell, Tray,
} from 'electron'
import { loadLayeredEnv } from '@deepseek-ai/dsh-app-boot'
import { runProfile } from '@deepseek-ai/dsh/profile-boot'

/** The profile every desktop session boots: the shipped web profile, shared with `dsh web`. */
const PROFILE = 'web'

/**
 * The app's own flags handed to the profile: bind an OS-assigned loopback
 * port so the desktop app can run alongside a browser `dsh web` without
 * fighting over 3080.
 */
const PROFILE_ARGS: readonly string[] = ['--port', '0']

/** Window and tray title. */
const APP_TITLE = 'DeepSeek Harness'

/**
 * IPC channel names — kept in sync with the preload half (the renderer never
 * mints these itself; the preload wraps them behind the injected chrome).
 */
const WINDOW_CONTROL_CHANNEL = 'dsh:window-control'
const WINDOW_STATE_CHANNEL = 'dsh:window-state'
const SET_ICON_CHANNEL = 'dsh:set-icon'

/** Structural shape of the booted host tree (no host Context import in the shell). */
interface HostTree {
  fiber: { dispose(): Promise<void> }
  get(service: string): unknown
}

/** The disposed tree, set once the profile boot settles. */
let hostTree: HostTree | undefined
/** The active main window, if any. */
let mainWindow: BrowserWindow | undefined
/** The system tray, created once the renderer delivers the fish icon. */
let tray: Tray | undefined
/** The last fish icon delivered by the renderer (reapplied to recreated windows). */
let appIcon: Electron.NativeImage | undefined
/** The resolved loopback URL, set once the tree is ready. */
let bootUrl: string | undefined
/** Teardown in progress: app.exit() paths must not re-enter. */
let quitting = false

/**
 * Render an error and its whole cause chain, expanding AggregateError
 * `errors` arrays the default console inspection elides — the loader wraps
 * failing entries in nested aggregates, and the failing entry is the one
 * line that matters.
 * @param error - the thrown value.
 * @returns a multi-line diagnostic.
 */
function dumpCauses(error: unknown): string {
  const lines: string[] = []
  let current: unknown = error
  let depth = 0
  while (current !== undefined && depth < 10) {
    const entry = current as { message?: unknown; errors?: readonly unknown[]; cause?: unknown; stack?: unknown }
    lines.push(`[${String(depth)}] ${typeof entry.message === 'string' ? entry.message : String(current)}`)
    for (const nested of entry.errors ?? []) {
      const nestedError = nested as { stack?: unknown; message?: unknown }
      lines.push(`  [entry] ${typeof nestedError.stack === 'string' ? nestedError.stack : String(nested)}`)
    }
    current = entry.cause
    depth += 1
  }
  return lines.join('\n')
}

/**
 * Boot the web profile in-process and open the window against it.
 * Boot failures surface in a native error dialog (plus stderr and a crash
 * log under the app's user data) instead of a dead window.
 */
async function bootAndOpen(): Promise<void> {
  try {
    const { ctx } = await runProfile({
      environment: loadLayeredEnv('dsh'),
      profile: PROFILE,
      patchFiles: [],
      args: PROFILE_ARGS,
      // Electron's main process cannot load Node's `--expose-internals`, which
      // the Cordis HMR service requires, so the post-boot config hot-reload
      // chain is skipped: cordis.patch.yml edits apply on the next app start.
      watchUserConfig: false,
    })
    hostTree = ctx as unknown as HostTree
    // The web-runtime row prints its URL line only after the Loader tree
    // settles; the window must not open against a half-mounted tree (routes,
    // the boot-manifest index tap, and the /api owner all mount with it).
    const loader = ctx.get('loader') as { await(): Promise<void> } | undefined
    if (loader !== undefined) await loader.await()
    const webServer = ctx.get('webServer') as { port: number } | undefined
    if (webServer === undefined) throw new Error('dsh-desktop: webServer service missing after boot')
    bootUrl = `http://127.0.0.1:${String(webServer.port)}`
    createWindow(bootUrl)
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error)
    const diagnostic = dumpCauses(error)
    console.error(`dsh-desktop: failed to start:\n${diagnostic}`)
    try {
      writeFileSync(join(app.getPath('userData'), 'crash.log'), `${new Date().toISOString()}\n${diagnostic}\n`)
    } catch {
      // The crash log is best-effort; the dialog below is the real surface.
    }
    dialog.showErrorBox('DeepSeek Harness failed to start', message)
    app.exit(1)
  }
}

/** Show and focus the main window (tray and second-instance entry points). */
function showMainWindow(): void {
  const window = mainWindow
  if (window === undefined) return
  if (window.isMinimized()) window.restore()
  window.show()
  window.focus()
}

/** Broadcast the window's maximized state to the chrome in the renderer. */
function broadcastMaximized(window: BrowserWindow): void {
  if (!window.isDestroyed()) {
    window.webContents.send(WINDOW_STATE_CHANNEL, { maximized: window.isMaximized() })
  }
}

/**
 * Create the main window over the resolved loopback URL. Frameless: the
 * injected chrome owns the title bar (drag region, window controls), so the
 * window is created without a frame and without an application menu. The
 * window shows only after the page rendered (no white flash); navigation and
 * popups stay on the app origin, and http(s) links open in the system
 * browser.
 * @param url - the loopback URL of the in-process web server.
 */
function createWindow(url: string): void {
  const window = new BrowserWindow({
    width: 1280,
    height: 860,
    minWidth: 940,
    minHeight: 620,
    show: false,
    backgroundColor: '#111418',
    title: APP_TITLE,
    // Frameless: the preload-injected chrome provides the drag region and the
    // window controls; the system title bar (and its buttons) never appear.
    frame: false,
    webPreferences: {
      // preload.cjs: the sandbox shim only executes CommonJS preloads.
      // __dirname resolves to lib/ in the bundled CommonJS main.
      preload: join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  mainWindow = window
  if (appIcon !== undefined) window.setIcon(appIcon)
  window.once('ready-to-show', () => { window.show() })
  window.on('closed', () => { if (mainWindow === window) mainWindow = undefined })
  // Maximize/restore state drives the chrome's maximize button glyph.
  window.on('maximize', () => { broadcastMaximized(window) })
  window.on('unmaximize', () => { broadcastMaximized(window) })

  // With the application menu removed, its accelerators are gone too. Keep the
  // developer conveniences on keyboard shortcuts handled below the page.
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return
    const key = input.key.toLowerCase()
    const mod = input.control || input.meta
    if (input.key === 'F12' || (mod && input.shift && key === 'i')) {
      event.preventDefault()
      window.webContents.toggleDevTools()
    } else if (mod && !input.shift && key === 'r') {
      event.preventDefault()
      window.webContents.reload()
    }
  })

  window.webContents.setWindowOpenHandler(({ url: target }) => {
    if (target.startsWith('https://') || target.startsWith('http://')) void shell.openExternal(target)
    return { action: 'deny' }
  })
  window.webContents.on('will-navigate', (event, target) => {
    if (new URL(target).origin !== new URL(url).origin) event.preventDefault()
  })
  void window.loadURL(url)
}

/**
 * Tear down the host tree (bounded to five seconds) and exit the app.
 * Idempotent: the first caller wins and app.exit() skips further events.
 * @param code - the process exit code.
 */
async function shutdownApp(code: number): Promise<void> {
  if (quitting) return
  quitting = true
  try {
    tray?.destroy()
    tray = undefined
    const tree = hostTree
    if (tree !== undefined) {
      await Promise.race([
        tree.fiber.dispose(),
        new Promise<void>((resolve) => { setTimeout(resolve, 5_000) }),
      ])
    }
  } finally {
    app.exit(code)
  }
}

/**
 * Register the window-chrome IPC surface:
 * - `dsh:window-control` — minimize / maximize-restore / close requests from
 *   the injected header buttons;
 * - `dsh:window-state` — query + broadcast of the maximized state;
 * - `dsh:set-icon` — the renderer's rasterized fish favicon (PNG data URL),
 *   applied to the window/taskbar and the system tray.
 */
function registerWindowIpc(): void {
  ipcMain.on(WINDOW_CONTROL_CHANNEL, (event, action: unknown) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (window === null) return
    switch (action) {
      case 'minimize':
        window.minimize()
        break
      case 'maximize':
        if (window.isMaximized()) window.unmaximize()
        else window.maximize()
        break
      case 'close':
        window.close()
        break
    }
  })
  ipcMain.on(WINDOW_STATE_CHANNEL, (event) => {
    const window = BrowserWindow.fromWebContents(event.sender)
    if (window !== null) broadcastMaximized(window)
  })
  ipcMain.handle(SET_ICON_CHANNEL, (event, dataUrl: unknown) => {
    if (typeof dataUrl !== 'string' || !dataUrl.startsWith('data:image/png')) return false
    const image = nativeImage.createFromDataURL(dataUrl)
    if (image.isEmpty()) return false
    appIcon = image
    const window = BrowserWindow.fromWebContents(event.sender)
    if (window !== null) window.setIcon(image)
    ensureTray(image)
    console.log('dsh-desktop: window and tray icons ready (fish favicon)')
    return true
  })
}

/**
 * Create the system tray once the fish icon arrives: a context menu with
 * show/quit, double-click to restore the window. Icon-only tray (no tooltip
 * text on the tray itself); the tooltip names the app.
 * @param image - the full-size fish icon delivered by the renderer.
 */
function ensureTray(image: Electron.NativeImage): void {
  if (tray !== undefined) return
  tray = new Tray(image.resize({ width: 16, height: 16 }))
  tray.setToolTip(APP_TITLE)
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: `显示 ${APP_TITLE}`, click: () => { showMainWindow() } },
    { type: 'separator' },
    { label: '退出', click: () => { void shutdownApp(0) } },
  ]))
  tray.on('double-click', () => { showMainWindow() })
}

// A second launch focuses the existing window instead of starting a second
// host tree over the same profile directory.
if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.setAppUserModelId('ai.deepseek.harness')
  app.on('second-instance', () => { showMainWindow() })
  app.on('window-all-closed', () => {
    // macOS convention: the app stays in the dock; everywhere else the
    // window IS the app, so closing it shuts the host tree down.
    if (process.platform !== 'darwin') void shutdownApp(0)
  })
  app.on('before-quit', (event) => {
    if (quitting) return
    event.preventDefault()
    void shutdownApp(0)
  })
  app.on('activate', () => {
    if (mainWindow === undefined && bootUrl !== undefined) createWindow(bootUrl)
  })
  void app.whenReady().then(() => {
    // No application menu: the frameless chrome owns the window surface.
    Menu.setApplicationMenu(null)
    registerWindowIpc()
    void bootAndOpen()
  })
}

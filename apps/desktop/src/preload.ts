/**
 * @deepseek-ai/dsh-desktop — sandboxed preload.
 *
 * Renders the desktop window chrome over the unmodified web shell:
 * - a frameless drag header (fish logo + app title) whose styling rides the
 *   shell's theme token system (`--dsw-alias-*` CSS variables), so appearance
 *   plugins — the theme registry's override layers, custom token plugins like
 *   theme-triptych — restyle it live, exactly like every other surface;
 * - the window controls (minimize / maximize-restore / close) driving IPC to
 *   the main process;
 * - the tray + window icon pipeline: the page's own favicon (the project's
 *   fish/whale mark) is rasterized once on a canvas and handed to the main
 *   process as a PNG data URL — no icon asset is duplicated in this package.
 *
 * The page's JS never sees this code (contextIsolation); it only observes the
 * chrome DOM and the favicon-derived app icon. The browser surface (`dsh web`)
 * never runs this preload, so the page stays byte-identical there.
 * @module @deepseek-ai/dsh-desktop/preload
 */

import { contextBridge, ipcRenderer } from 'electron'

// Mirrors the main process channel names (kept in sync by hand).
const WINDOW_CONTROL_CHANNEL = 'dsh:window-control'
const WINDOW_STATE_CHANNEL = 'dsh:window-state'
const SET_ICON_CHANNEL = 'dsh:set-icon'

/** Chrome height in px; the page root is pushed down by the same amount. */
const CHROME_HEIGHT = 40

/** Chrome root id — also the "already injected" marker. */
const CHROME_ID = 'dsh-window-chrome'

/**
 * The whale mark, byte-identical to apps/web/public/favicon.svg — the
 * project's fish logo (same shape as the ui-primitives FishLogo component).
 * Inlined so the header needs no network fetch for branding.
 */
const FISH_PATH = 'M48.8354 10.0479C48.3232 9.79199 48.1025 10.2798 47.8032 10.5278C47.7007 10.6079 47.6143 10.7119 47.5273 10.8076C46.7793 11.624 45.9048 12.1597 44.7622 12.0957C43.0923 12 41.666 12.5356 40.4058 13.8398C40.1377 12.2319 39.2476 11.272 37.8926 10.6558C37.1836 10.3359 36.4668 10.0156 35.9702 9.31982C35.6235 8.82373 35.5293 8.27197 35.356 7.72754C35.2456 7.3999 35.1353 7.06396 34.7651 7.00781C34.3633 6.94385 34.2056 7.2876 34.0479 7.57568C33.418 8.75195 33.1733 10.0479 33.1973 11.3599C33.2524 14.312 34.4736 16.6641 36.8999 18.3359C37.1758 18.5278 37.2466 18.7197 37.1597 19C36.9946 19.5757 36.7974 20.1357 36.624 20.7119C36.5137 21.0801 36.3486 21.1597 35.9624 21C34.6309 20.4321 33.481 19.5918 32.4644 18.5757C30.7393 16.8721 29.1792 14.9917 27.2334 13.52C26.7764 13.1758 26.3193 12.856 25.8467 12.5518C23.8618 10.584 26.1069 8.96777 26.627 8.77588C27.1704 8.57568 26.8159 7.8877 25.0591 7.896C23.3022 7.90381 21.6953 8.50391 19.647 9.30371C19.3477 9.42383 19.0322 9.51172 18.7095 9.58398C16.8501 9.22363 14.9199 9.14355 12.9033 9.37598C9.10596 9.80762 6.07275 11.6396 3.84326 14.7681C1.16455 18.5278 0.53418 22.7998 1.30664 27.2559C2.11768 31.9521 4.46582 35.8398 8.07373 38.8799C11.8159 42.0322 16.1255 43.5762 21.041 43.2803C24.0269 43.104 27.3516 42.6963 31.1016 39.4561C32.0469 39.936 33.0396 40.1279 34.686 40.272C35.9546 40.3921 37.1758 40.208 38.1211 40.0078C39.6021 39.688 39.4995 38.2881 38.9639 38.0322C34.623 35.9678 35.5762 36.8081 34.71 36.1279C36.9155 33.4639 40.2402 30.6958 41.54 21.728C41.6426 21.0161 41.5557 20.5679 41.54 19.9917C41.5322 19.6396 41.6108 19.5039 42.0049 19.4639C43.0923 19.3359 44.1479 19.0317 45.1167 18.4878C47.9292 16.9199 49.064 14.3438 49.3315 11.2559C49.3711 10.7837 49.3237 10.2959 48.8354 10.0479ZM24.3262 37.8398C20.1196 34.4639 18.0791 33.3521 17.2358 33.3999C16.4482 33.4482 16.5898 34.3682 16.7632 34.9678C16.9443 35.5601 17.1812 35.9683 17.5117 36.4878C17.7402 36.832 17.8979 37.3442 17.2832 37.728C15.9282 38.584 13.5728 37.4399 13.4624 37.3838C10.7207 35.7358 8.42822 33.5601 6.81348 30.584C5.25342 27.7197 4.34766 24.6479 4.19775 21.3677C4.1582 20.5757 4.38672 20.2959 5.15869 20.1519C6.17529 19.96 7.22314 19.9199 8.23926 20.0718C12.5327 20.7119 16.1885 22.6719 19.2529 25.7759C21.002 27.5439 22.3252 29.6558 23.6885 31.7202C25.1377 33.9121 26.6978 36 28.6831 37.7119C29.3843 38.312 29.9434 38.7681 30.479 39.104C28.8643 39.2881 26.1699 39.3281 24.3262 37.8398ZM26.3433 24.6001C26.3433 24.248 26.6191 23.9678 26.9658 23.9678C27.0444 23.9678 27.1152 23.9839 27.1782 24.0078C27.2651 24.04 27.3438 24.0879 27.4067 24.1602C27.5171 24.272 27.5801 24.4321 27.5801 24.6001C27.5801 24.9521 27.3042 25.2319 26.9575 25.2319C26.6108 25.2319 26.3433 24.9521 26.3433 24.6001ZM32.6064 27.8799C32.2046 28.0479 31.8027 28.1919 31.4165 28.208C30.8179 28.2397 30.1641 27.9922 29.8096 27.688C29.2583 27.2158 28.8643 26.9521 28.6987 26.1279C28.6279 25.7759 28.6675 25.2319 28.7305 24.9199C28.8721 24.248 28.7144 23.8159 28.2495 23.4238C27.8716 23.104 27.3911 23.0161 26.8633 23.0161C26.666 23.0161 26.4849 22.9277 26.3511 22.856C26.1304 22.7441 25.9492 22.4639 26.1226 22.1201C26.1777 22.0078 26.4458 21.7358 26.5088 21.688C27.2256 21.272 28.0527 21.4077 28.8169 21.7197C29.5259 22.0161 30.0615 22.5601 30.834 23.3281C31.6216 24.2559 31.7632 24.5117 32.2124 25.208C32.5669 25.752 32.8901 26.312 33.1104 26.9521C33.2446 27.3521 33.0713 27.6802 32.6064 27.8799Z'

/** Theme token CSS variables (with dark fallbacks for pre-theme boot). */
const THEME = {
  surface: 'var(--dsw-alias-bg-layer-1, #17181c)',
  surfaceHover: 'var(--dsw-alias-bg-layer-2, rgba(255, 255, 255, 0.06))',
  border: 'var(--dsw-alias-border-l1, rgba(255, 255, 255, 0.08))',
  labelSecondary: 'var(--dsw-alias-label-secondary, #9aa4b2)',
  labelPrimary: 'var(--dsw-alias-label-primary, #e8eaed)',
  brand: 'var(--dsw-alias-brand-primary, #4d6bfe)',
  danger: 'var(--dsw-alias-state-error-primary, #e5484d)',
} as const

/** Window-control button glyphs (currentColor line icons, 10x10 grid). */
const GLYPHS = {
  minimize: '<svg width="10" height="10" viewBox="0 0 10 10"><path d="M0 4.5h10v1H0z" fill="currentColor"/></svg>',
  maximize: '<svg width="10" height="10" viewBox="0 0 10 10"><path d="M0.5 0.5h9v9h-9z" fill="none" stroke="currentColor"/></svg>',
  restore: '<svg width="10" height="10" viewBox="0 0 10 10"><path d="M2.5 2.5V0.5h7v7h-2" fill="none" stroke="currentColor"/><path d="M0.5 2.5h7v7h-7z" fill="none" stroke="currentColor"/></svg>',
  close: '<svg width="10" height="10" viewBox="0 0 10 10"><path d="M0.5 0.5l9 9M9.5 0.5l-9 9" stroke="currentColor"/></svg>',
} as const

/**
 * Build one window-control button: fixed-size hit area, theme-colored glyph,
 * hover feedback, and the IPC action on click.
 * @param action - the window control to request.
 * @param label - accessibility label and tooltip.
 * @param glyph - the button's svg markup.
 * @param hover - hover background; the close button uses the danger token.
 * @returns the button element.
 */
function controlButton(
  action: 'minimize' | 'maximize' | 'close',
  label: string,
  glyph: string,
  hover: string,
): HTMLButtonElement {
  const button = document.createElement('button')
  button.type = 'button'
  button.title = label
  button.setAttribute('aria-label', label)
  button.style.cssText = [
    'width:46px',
    'height:100%',
    'display:flex',
    'align-items:center',
    'justify-content:center',
    'border:0',
    'margin:0',
    'padding:0',
    'background:transparent',
    `color:${THEME.labelSecondary}`,
    'cursor:default',
  ].join(';')
  button.innerHTML = glyph
  button.addEventListener('mouseenter', () => {
    button.style.background = hover
    button.style.color = THEME.labelPrimary
  })
  button.addEventListener('mouseleave', () => {
    button.style.background = 'transparent'
    button.style.color = THEME.labelSecondary
  })
  button.addEventListener('click', () => { ipcRenderer.send(WINDOW_CONTROL_CHANNEL, action) })
  return button
}

/**
 * Inject the window chrome: drag header with the fish logo and title on the
 * left, window controls on the right, plus the page-shift rule that makes the
 * header a real bar instead of an overlay. Idempotent.
 */
function injectChrome(): void {
  if (document.getElementById(CHROME_ID) !== null) return

  const host = document.createElement('div')
  host.id = CHROME_ID
  host.style.cssText = [
    // The chrome is window-level chrome, not part of the content document:
    // fixed to the full viewport width (100vw includes the scrollbar gutter,
    // so the bar is never cut off) and decoupled from any content scroll —
    // exactly like a conventional desktop title bar. Content scrolling is
    // clamped into the content containers below (html/body never scroll), so
    // no global scrollbar can ever cross the header.
    'position:fixed',
    'top:0',
    'left:0',
    'width:100vw',
    `height:${CHROME_HEIGHT}px`,
    'display:flex',
    'align-items:center',
    'justify-content:space-between',
    `background:${THEME.surface}`,
    `border-bottom:1px solid ${THEME.border}`,
    `color:${THEME.labelSecondary}`,
    'z-index:2147483647',
    '-webkit-app-region:drag',
    'user-select:none',
  ].join(';')

  // Brand block: fish logo + title.
  const brand = document.createElement('div')
  brand.style.cssText = 'display:flex;align-items:center;gap:8px;padding:0 14px;font-size:13px;font-weight:600;letter-spacing:0.2px;'
  const logo = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  logo.setAttribute('width', '16')
  logo.setAttribute('height', '16')
  logo.setAttribute('viewBox', '0 0 50 50')
  logo.setAttribute('aria-hidden', 'true')
  logo.style.flex = 'none'
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', FISH_PATH)
  path.style.fill = THEME.brand
  logo.appendChild(path)
  const title = document.createElement('span')
  title.textContent = 'DeepSeek Harness'
  brand.append(logo, title)

  // Window controls (never drag).
  const controls = document.createElement('div')
  controls.style.cssText = 'display:flex;align-items:center;height:100%;-webkit-app-region:no-drag;'
  const maximizeButton = controlButton('maximize', '最大化', GLYPHS.maximize, THEME.surfaceHover)
  controls.append(
    controlButton('minimize', '最小化', GLYPHS.minimize, THEME.surfaceHover),
    maximizeButton,
    controlButton('close', '关闭', GLYPHS.close, THEME.danger),
  )

  host.append(brand, controls)
  document.body.prepend(host)

  // The shell layout is a 100% height chain (html → body → #root → AppFrame).
  // The chrome is fixed overlay chrome, so the root gets the remaining height
  // below it; and the document itself never scrolls — every scrollbar belongs
  // to a content container below the header, so no scrollbar can cross it.
  const style = document.createElement('style')
  style.textContent = [
    'html,body{overflow:hidden !important}',
    `html body #root{margin-top:${CHROME_HEIGHT}px !important;height:calc(100% - ${CHROME_HEIGHT}px) !important}`,
    'html body #root>div{height:100%}',
  ].join('\n')
  ;(document.head ?? document.documentElement).appendChild(style)

  // Maximize/restore glyph sync: query on boot, then follow broadcasts.
  const sync = (maximized: boolean): void => {
    maximizeButton.innerHTML = maximized ? GLYPHS.restore : GLYPHS.maximize
    maximizeButton.title = maximized ? '还原' : '最大化'
    maximizeButton.setAttribute('aria-label', maximizeButton.title)
  }
  ipcRenderer.on(WINDOW_STATE_CHANNEL, (_event, state: unknown) => {
    const maximized = typeof state === 'object' && state !== null
      && (state as { maximized?: unknown }).maximized === true
    sync(maximized)
  })
  ipcRenderer.send(WINDOW_STATE_CHANNEL)
}

/**
 * Rasterize the page favicon (the fish mark) into a 256x256 PNG data URL and
 * hand it to the main process for the tray and window icons. Best-effort:
 * a failure only leaves the shell without a tray icon.
 */
async function renderAppIcon(): Promise<void> {
  try {
    // createImageBitmap rejects SVG blobs (raster formats only), so load the
    // favicon through an <img> element — the canonical SVG image source —
    // and draw that onto the raster canvas.
    const iconUrl = new URL('/favicon.svg', window.location.href).href
    const image = new Image()
    image.src = iconUrl
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve()
      image.onerror = () => reject(new Error('favicon image failed to load'))
    })
    const canvas = document.createElement('canvas')
    canvas.width = 256
    canvas.height = 256
    const context = canvas.getContext('2d')
    if (context === null) return
    context.drawImage(image, 0, 0, 256, 256)
    const accepted = await ipcRenderer.invoke(SET_ICON_CHANNEL, canvas.toDataURL('image/png'))
    console.log('dsh-desktop: window and tray icons ready:', accepted)
  } catch (error) {
    console.warn('dsh-desktop: icon delivery failed', error)
  }
}

const boot = (): void => {
  injectChrome()
  void renderAppIcon()
}

if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', boot, { once: true })
} else {
  boot()
}

contextBridge.exposeInMainWorld('dshDesktop', {
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
  },
})

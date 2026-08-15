# dsh-desktop — Electron desktop shell for the DeepSeek Harness GUI

`@deepseek-ai/dsh-desktop` boots the same `web` profile the CLI boots for
`dsh web` — in-process, inside the Electron main process — and opens it in a
native window. The renderer is the **unmodified** web shell over the
**unmodified** `/api` carrier, so every GUI feature works identically to the
browser surface: sessions, approvals, goals, subagents, dynamic Cordis
plugins, skills, workflows, model settings, agent presets.

This is the first step of the planned desktop shape (see the design notes on
Electron in `docs/subsystems/web-server.md` and the GUI layering note): the
host tree, the protocol, and the client shell are untouched; the desktop
shell adds the native window, menu, single-instance lock, and lifecycle
ownership. A later step can swap the HTTP carrier for the reserved IPC
bridge without changing any business code.

## Run from the repository

Prerequisites: the repository must be installed and built
(`pnpm install`, then `pnpm run build` — the web frontend dist and the CLI
`lib/` bundles are runtime dependencies).

```sh
# build the shell and launch the app
pnpm run desktop:dev
# or from this directory
pnpm --filter @deepseek-ai/dsh-desktop run dev
```

What happens on launch:

1. `runProfile` boots the `web` profile exactly like `dsh web`, with one
   flag difference: `--port 0`, so the OS assigns a free loopback port and
   the desktop app never collides with a browser `dsh web` on 3080.
   (`watchUserConfig: false`: Electron's main process has no
   `--expose-internals`, which the Cordis HMR service requires, so
   `cordis.patch.yml` edits apply on the next app start instead of live.)
2. Once the Loader tree settles, a frameless `BrowserWindow` opens
   `http://127.0.0.1:<port>` with `contextIsolation` on and a sandboxed
   preload. There is no system title bar and no application menu: the preload
   injects a custom window chrome — drag header with the fish logo and
   minimize/maximize/close controls — styled with the shell's `--dsw-alias-*`
   theme tokens, so appearance plugins (themes, token overrides) restyle the
   chrome live. Reload/devtools stay available via Ctrl+R / F12 (handled
   below the page, since the menu is gone).
3. The page favicon (the project's fish mark) is rasterized once and reused
   for every icon the shell owns: the taskbar/window icon and the system
   tray (show/quit context menu, double-click restores the window). No icon
   asset is duplicated; the packaging icon is generated from the same
   favicon by `scripts/generate-icon.mjs` into `build/icon.png`.
4. Closing the window (Windows/Linux) or quitting the app (macOS Cmd+Q, or
   the tray's Quit) disposes the whole host tree (bounded to 5 s) before
   exit; a second launch focuses the existing window instead of booting a
   second host.

The profile, `$DSH_HOME`, settings, credentials, and persisted sessions are
**shared with the CLI**: desktop and `dsh web` are two windows onto the same
installation. The browser surface is untouched by the desktop chrome: the
preload only runs under Electron, so `dsh web` pages stay byte-identical.

## Packaging installers

```sh
pnpm run desktop:dist
# or: pnpm --filter @deepseek-ai/dsh-desktop run dist
```

`scripts/dist.mjs` runs the pipeline: `pnpm deploy` materializes the
production dependency tree (electron-builder cannot collect pnpm
`workspace:` dependencies by itself), a peer-integrity gate
(`scripts/verify-peers.mjs`) fails on any unresolved runtime peer, then
`electron-builder` emits NSIS (Windows), dmg (macOS), and AppImage (Linux)
installers into `apps/desktop/release/`. Notes for distribution work:

- Electron's bundled Node must satisfy the repository `engines`
  (`^22.19.0 || >=24.0.0`); verify with the rendered `window.dshDesktop.versions.node`.
- The shell ships **without asar**: electron-builder 26.x writes no index
  records for asarUnpack files (Electron cannot reach them), and the profile
  boot heals `$DSH_HOME/profiles/node_modules` with junctions that need real
  filesystem targets — a plain directory layout makes both work natively.
- The packaged app must ship the web frontend dist and the CLI config
  (`config/agent-presets`) — both live inside `@deepseek-ai/dsh-web-app` /
  `@deepseek-ai/dsh` and ride along with the production dependency graph.
- All runtime peers of the packaged closure (the harness's service-definition
  packages) are declared in this package's own `dependencies`; the packaging
  gate enforces that.
- A packaged app resolves its own installation as the profile bundle anchor
  (`healProfilesModuleFallback` + `INSTALL_ANCHOR`), so first launch
  initializes `$DSH_HOME/profiles/web` from the shipped template like the CLI.
- `electronVersion` is pinned in `electron-builder.yml` because the deploy
  directory excludes devDependencies (electron itself).
- Regenerate the packaging icon after favicon changes:
  `pnpm --filter @deepseek-ai/dsh-desktop exec electron apps/desktop/scripts/generate-icon.mjs`.

## Development notes

- DevTools: `F12` or `Ctrl+Shift+I`; reload: `Ctrl+R` (handled below the page,
  since the frameless window has no menu).
- The model-facing surface prompt still names the Web GUI URL; that wording
  moves to the desktop context when the IPC-bridge shape lands.
- The `web` profile keeps its `--trusted-host`/`--host` flags for browser
  use; the desktop shell always binds loopback on an ephemeral port.

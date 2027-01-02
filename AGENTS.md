# Agent Development Entry Point

This repository is the persistent source of development context. Do not assume that any chat history is available.

## Before substantial changes

1. Read [`docs/INDEX.md`](docs/INDEX.md).
2. Read [`docs/CURRENT_STATE.md`](docs/CURRENT_STATE.md).
3. Read only the stable/domain documents relevant to the task.
4. Run `git status --short --branch` and preserve all user changes.
5. Confirm the requested scope. Do not turn a diagnosis, review, or documentation task into an implementation task.

## Non-negotiable product constraints

- Keep the app a small Tauri 2 desktop monitor with a static HTML/CSS/TypeScript frontend compiled to unbundled browser ES modules; do not migrate frameworks or add a bundler without explicit approval and evidence.
- Keep the explicit frontend language/type-library baseline at `ES2025`, retain native `ES2022` module output, and require macOS 12.0 or later. TypeScript does not polyfill system WebViews; review newly used language features and runtime APIs against supported macOS WKWebView and Linux WebKitGTK versions instead of assuming the target alone guarantees compatibility.
- The monitor is fixed at 211 logical pixels wide. All four WebViews use a scale of `211/208`. Keep the monitor's 208 CSS pixel layout and measure the following content dimensions in CSS pixels. Convert once at the native boundary and include the WebView scale in work-area limits. At process startup (including login) and after each successful addition, fit visible quote rows, `24px` section headers and the fixed `44px` footer within the space from the window top to the current display's work-area bottom. Without headers and with enough space, 0–1/2/3/4 rows use `103/136/169/202px`, and each additional row adds `33px`. Five or more visible quote rows also support manual height adjustment within that limit. Longer watchlists continue scrolling internally. Management hides the footer and keeps the current quote window height, including manual adjustments. Scroll management results internally.
- BTC and ETH real-USD rows are first-run defaults. Every quote row can be removed or reordered. Preserve a saved empty watchlist across restarts. There is no application-level count limit for additional supported products. These include Coinbase online real-USD crypto spot, officially cataloged Bybit/Gate stock-related USDT perpetuals, OKX crypto USDT spot plus crypto/TradFi USDT perpetuals, Bitget forex CFDs quoted in each pair's second currency, and the two fixed delayed Eastmoney listings (DJIA in points and DIA in USD). The application must preserve the persisted display order, must not truncate a valid watchlist or disable addition because of selected count, and must not reconnect market feeds for a display-only reorder. Provider and machine limits still apply in practice.
- Market data must be free and keyless for the user. Crypto spot USD means real USD. Never silently substitute USDT/USDC or OKX's combined USD/USDC book. The user separately approved OKX crypto USDT spot and USDT perpetuals. Preserve their distinct IDs and visible `/USDT` / `.P` / `USDT永续` labels. Preserve the official crypto, equity, commodity, forex, bond, index or ETF class. TradFi perpetuals are derivatives, not direct ownership. Subscribe/query only exact official mappings and never guess another exchange's symbol.
- Change is the current UTC+0 calendar-day change, calculated from the displayed exchange's own open. Never restore rolling 24-hour change or mix sources.
- Always keep chart zoom instantaneous on every platform and input path, including wheel, trackpad, buttons and keyboard. Never introduce smooth scrolling, easing, animated zoom transitions or app-generated inertia, even as an optional setting. Apply the available scale immediately on each input. A repaint may be coalesced into the next frame. This requirement takes precedence over future TradingView design changes.
- Closing the compact monitor hides it to the tray. Only the tray Quit action exits the process. Keep the compact monitor out of the taskbar/Dock and do not restore its old redundant minimize button. The chart is a normal decorated window with taskbar/application-switcher presence, minimize/maximize/close controls, and reusable close-to-hide behavior; on macOS its open/minimized lifetime enables the app's Dock entry, which is removed when the chart closes.
- The K-line chart's left tool rail and its drawing menus have custom Chinese hints on hover and keyboard focus. The independent US session lamp shows a brief closure reason only when closed and the pointer hovers over its dot or label without a button held, or the user tabs to it. Restoring focus or clicking elsewhere in the title bar must leave the hint hidden. Keep hover text off all other surfaces. Never use HTML `title`, dynamic `.title` or a tray tooltip. Keep `aria-label` for nonvisual descriptions.
- Do not widen CSP origins or Tauri permissions casually. Dynamic size is computed and clamped in Rust to selected content and the current monitor work area; the frontend may request only the quote-height command and must not receive arbitrary resize permission.
- Main-window `dragDropEnabled` remains false so HTML5 row reordering works on Windows; external drops must be prevented in the page. This does not change title-bar window dragging or the bottom height handle.

The rationale and rejected alternatives are authoritative in [`docs/DECISIONS.md`](docs/DECISIONS.md). Market-data details are authoritative in [`docs/MARKET_DATA.md`](docs/MARKET_DATA.md).

## Commands

Use `npm.cmd` on Windows because PowerShell execution policy may block `npm.ps1`.

```powershell
npm.cmd ci
npm.cmd run check
npm.cmd run dev
npm.cmd run build:windows

cargo fmt --all --manifest-path src-tauri\Cargo.toml -- --check
cargo test --locked --manifest-path src-tauri\Cargo.toml
cargo check --locked --manifest-path src-tauri\Cargo.toml
cargo clippy --locked --all-targets --manifest-path src-tauri\Cargo.toml -- -D warnings

git diff --check
git status --short --branch
```

There is no standalone lint script. `npm.cmd run check` performs strict application/test TypeScript checks, the Node test suite through `tsx`, and a clean frontend emit into ignored `dist/`. See [`docs/CURRENT_STATE.md`](docs/CURRENT_STATE.md) for the last verified results, not this file.

## Change discipline

- Update tests with changes to market semantics, persistence, UI constraints, native commands, CSP, or release behavior.
- Keep product code and documentation changes scoped. Do not reformat unrelated files.
- Do not run UI tests that take over the user's desktop windows, focus, mouse or keyboard, or otherwise interrupt normal computer use. Use non-disruptive automated checks; for interactive/native acceptance, provide a local installer for the user to validate themselves. Do not launch the installer or drive the installed app for testing unless the user later explicitly requests that interaction. This standing preference supersedes older native-smoke requirements.
- Never commit credentials, API keys, certificates, private keys, or values returned by Git Credential Manager.
- Do not create commits, push, tag, edit a GitHub Release, or publish artifacts unless the user explicitly authorizes that action.
- For Windows deliveries, build only the standard NSIS installer. The user no longer wants the full package with the WebView2 runtime embedded.
- The user has authorized installing ordinary Rust/Node/native prerequisites needed for in-scope development. Diagnose or install normal missing tooling instead of handing routine setup back to the user; still ask before unrelated or materially risky system changes.
- A source push is not a release. Follow [`docs/RELEASE.md`](docs/RELEASE.md) for versioning, five-platform delivery and publication status. Per the user's standing preference, do not download or independently verify GitHub-built attachments unless explicitly requested in a later task.
- When state changes, update `docs/CURRENT_STATE.md`; when an accepted design changes, update `docs/DECISIONS.md`; when work is completed, remove it from `docs/TODO.md`.

# Architecture

This document contains stable architecture knowledge. Current progress and verification belong in [`CURRENT_STATE.md`](CURRENT_STATE.md).

## Goal and stack

Crypto Top is a tiny, always-on-top watchlist for real-USD cryptocurrency spot, separately labeled OKX crypto USDT spot, and crypto/TradFi USDT perpetuals on Windows, macOS, and Linux. It uses:

- Tauri 2 and Rust for the native window, tray, platform behavior, permissions, and bundles.
- Static HTML/CSS plus strict TypeScript modules from `src/`; `tsc` emits browser-native ES modules and the frontend script copies/injects local static assets into ignored `dist/`. There is no frontend framework, server, or bundler.
- Public WebSocket and REST endpoints for market data; no user API key or backend service.
- Node's built-in test runner with `tsx` for TypeScript tests, plus Rust unit tests for native layout behavior.

## Runtime data flow

```text
Coinbase USD + Bybit/Gate stock + OKX USDT products ── search catalog ┐
Bitstamp markets ── exact USD-spot backup mappings ───────────────────┼─ watchlist model/localStorage
                                                                       │
Coinbase/Kraken/Bitstamp/Bitfinex WebSockets ─────────────────────────┤
Bybit/Gate/OKX product WebSockets ────────────────────────────────────┤
Coinbase/Bybit/Gate/OKX current-price REST fallback ──────────────────┼─ PriceFeed
Exchange-specific same-source UTC-open REST/WS ───────────────────────┘      │
                                                                              ▼
                                                           dist/main.js batched DOM rendering

Active DisplayQuote.marketSource ── validated selection ── Rust single-slot state/event ── chart.js
Coinbase/Bybit/Gate/OKX candle REST ── exact-source history normalization ───────────────┘
Selected-source WebSocket / REST fallback ── ChartCurrentPrice ── ChartLiveCandles
Recent same-source OHLC ────────────────────────────────────────────┘     │
                                                               ChartNavigation ── shared candle/guide frame

Tauri/Rust ── monitor/about/chart/settings windows/tray/always-on-top/dynamic height/minimal IPC commands
```

Detailed provider semantics and failover rules live in [`MARKET_DATA.md`](MARKET_DATA.md).

## Module ownership

| Path | Responsibility |
| --- | --- |
| `src/index.html` | Static title bar, accessible sortable quote-row template/status, screen-bounded vertical-resize handle, temporary watchlist-management panel |
| `src/styles.css` | Fixed 208px visual budget, row/manager layouts, reorder/drop indicators, overflow-aware scrolling, resize affordance, colors, reduced-motion behavior |
| `src/about.html` / `src/about.css` / `src/about.ts` | Compact local About view, exact repository opener interaction, and accessible presentation |
| `src/settings.html` / `src/settings.css` / `src/settings.ts` / `src/settings-state.ts` | Local settings view, system autostart state, serialized reads/writes and recoverable feedback |
| `src/chart.html` / `src/chart.css` / `src/chart.ts` | Local full-work-area candlestick view with flat dark toolbar/tool rail, real OHLC legend, interval/viewport controls, DPI-aware canvas renderer, pointer/wheel/keyboard interaction, status/retry presentation, and chart-window lifecycle |
| `src/chart-viewport.ts` | Pure candle-slot math: newest-120 reset, sparse-aware minimum-12 zoom, bounded extra zoom-out space, proportional geometry, two-sided one-complete-slot pan and safe real-data bounds |
| `src/chart-time-axis.ts` | Pure real-date tick layout, optional confirmed-origin marker placement, and measured label collision avoidance |
| `src/chart-price-axis.ts` | Bounded readable price ticks using decimal steps and available plot height, without changing the actual visible price scale |
| `src/chart-crosshair.ts` | Pure visible-candle/time and pointer-price projection shared by the overlay and geometry tests |
| `src/chart-current-price.ts` / `src/chart-price-line.ts` | One visible chart's exact-source quote lifecycle, stale/fallback state, and pure current-price/axis projection |
| `src/chart-live-candles.ts` | Synchronizes quotes into the actual current candle, reconciles recent same-source OHLC, and derives the shared candle-close/guide value |
| `src/chart-navigation.ts` | Loaded candles and pending viewport intent, paced same-source prefetch and demand batches, bounded cache, prepend anchors, retry/cooldown status, and cancellation |
| `src/candle-history.ts` / `src/chart-selection.ts` | Strict Coinbase/Bybit/Gate/OKX history pages, exclusive cursors and lazy same-source origin confirmation; validated versioned product/source transfer across windows |
| `src/main.ts` | UI state, DOM construction, quote-row chart activation, delegated drag/keyboard ordering, approximately 30 FPS render coalescing, overflow state, coalesced resize requests, watchlist interactions, native command calls |
| `src/watchlist.ts` | Product model and types, BTC/ETH defaults, uncapped validated localStorage, independent Coinbase/Bybit/Gate/OKX catalog discovery/search, exact mappings and retained unavailable rows |
| `src/price-feed.ts` | Provider/parser/socket/state types, resilient sockets, source selection, REST fallback, UTC-open lifecycle, stale/status state |
| `src/price-format.ts` | Compact dollar-denominated numeric formatting across large and very small USD/USDT quotes |
| `src/product-labels.ts` | Shared USD/USDT currency, spot/perpetual badges and crypto/TradFi class descriptions for monitor, manager and chart |
| `src/product-icons.ts` / `src/product-icon-catalog.ts` / `assets/product-icons/` / `scripts/product-icons.ts` | Exact-product local artwork, contrast-aware decorative circles and initials fallback shared by quotes, management and search; identity/source records, map generation and full provider-catalog coverage auditing |
| `src/system-metrics.ts` | Typed nullable metric normalization, compact formatting, single-flight polling and stale-data clearing |
| `scripts/frontend.ts` | Clean ES-module emit/watch, static-page/license copying, canonical icon copying, and About version injection |
| `tsconfig*.json` | Shared strict rules plus application, test/tooling, and ES2025 emission/type-library boundaries |
| `src-tauri/src/lib.rs` | Native monitor/About/chart/settings behavior, top-right/chart-monitor placement, tray/menu routing, hide-vs-quit semantics, dynamic height and chart-selection commands |
| `src-tauri/src/autostart.rs` | Settings-only login autostart commands, caller validation, serialized background access, OS readback and error handling |
| `src-tauri/src/autostart/registration.rs` | Current-user Windows highest-level login task/Linux XDG/macOS LaunchAgent registration, safe executable paths, structured plist serialization and atomic file writes |
| `src-tauri/src/autostart/windows_task.rs` | Fixed PowerShell/Task Scheduler adapter, current-user elevated login task, restricted task permissions, legacy opt-in migration and bounded execution |
| `src-tauri/src/system_metrics.rs` / `system_metrics/` | One-second CPU/memory/network sampling, read-only NVML GPU queries, optional identified hardware sensors, and cached snapshot state |
| `native/temperature-helper/` / `scripts/build-temperature-helper.ps1` | Windows-only net472 x64 CPU/DIMM collector, pinned LHM 0.9.6 dependencies and bundled license notices; hidden private stdio protocol owned by `temperature_bridge.rs` |
| `src-tauri/tauri.conf.json` | Main monitor plus hidden About/chart/settings window envelopes, CSP, application metadata, bundle metadata |
| `src-tauri/tauri.*.conf.json` | Platform bundle targets and macOS minimum version |
| `src-tauri/capabilities/*.json` and `permissions/` | Isolated main, About, chart, and settings command/URL permissions |
| `tests/` | Parser/state regression tests plus static UI/CSP constraints |
| `.github/workflows/build-desktop.yml` | Four-runner build matrix, macOS 12 bundle/deployment gate, and tag-driven five-asset release job |

## Core models and interfaces

### Product

The unified key is semantic rather than a guessed exchange symbol:

- USD spot: Coinbase-style ID such as `BTC-USD`.
- Stock-related USDT perpetual: canonical ID such as `MU-USDT-PERP`, displayed as `MU.P`.
- OKX crypto USDT spot: `BTC-USDT`, displayed as `BTC/USDT`.
- Other OKX USDT perpetual classes: `BTC-USDT-CRYPTO-PERP`, `XAU-USDT-COMMODITY-PERP`, or the corresponding `FOREX` / `BOND` class suffix, displayed as `BTC.P`, `XAU.P`, etc. Only actual official listings create queryable mappings.

Relevant fields are `id`, `symbol`, `name`, `fixed`, exact optional provider symbols (`krakenSymbol`, `bitstampSymbol`, `bitfinexSymbol`, `bybitSymbol`, `gateSymbol`, `okxSymbol`), and semantic fields (`quoteCurrency`, `marketType`, `assetClass`). A missing provider symbol means that source must not be subscribed or queried for that product. Bybit's official `underlyingTicker`, Gate's official contract base and OKX's validated equity instrument form canonical stock-related IDs; only matching class/market/quote identities merge coverage. Exact provider symbols remain stored, including Bybit aliases that differ from the ticker. `getOkxSymbol` validates the stored instrument against the product's complete identity. BTC/ETH real-USD rows are fixed against deletion but remain reorderable like every other row; their separately labeled OKX products are removable.

`src/watchlist.ts` owns normalization, pure reordering, and persistence. Storage key `crypto-top.watchlist.v1` is versioned, validated, deduplicated, has no application-level item-count cap, preserves explicit row order including BTC/ETH, and fails safely to canonical BTC/ETH defaults when either fixed product is missing.

Catalog failures are tracked independently, including OKX spot versus swap. A transient failure preserves the last exact mapping; confirmed OKX disappearance clears only that mapping to `null` while retaining the saved row/order. Source coverage signatures include `okxSymbol` so availability changes rebuild affected feeds, while display-only reordering still does not reconnect them.

### PriceFeed

`new PriceFeed({ products, WebSocketImpl?, fetchImpl?, now? })` constructs provider connections. The important public methods are:

- `start()` / `stop()` for lifecycle.
- `subscribe(listener)` for state updates.
- `setProducts(products)` for a safe dynamic rebuild while preserving compatible quotes/opens.
- `reconnectAll()` for online/visibility recovery.
- `getState()` for `{ status, prices, sources, lastUpdateAt }`.

Quotes carry an `asset` product ID, `price`, `source`, `marketSource`, `transport`, `exchangeAt`, and `receivedAt`. `marketSource` associates each REST fallback with its exchange (`coinbase`, `bybit`, `gate` or `okx`) for same-source UTC calculations.

Product changes increment a revision, abort obsolete REST work, and prevent removed-product requests from writing back.

### Chart current price

`createExactPriceSocket` reuses the existing provider configurations, parsers and `ResilientSocket` recovery, but instantiates only the selected Coinbase/Bybit/Gate/OKX product connection. `ChartCurrentPrice` owns it plus same-source REST fallback and stale timing. The main `PriceFeed` remains independent; chart visibility never reconnects it. The chart retains its quote connection across interval changes and stops it on product/source changes, history failure, hiding or closing. Obsolete socket/REST callbacks cannot restore a cleared selection.

`ChartLiveCandles` synchronizes a fresh quote into the established matching last candle's close/high/low, preserving its source-provided open. The guide derives its value from that candle, and a shared animation frame draws both. Recent OHLC refreshes reconcile rollover/recovery and periodically repair missed extrema; they replay newer in-flight quotes before notifying the renderer. A missing new bucket stays absent until returned by the source; the guide remains at the last actual close with a synchronization label. `ChartNavigation.mergeRecentCandles` preserves older cursors, viewport anchors and the cache cap while updating known buckets and appending actual later candles.

The current-price guide retains its transparent canvas and noninteractive axis tag below the crosshair layer. Pointer motion remains overlay-only. Historical views retain their visible OHLC scale, with an axis-edge arrow if the actual latest close is off-scale. Current quotes cannot distort an unrelated historical candle or manufacture a missing time bucket.

## UI and native boundary

- The main monitor width is fixed at `208px`; it is not generally OS-resizable, remains undecorated/always-on-top, and is skipped from taskbar/Dock according to platform.
- Quote view automatic heights are `136/169/202px` for 2/3/4+ rows, including the `44px` system-status footer. With five or more products, a bottom handle can request a quote-view height up to the lesser of selected content (including the footer) and the current monitor's remaining work-area height; there is no eight-row viewport ceiling. When the remaining work area is smaller than the automatic height, the quote viewport shrinks with internal scrolling, subject to the native `92px` floor.
- Management view replaces the quote area temporarily, hides the system-status footer, and is capped at `170px`; it does not add permanent controls to quote rows.
- Every quote row is HTML5-draggable and keyboard-sortable with `Alt+ArrowUp/Down`. Drop position uses the target row midpoint, edge dragging scrolls long lists, successful changes are persisted without calling `PriceFeed.setProducts`, and focus/live-region feedback follows the moved row. Normal Arrow keys retain quote scrolling.
- A quote row click or `Enter`/`Space` activation snapshots that row's current `DisplayQuote.marketSource` with its validated product and asks Rust to show the one chart window. Row drag suppresses the synthetic post-drag click, and activating the chart never hides or reconnects the main monitor.
- Normal layout calls pass the complete selected row count, a management-saturated item count, and management mode. The resize handle passes the complete row count plus a requested height. For quote mode, Rust calculates content height with saturating arithmetic and clamps it to the space from the window's current top to the current monitor work-area bottom; management mode uses its separate `170px` cap. Rust retains the session quote height across temporary management mode and always sets the width to `208px`. The main window has no static `maxHeight`; these narrow native commands remain its only resize path.
- The decorated `320×280px` About window is pre-created hidden, centered when requested, fixed-size, skipped from taskbar/Dock, and reused as a single instance. Closing it hides it rather than affecting the process.
- The decorated `420×280px` Settings window is pre-created hidden, centered/focused from the tray Settings item, and reused on subsequent opens. It is fixed-size, skipped from taskbar/Dock, and hides on close. Its first setting is opt-in autostart at the current user's login, retaining the normal visible-monitor startup behavior. Rust provides settings-only get/set commands over narrow current-user native backends; writes return a fresh read of the OS registration. Windows uses a current-user InteractiveToken/highest-level Task Scheduler registration over a fixed hidden PowerShell COM adapter, Linux an XDG autostart entry, and macOS a LaunchAgent compatible with the supported macOS 12 floor. Existing enabled Windows Run entries migrate on startup/settings retry, without enabling absent or disabled preferences. Paths are data, the action has no arguments/password, and elevated task targets must reside in Program Files without reparse points. Startup paths are quoted/escaped for each format. The page refreshes on focus/visibility, serializes operations, disables the switch while busy or unknown, and exposes recoverable errors. OS registration is the source of truth; no localStorage mirror or default-on registration is used.
- Windows startup ownership requires the exact root task path for the user's SID plus the expected principal and single argument-free product action. `RegistrationInfo.URI` may be the canonical task path returned by Task Scheduler or the legacy custom marker; it is not a stable application-only marker. New definitions use the canonical path, and uninstall cleanup applies the same URI compatibility while matching the exact installed executable. In-memory regressions model registered-task readback as well as unregistered definitions.
- About uses local HTML/CSS plus one small local module. Its version is injected from `tauri.conf.json`, its icon is copied from canonical `assets/app-icon.svg`, and its GitHub icon calls the native opener for one exact repository URL. It shows only a concise GPL notice; the complete license is still copied to `dist/LICENSE.txt` and configured as Tauri's bundle license file.
- The decorated chart is pre-created hidden and reused as one normal taskbar-visible window with native minimize/maximize/close controls. Rust tracks logical open state separately from OS visibility/minimization. A new opening positions/maximizes on the main monitor's normal work area; reactivating an already-open chart preserves its restored size. `fullscreen: false`/`alwaysOnTop: false` retain coexistence with the `208px` monitor. At widths of at least `960px`, the in-page minimize/close controls keep `248px` right clearance from the monitor's default top-right position; arbitrary monitor movement is not tracked. Native minimization retains the taskbar entry. Close, `Escape`, or Alt+F4 uses the same hide helper and restores/focuses the monitor; process exit remains tray-only. macOS uses Regular activation while the chart is logically open (including minimized), restores it on Dock reopen, and returns to Accessory when the chart closes.
- The chart uses a TradingView-style flat dark workspace: a 46px header with instrument, market class and five interval buttons; a 44px left rail; a `#131722` pane; and a compact footer. Rail buttons toggle crosshair/grid and invoke earliest-loaded/latest navigation. The floating bottom controls retain anchored zoom and newest-120 reset. These are implemented local controls; there are no placeholder drawing, indicator or trading tools, remote chart library or TradingView branding.
- The top 76px of the canvas layout is reserved for the in-pane instrument/interval/source and real OHLC legend. The legend normally shows the latest retained candle, uses the actual candle under the enabled crosshair while inspecting, and shows dashes in blank margins. Leaving inspection restores the latest values; pointer motion updates only the crosshair overlay and legend. The axis currency and badge distinguish USD spot, USDT spot and USDT perpetuals; class descriptions retain crypto versus TradFi identity.
- The chart initially shows up to the newest 120 candles from its first page, leaving room for immediate zoom-out. A continuous candle-unit viewport can zoom around the wheel pointer down to 12 candles; button/keyboard zoom retains the newest edge while current and otherwise uses the inspected range center. Candle spacing is plot width divided by `viewport.count` (the number of candle slots, including blank margins), and body width is 72% of that spacing without a fixed pixel cap. Zoom-out therefore reduces both spacing and body width while revealing more candles; zoom-in enlarges detail. Pointer capture or focused-canvas keys pan horizontally. Rendering, price extrema, time labels, captions, and accessible summaries derive from the intersecting visible bounds; resize redraws without changing the viewport.
- `ChartNavigation` separates the requested range from the currently renderable loaded range. Zoom-out or pan beyond loaded history requests older pages from the same frozen product/source/interval, at most four serial pages per batch and 4,800 cached candles per chart selection/interval. Each page returns at most 240 candles: Coinbase/Gate scan 240-bucket windows, while Bybit/OKX end-only pagination can span gaps. Every page renders progressively; prepends shift the viewport and active drag origin by the number of new candles, preserving candle anchors. If all four pages each add 240 real candles and advance the cursor, remaining demand continues after 500ms. Repeated zoom-out retains pending demand, while reversing to zoom-in immediately uses the visible range. A failed page preserves the chart and cursor for retry; sparse/empty scans retain the bounded continue action when demand remains. These operations never alter or reconnect `PriceFeed`.
- When all history fits and older loading is unavailable, zoom-out may continue to `2 × retained candle count` viewport slots, leaving up to one series-width of blank space. `maximumCandleViewportCount` owns that finite visual reserve; `ChartNavigation.maximumViewportCount` also accounts for pending history, and the minus button shares its limit. Default/reset still fits up to the latest 120 real candles. Completion (including an empty final page) or reaching the cache cap projects pending zoom to the available reserve around its original anchor. The extra slots do not create candles or expand the cache/network budget.
- Pan allows blank space before/after the loaded series while retaining one complete end-candle slot, with start clamped to `[1 - count, total - 1]` and unchanged horizontal scale. Safe visible bounds always refer to real candles. Larger pending zoom intent is separate from this pan viewport and retains its anchor while pages arrive; drag/reverse/reset/End supersede it. At the time-axis row, “历史起点” appears only when `historyStartReached` confirms the source's queryable history is complete and its earliest candle is retained and visible. Unconfirmed cache-first candles receive ordinary dates. `chart-time-axis.ts` keeps labels in bounds and excludes collisions.
- `createCandleHistoryLoader` freezes one selection/interval and delivers nonempty Coinbase/Gate pages without first querying origin metadata, including short pages. It lazily caches verified origin metadata on the first empty page, so origin discovery cannot delay rendering already received candles. Bybit/OKX use end-only older-history pagination so a valid empty result covers all older times. Completion stops both demand and prefetch; unknown origin, explicit cache limit, malformed response, and exhausted history remain distinct. Metadata 429/403 preserve existing candles and signal a one-time cooldown. See `MARKET_DATA.md` for provider-specific proof and limits.
- Date/price ticks and crosshair annotations use matching measured 12px semibold fonts. Tick color is `#b2b5be`; crosshair labels use white on gray `#4c525e`. Price grid ticks use bounded 1/2/2.5/5/10 decimal steps at roughly 64px spacing; optional horizontal and vertical grid lines remain subdued. The helper changes tick placement, not the padded OHLC price scale. The plot reserves 104px on the right (96px below 520px) and 40px below for legible, unclipped labels. Candle bodies, OHLC values, current-price line and axis marker share green `#26a69a` / red `#ef5350`; stale-price presentation stays gray.
- The crosshair uses a separate transparent DPI-aware canvas and noninteractive price/time axis markers. Pointer motion redraws only that overlay; over data its vertical guide snaps to an actual visible candle center, while blank margins keep the guide at the pointer and omit the timestamp. Its horizontal guide shares the candle renderer's padded price scale. Markers clear on leave, blur, cancel, hide, or reload. The cursor remains a crosshair while dragging.
- `ChartNavigation.startPrefetch()` targets two viewport widths of older candles before the visible left edge (`ceil(viewport.count × 2)`, clamped to 480–1,920), usually warming an initial 240-candle page to 720 cached candles while still displaying the same latest 120. Speculative pages wait 250ms after completion and share one flight with prioritized demand. Empty/nonadvancing/error responses or four insufficient sparse pages pause speculation until successful explicit demand; full productive pages do not consume the sparse-page budget. HTTP 429/403 block older requests in that navigation instance for 60 seconds/10 minutes. Cancellation clears timers and aborts obsolete requests. This does not prefetch other products, intervals, or exchanges.
- Failed/nonadvancing demand responses and unfinished batches containing sparse/empty pages pause automatic demand, so repeated pointer moves cannot create a retry burst. Only four fully productive pages permit a paced automatic continuation, which remains visibly loading while queued. Reset, reverse navigation, End and cancellation revoke obsolete queued demand. Explicit continuation retries paused demand subject to cooldown; retreating into loaded data or resetting clears that demand pause. Quiet prefetch failures still permit one later foreground attempt.
- Reset, double-click, or `0` returns to the newest 120 cached candles; `Home` goes to the start of loaded history and `End` returns to the newest edge at the current visible scale. Reset or `End` supersedes pending navigation intent, so a late page can populate the cache without restoring an old requested range. Changing product/interval or hiding the window cancels and invalidates obsolete requests, clears navigation state, and starts the next load with the default viewport.
- Main exposes `minimize_window`, `close_window`, `ensure_always_on_top`, `set_monitor_layout`, the quote-only `resize_monitor_height`, and `show_chart_window`. Chart alone exposes `get_chart_selection`, `close_chart_window` and `minimize_chart_window`, plus listen/unlisten for the fixed `chart-selection-changed` event. Close/minimize validate the caller window label in Rust. The selection is an opaque, byte-bounded JSON string in Rust and is schema-validated again by the chart module.
- Windows/macOS users may restore by left-clicking the tray icon; the cross-platform reliable contract is the tray menu's Show/Hide/Settings/About/Quit actions, so Linux behavior must not depend on left-click events.
- The window starts near the primary monitor's top-right work area and is not automatically repositioned after user movement or height changes.
- Always-on-top is deliberately reasserted during initial setup, window focus, application resume, and from the frontend every 10 seconds. These calls are resilience layers, not accidental duplication.
- `data-tauri-drag-region="deep"` is required so nested title-bar text remains draggable.
- The main window sets `dragDropEnabled: false` because Tauri's native file-drop handler otherwise intercepts frontend HTML5 drag events on Windows. Page-level guards prevent external file/text drops from navigating the main or chart WebView; the About window does not need this setting.

## Security and compatibility boundaries

- `freezePrototype` is enabled.
- CSP lists only the exact HTTPS/WSS origins currently used; there are no wildcard data origins.
- Tauri capabilities expose default/start-dragging window permissions plus the main-only commands described above only to `main`. The frontend has no general window creation, set-size, native resize-drag, maximize, or fullscreen permission; Rust owns both the bounded quote resize and initial chart maximize behavior. A separate `about` capability exposes only `opener:allow-open-url` for the exact canonical repository URL. A separate `chart` capability exposes only event listen/unlisten, current validated-selection retrieval, and chart close/minimize; neither secondary window receives main commands or wildcard scope. Standard title-bar controls are OS-native, not general frontend permissions.
- Remote names/text are inserted through `textContent`, text nodes, or attributes rather than HTML injection.
- The separate `settings` capability allows only `get_autostart_enabled`, `set_autostart_enabled`, and `get_temperature_status`; all check the caller window label in Rust. Driver setup belongs to the Windows installer, with no frontend driver/process command. No frontend receives arbitrary process, driver, autostart plugin or window permissions. No CSP origins are added.
- Main alone receives `get_system_metrics`, with a native caller-label check. It returns only a timestamp and nullable numerical fields from the sampler cache. Native code owns CPU/memory/network sampling and read-only sensor queries; frontend polling never invokes general OS/process/hardware APIs. Invalid, missing, failed or older-than-three-second values render `—`.
- Upload/download use the same interface selection, counter refresh and elapsed interval; transmit/receive counter resets are handled independently. The `44px` footer is a two-row, two-column grid: network / CPU on top, memory / GPU below. Upload and download appear inline in the network cell; each hardware cell places label, utilization and temperature on one line. Visible network values omit the number/unit space to fit both directions while accessible descriptions retain it. Numerical text remains 9px; hardware usage/temperature columns align across both rows.
- Windows prefers the bundled temperature helper over optional existing WMI readings. A separate worker keeps one hidden process with private stdin/stdout pipes, samples once per second, bounds each response to 4 KiB, rejects old timestamps, kills stalled children and backs off 30 seconds after failure. Closing the parent pipe ends the helper even during a stalled hardware read. The main sampler remains independent. The helper requires an installed, accessible PawnIO driver; it never installs/elevates or weakens security. Only CPU and RAM devices are enabled; actual DIMM temperature index 0 is accepted, while limits/resolution and CPU distance-to-TjMax are excluded. The pinned library's cached readings are cleared in memory before refresh so a failed read cannot retain an old value. AMD temperature reads use checked driver results because upstream unchecked wrappers can return zeros on failure; Intel requires the hardware valid bit. Settings reports driver/access/unsupported/error states without changing the main footer's dimensions. Linux/macOS sysinfo component collection remains unchanged.
- macOS minimum is 12.0. TypeScript emits the fixed `ES2025` language target with `ES2025` library declarations while retaining native `ES2022` modules. This is not a polyfill guarantee: macOS supplies WKWebView and Linux supplies WebKitGTK, so an installed system WebView may lag newer syntax or APIs admitted by the compiler. Review each newly used feature and provide a local fallback where appropriate. Use non-disruptive automated checks and user-performed package acceptance on minimum-supported macOS and representative Linux systems; do not take over the user's desktop or assume the TypeScript target proves runtime support.
- Credentials, private keys, signing material, and GitHub tokens never belong in the repository.

## Platform boundaries

Windows release binaries request administrator permission through the embedded manifest. The per-machine NSIS installer supplies pinned official PawnIO, installs it only if absent/older, and keeps the shared driver on uninstall. The protected Program Files installation supports highest-level login tasks. Debug/unit-test builds remain unelevated. Driver provisioning is never performed by the runtime sampler, and neither driver ACLs nor UAC policy is changed.

Always-on-top cannot override UAC/security desktop, lock screens, exclusive fullscreen applications, or every Wayland compositor. Linux tray behavior depends on desktop StatusNotifier/AppIndicator support. These are OS boundaries, not reasons to weaken the architecture.

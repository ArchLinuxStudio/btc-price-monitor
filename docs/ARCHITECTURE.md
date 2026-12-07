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

Pinned venue or active quote source ── validated selection ── Rust single-slot state/event ── chart.js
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
| `src/chart-sidebar.ts` / `src/chart-sidebar.css` | Data window and instrument-specific drawing object tree |
| `src/chart-toolbar.ts` / `src/chart-toolbar.css` | Source-specific interval menu, candle/line selector, display settings, and keyboard navigation shared with the drawing picker |
| `src/chart-date-range.ts` | Calendar range presets, source-supported resolutions and viewport fitting across history pages |
| `src/chart.html` / `src/chart.css` / `src/chart.ts` | Chart workspace and canvas layers, real OHLC status line, date-range navigation, price/time axes, pointer and keyboard interaction, and window lifecycle |
| `src/chart-canvas.ts` | Device-pixel canvas sizing, candlesticks, close-price line and volume bars. Computes grid positions and the price-axis width used by drawings, quotes and inspection. |
| `src/chart-viewport.ts` | Pure candle-slot math: newest-120 reset, sparse-aware minimum-12 zoom, bounded extra zoom-out space, proportional geometry, two-sided one-complete-slot pan and safe real-data bounds |
| `src/chart-clock.ts` / `src/chart-timezone.ts` | Chart clock and persisted display zone, shared timestamp formatting for the time axis, inspection and accessible text |
| `src/chart-drawings.ts` / `src/chart-drawing-controller.ts` / `src/chart-drawing-picker.ts` | Project UTC time/price anchors onto the candle viewport, clip finite and extended drawings, measure date/price ranges, and handle tool selection, editing, undo and redo. Completed drawings are saved per product and exchange. |
| `src/drawing-sync.ts` / `src/drawing-sync-worker.ts` | The monitor merges completed chart edits with the private repository snapshot. Local edit receipts and the repository-specific baseline protect edits made while a download or upload is in progress. GitHub writes use the last read blob revision. |
| `src/drawing-sync-settings.ts` / `src/drawing-cloud-client.ts` | Settings shows account setup instructions, enables sync, requests a refresh or conflict restoration, and reads progress from the monitor. |
| `src-tauri/src/drawing_cloud.rs` / `drawing_github.rs` | Persist opt-in and repository ID, validate the drawing schema and size, and use the host's authenticated GitHub CLI to create or verify the dedicated private repository and read or update its drawing file. |
| `src/chart-time-axis.ts` | Pure real-date tick layout, optional confirmed-origin marker placement, and measured label collision avoidance |
| `src/chart-price-axis.ts` / `src/chart-price-scale.ts` | Price ticks, linear and logarithmic price/pixel transforms, automatic range fitting and manual price range adjustments |
| `src/chart-price-controls.ts` | Right-axis gestures, Auto/Log controls and menu, manual price range and locally saved scale type |
| `src/chart-crosshair.ts` | Pure visible-candle/time and pointer-price projection shared by the overlay and geometry tests |
| `src/chart-current-price.ts` / `src/chart-price-line.ts` | One visible chart's exact-source quote lifecycle, stale/fallback state, and pure current-price/axis projection |
| `src/chart-live-candles.ts` | Synchronizes quotes into the actual current candle, reconciles recent same-source OHLC, and derives the shared candle-close/guide value |
| `src/chart-navigation.ts` | Loaded candles and pending viewport intent, paced same-source prefetch and demand batches, bounded cache, prepend anchors, retry/cooldown status, and cancellation |
| `src/candle-history.ts` / `src/chart-selection.ts` | Strict Coinbase/Bybit/Gate/OKX history pages, exclusive cursors and lazy same-source origin confirmation; validated versioned product/source transfer across windows |
| `src/main.ts` | UI state, DOM construction, quote-row chart activation, delegated drag/keyboard ordering, approximately 30 FPS render coalescing, overflow state, coalesced resize requests, watchlist interactions, native command calls |
| `src/watchlist.ts` | Product model and types, BTC/ETH defaults, uncapped validated localStorage, independent Coinbase/Bybit/Gate/OKX catalog discovery/search, exact mappings and retained unavailable rows |
| `src/quote-flag-menu.ts` | Quote-row flag controls, context menu and keyboard interaction |
| `src/watchlist-flags.ts` | Flag colors and local persistence keyed by `productKey` |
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

Canonical product IDs encode the quote currency and contract class.

- A real-USD spot ID such as `ETH-USD` displays as `ETHUSD`.
- A stock-related perpetual ID such as `MU-USDT-PERP` displays as `MUUSDT.P`.
- The OKX spot ID `ETH-USDT` displays as `ETHUSDT`.
- OKX class-specific perpetual IDs include `ETH-USDT-CRYPTO-PERP` and `XAU-USDT-COMMODITY-PERP`, displayed as `ETHUSDT.P` and `XAUUSDT.P`. Official forex and bond listings use the corresponding class suffix.

`Product.id` and `Product.symbol` identify the underlying product and `venue` binds an optional exchange. `productKey` returns `venue:id` for a bound row and the original ID for an automatic row. Search results, selection, reordering and removal use this row key. The display ticker comes from `productDisplaySymbol`. The provider adapters subscribe and query using their exact validated symbols, including Bybit aliases and OKX instrument IDs. The two automatic BTC and ETH defaults can be removed, added back through search and reordered. Additional listings for the same underlying can be added and removed independently.

`src/watchlist.ts` owns normalization, pure reordering, and persistence. Storage key `crypto-top.watchlist.v1` is versioned, validated, deduplicated, has no application-level item-count cap, and preserves the exact row order including a valid empty array. Missing or unreadable data falls back to BTC and ETH. A legacy `fixed: true` flag grants no deletion protection. With zero rows the feed releases its subscriptions and polls, while the monitor offers an add button and continues system metrics.

Catalog failures are tracked independently, including OKX spot versus swap. A transient failure preserves the last validated mapping. When a successful directory refresh confirms a bound market is unavailable, its row retains the chosen exchange and its position. A later listing restores the binding. See [market data discovery](MARKET_DATA.md#product-discovery-and-mappings) for the legacy ANTA migration.

Row flags have their own local storage. Each `productKey` can hold one color, so automatic and venue-bound rows can have different flags. Removing a row leaves its flag available when the same listing is added again.

### PriceFeed

`new PriceFeed({ products, WebSocketImpl?, fetchImpl?, now? })` constructs provider connections. The important public methods are:

- `start()` / `stop()` for lifecycle.
- `subscribe(listener)` for state updates.
- `setProducts(products)` for a safe dynamic rebuild while preserving compatible quotes/opens.
- `reconnectAll()` for online/visibility recovery.
- `getState()` for `{ status, prices, sources, lastUpdateAt }`.

Quotes carry an `asset` product ID, `price`, `source`, `marketSource`, `transport`, `exchangeAt`, and `receivedAt`. `marketSource` associates each REST fallback with its exchange (`coinbase`, `bybit`, `gate` or `okx`) for same-source UTC calculations.

Subscriptions, quotes and UTC opens are shared across rows requesting the same exchange instrument. `getState().prices` is keyed by watchlist row so two venues can display independent prices. A change to the subscription set increments the revision and invalidates obsolete REST work. Display-only reorders and adding a row already covered by the same subscriptions preserve the sockets.

### Chart current price

`createExactPriceSocket` reuses the existing provider configurations, parsers and `ResilientSocket` recovery, but instantiates only the selected Coinbase/Bybit/Gate/OKX product connection. `ChartCurrentPrice` owns it plus same-source REST fallback and stale timing. The main `PriceFeed` remains independent; chart visibility never reconnects it. The chart retains its quote connection across interval changes and stops it on product/source changes, history failure, hiding or closing. Obsolete socket/REST callbacks cannot restore a cleared selection.

`ChartLiveCandles` synchronizes a fresh quote into the established matching last candle's close/high/low, preserving its source-provided open. The guide derives its value from that candle, and a shared animation frame draws both. Recent OHLC refreshes reconcile rollover/recovery and periodically repair missed extrema; they replay newer in-flight quotes before notifying the renderer. A missing new bucket stays absent until returned by the source; the guide remains at the last actual close with a synchronization label. `ChartNavigation.mergeRecentCandles` preserves older cursors, viewport anchors and the cache cap while updating known buckets and appending actual later candles.

The current-price guide retains its transparent canvas and noninteractive axis tag below the crosshair layer. Pointer motion remains overlay-only. Historical views retain their visible OHLC scale, with an axis-edge arrow if the actual latest close is off-scale. Current quotes cannot distort an unrelated historical candle or manufacture a missing time bucket.

## UI and native boundary

- The main monitor width is fixed at `208px`; it is not generally OS-resizable, remains undecorated/always-on-top, and is skipped from taskbar/Dock according to platform.
- On first layout after launch (including login), the quote view fits the restored watchlist and the `44px` system-status footer. A successful addition requests the same fit. Content height is `70 + 33 × max(1, row count)` logical pixels. Rust limits the height to the remaining work area on the current display, subject to the native `92px` floor. Overflowing rows scroll internally. Five or more rows also expose the manual height handle.
- Management view replaces the quote area temporarily, hides the system-status footer, and is capped at `170px`; it does not add permanent controls to quote rows.
- Every quote row is HTML5-draggable and keyboard-sortable with `Alt+ArrowUp/Down`. Drop position uses the target row midpoint, edge dragging scrolls long lists, successful changes are persisted without calling `PriceFeed.setProducts`, and focus/live-region feedback follows the moved row. Normal Arrow keys retain quote scrolling.
- Clicking a quote row or pressing `Enter`/`Space` snapshots its validated product and exchange and asks Rust to show the chart window. A bound row supplies its selected exchange before its first quote. For an automatic row the snapshot uses the displayed quote's exchange. Row drag suppresses the synthetic post-drag click, and opening a chart leaves the monitor connection active.
- Normal layout calls pass the complete selected row count, a management-saturated item count, and management mode. The resize handle passes the complete row count plus a requested height. For quote mode, Rust calculates content height with saturating arithmetic and clamps it to the space from the window's current top to the current monitor work-area bottom; management mode uses its separate `170px` cap. Rust retains the session quote height when closing management or reordering rows. A successful addition requests a fresh fit even after a manual resize. Width stays at `208px`. The main window has no static `maxHeight`; these narrow native commands remain its only resize path.
- The decorated `320×280px` About window is pre-created hidden, centered when requested, fixed-size, skipped from taskbar/Dock, and reused as a single instance. Closing it hides it rather than affecting the process.
- The decorated `420×280px` Settings window is pre-created hidden, centered/focused from the tray Settings item, and reused on subsequent opens. It is fixed-size, skipped from taskbar/Dock, and hides on close. Its first setting is opt-in autostart at the current user's login, retaining the normal visible-monitor startup behavior. Rust provides settings-only get/set commands over narrow current-user native backends; writes return a fresh read of the OS registration. Windows uses a current-user InteractiveToken/highest-level Task Scheduler registration over a fixed hidden PowerShell COM adapter, Linux an XDG autostart entry, and macOS a LaunchAgent compatible with the supported macOS 12 floor. Existing enabled Windows Run entries migrate on startup/settings retry, without enabling absent or disabled preferences. Paths are data, the action has no arguments/password, and elevated task targets must reside in Program Files without reparse points. Startup paths are quoted/escaped for each format. The page refreshes on focus/visibility, serializes operations, disables the switch while busy or unknown, and exposes recoverable errors. OS registration is the source of truth; no localStorage mirror or default-on registration is used.
- Windows startup ownership requires the exact root task path for the user's SID plus the expected principal and single argument-free product action. `RegistrationInfo.URI` may be the canonical task path returned by Task Scheduler or the legacy custom marker; it is not a stable application-only marker. New definitions use the canonical path, and uninstall cleanup applies the same URI compatibility while matching the exact installed executable. In-memory regressions model registered-task readback as well as unregistered definitions.
- About uses local HTML/CSS plus one small local module. Its version is injected from `tauri.conf.json`, its icon is copied from canonical `assets/app-icon.svg`, and its GitHub icon calls the native opener for one exact repository URL. It shows only a concise GPL notice; the complete license is still copied to `dist/LICENSE.txt` and configured as Tauri's bundle license file.
- The decorated chart is pre-created hidden and reused as one normal taskbar-visible window with native minimize/maximize/close controls. Rust tracks logical open state separately from OS visibility/minimization. On each quote activation, Rust targets the system's primary display. The first opening and each reopening after close maximize the chart within its work area. Activating an open chart on another display moves it back to the primary display and preserves its maximized or restored state. An open chart already on the primary display keeps its placement and size. `fullscreen: false`/`alwaysOnTop: false` retain coexistence with the `208px` monitor. Native minimization retains the taskbar entry. Close, `Escape`, or Alt+F4 uses the same hide helper and restores/focuses the monitor; process exit remains tray-only. macOS uses Regular activation while the chart is logically open (including minimized), restores it on Dock reopen, and returns to Accessory when the chart closes.
- The chart's top toolbar opens instrument details, selects a source-supported candle interval, switches between candles and a close-price line, and offers drawing undo/redo. Its settings control horizontal grid lines, vertical grid lines, volume and OHLC visibility. The left rail contains the crosshair and drawing tools. The right rail opens the data window or drawing object tree. At widths up to 800px, those two buttons move to the top bar and their panel overlays the plot. Bottom shortcuts fit a date range, jump to either loaded edge or switch timezone. Zoom and reset remain inside the plotting pane.
- The responsive status line sits above the canvas. It uses the shared local product artwork or code badge, interval, exchange and OHLC values. The legend shows the latest retained candle when idle, the inspected candle under the crosshair and dashes in blank margins. The axis currency and market badge distinguish USD spot, USDT spot and USDT perpetuals.
- The chart initially shows up to the newest 120 candles from its first page, leaving room for immediate zoom-out. A continuous candle-unit viewport can zoom around the wheel pointer down to 12 candles; button/keyboard zoom retains the newest edge while current and otherwise uses the inspected range center. Candle spacing is plot width divided by `viewport.count` (the number of candle slots, including blank margins), and the target body width is 72% of that spacing. The renderer uses an odd number of device pixels so the body and wick share a center, leaving a pixel between bodies where space permits. Zoom-out therefore reduces both spacing and body width while revealing more candles; zoom-in enlarges detail. Pointer capture or focused-canvas keys pan horizontally. Rendering, price extrema, time labels, captions, and accessible summaries derive from the intersecting visible bounds; resize redraws without changing the viewport.
- `ChartNavigation` separates the requested range from the currently renderable loaded range. Zoom-out or pan beyond loaded history requests older pages from the same frozen product/source/interval, at most four serial pages per batch and 4,800 cached candles per chart selection/interval. Each page returns at most 240 candles: Coinbase/Gate scan 240-bucket windows, while Bybit/OKX end-only pagination can span gaps. Every page renders progressively; prepends shift the viewport and active drag origin by the number of new candles, preserving candle anchors. If all four pages each add 240 real candles and advance the cursor, remaining demand continues after 500ms. Repeated zoom-out retains pending demand, while reversing to zoom-in immediately uses the visible range. A failed page preserves the chart and cursor for retry; sparse/empty scans retain the bounded continue action when demand remains. These operations never alter or reconnect `PriceFeed`.
- When all history fits and older loading is unavailable, zoom-out may continue to `2 × retained candle count` viewport slots, leaving up to one series-width of blank space. `maximumCandleViewportCount` owns that finite visual reserve; `ChartNavigation.maximumViewportCount` also accounts for pending history, and the minus button shares its limit. Default/reset still fits up to the latest 120 real candles. Completion (including an empty final page) or reaching the cache cap projects pending zoom to the available reserve around its original anchor. The extra slots do not create candles or expand the cache/network budget.
- Pan allows blank space before/after the loaded series while retaining one complete end-candle slot, with start clamped to `[1 - count, total - 1]` and unchanged horizontal scale. Safe visible bounds always refer to real candles. Larger pending zoom intent is separate from this pan viewport and retains its anchor while pages arrive; drag/reverse/reset/End supersede it. At the time-axis row, “历史起点” appears only when `historyStartReached` confirms the source's queryable history is complete and its earliest candle is retained and visible. Unconfirmed cache-first candles receive ordinary dates. `chart-time-axis.ts` keeps labels in bounds and excludes collisions.
- `createCandleHistoryLoader` freezes one selection/interval and delivers nonempty Coinbase/Gate pages without first querying origin metadata, including short pages. It lazily caches verified origin metadata on the first empty page, so origin discovery cannot delay rendering already received candles. Bybit/OKX use end-only older-history pagination so a valid empty result covers all older times. Completion stops both demand and prefetch; unknown origin, explicit cache limit, malformed response, and exhausted history remain distinct. Metadata 429/403 preserve existing candles and signal a one-time cooldown. See `MARKET_DATA.md` for provider-specific proof and limits.
- The canvas reads its palette from the chart stylesheet. Each layer derives its transform from the actual rounded backing-store dimensions. Grid dots and candle wicks occupy one device pixel across their narrow dimension. Wicks, candle bodies, volume bars, time ticks and vertical inspection guides use the same candle-center positions. The volume histogram scales to the greatest visible quantity within the bottom 16% of plot height. Its units and refresh behavior are defined in [Market data](MARKET_DATA.md#historical-candlestick-viewer).
- The time axis reserves 28px. In the selected timezone, each real candle is a candidate for a tick. Year, month and session boundaries have priority over intraday times. Measured text widths and the confirmed-origin marker determine which labels fit. The right price scale starts at 72px and grows to fit the longest formatted price or live price tag. Linear and logarithmic scales use the visible price span and plot height to select readable levels with a 30px spacing target. Both axes use 12px type. Ordinary price labels clear the currency badge and the live price tag. Auto and Log occupy the axes' intersection.
- In Auto, the price axis fits the visible wick extrema with padding. Dragging the right axis scales the range around its midpoint and enters manual mode. Dragging the plot in manual mode can also move the price range vertically. Double-clicking the axis restores Auto at the current time viewport. Candles, drawings, pointer hit tests, crosshair and current-price guide share the same forward and inverse price projection. Only the scale type is saved locally. A new listing or interval starts in Auto.
- The crosshair uses a separate transparent DPI-aware canvas and noninteractive price/time axis markers. Pointer motion redraws only that overlay. Over data its vertical guide snaps to an actual visible candle center. Blank margins keep the guide at the pointer and omit the timestamp. Markers clear on leave, blur, cancel, hide, or reload. The cursor remains a crosshair when dragging the plot.
- `ChartNavigation.startPrefetch()` targets two viewport widths of older candles before the visible left edge (`ceil(viewport.count × 2)`, clamped to 480–1,920), usually warming an initial 240-candle page to 720 cached candles while still displaying the same latest 120. Speculative pages wait 250ms after completion and share one flight with prioritized demand. Empty/nonadvancing/error responses or four insufficient sparse pages pause speculation until successful explicit demand; full productive pages do not consume the sparse-page budget. HTTP 429/403 block older requests in that navigation instance for 60 seconds/10 minutes. Cancellation clears timers and aborts obsolete requests. This does not prefetch other products, intervals, or exchanges.
- Failed/nonadvancing demand responses and unfinished batches containing sparse/empty pages pause automatic demand, so repeated pointer moves cannot create a retry burst. Only four fully productive pages permit a paced automatic continuation, which remains visibly loading while queued. Reset, reverse navigation, End and cancellation revoke obsolete queued demand. Explicit continuation retries paused demand subject to cooldown; retreating into loaded data or resetting clears that demand pause. Quiet prefetch failures still permit one later foreground attempt.
- Reset, double-click, or `0` returns to the newest 120 cached candles; `Home` goes to the start of loaded history and `End` returns to the newest edge at the current visible scale. Reset or `End` supersedes pending navigation intent, so a late page can populate the cache without restoring an old requested range. Changing product/interval or hiding the window cancels and invalidates obsolete requests, clears navigation state, and starts the next load with the default viewport.
- Main exposes `minimize_window`, `close_window`, `ensure_always_on_top`, `set_monitor_layout`, the quote-only `resize_monitor_height`, and `show_chart_window`. Chart alone exposes `get_chart_selection`, `close_chart_window` for Escape, and listen/unlisten for the fixed `chart-selection-changed` event. The close command validates the caller window label in Rust. The selection is an opaque, byte-bounded JSON string in Rust and is schema-validated again by the chart module.
- Windows/macOS users may restore by left-clicking the tray icon; the cross-platform reliable contract is the tray menu's Show/Hide/Settings/About/Quit actions, so Linux behavior must not depend on left-click events.
- The window starts near the primary monitor's top-right work area and is not automatically repositioned after user movement or height changes.
- Always-on-top is deliberately reasserted during initial setup, window focus, application resume, and from the frontend every 10 seconds. These calls are resilience layers, not accidental duplication.
- `data-tauri-drag-region="deep"` is required so nested title-bar text remains draggable.
- The main window sets `dragDropEnabled: false` because Tauri's native file-drop handler otherwise intercepts frontend HTML5 drag events on Windows. Page-level guards prevent external file/text drops from navigating the main or chart WebView; the About window does not need this setting.

## Security and compatibility boundaries

- `freezePrototype` is enabled.
- CSP lists only the exact HTTPS/WSS origins currently used; there are no wildcard data origins.
- Tauri capabilities expose default/start-dragging window permissions plus the main-only commands described above only to `main`. The frontend has no general window creation, set-size, native resize-drag, maximize, or fullscreen permission; Rust owns both the bounded quote resize and initial chart maximize behavior. A separate `about` capability exposes only `opener:allow-open-url` for the exact canonical repository URL. A separate `chart` capability exposes only event listen/unlisten, current validated-selection retrieval, and chart close; neither secondary window receives main commands or wildcard scope. Standard title-bar controls are OS-native, not general frontend permissions.
- Remote names/text are inserted through `textContent`, text nodes, or attributes rather than HTML injection.
- The settings capability grants the autostart and temperature controls plus `get_drawing_sync_config` and `set_drawing_sync_enabled`. The main monitor can read the sync configuration and invoke `pull_drawing_cloud` and `push_drawing_cloud`. Rust checks the caller label and repository binding and validates the 900,000-byte drawing document. GitHub requests run through the native adapter. Driver setup belongs to the Windows installer. The WebViews have no general process or driver permission.
- Main alone receives `get_system_metrics`, with a native caller-label check. It returns only a timestamp and nullable numerical fields from the sampler cache. Native code owns CPU/memory/network sampling and read-only sensor queries; frontend polling never invokes general OS/process/hardware APIs. Invalid, missing, failed or older-than-three-second values render `—`.
- Upload/download use the same interface selection, counter refresh and elapsed interval; transmit/receive counter resets are handled independently. The `44px` footer is a two-row, two-column grid: network / CPU on top, memory / GPU below. Upload and download appear inline in the network cell; each hardware cell places label, utilization and temperature on one line. Visible network values omit the number/unit space to fit both directions while accessible descriptions retain it. Numerical text remains 9px; hardware usage/temperature columns align across both rows.
- Windows prefers the bundled temperature helper over optional existing WMI readings. A separate worker keeps one hidden process with private stdin/stdout pipes, samples once per second, bounds each response to 4 KiB, rejects old timestamps, kills stalled children and backs off 30 seconds after failure. Closing the parent pipe ends the helper even during a stalled hardware read. The main sampler remains independent. The helper requires an installed, accessible PawnIO driver; it never installs/elevates or weakens security. Only CPU and RAM devices are enabled; actual DIMM temperature index 0 is accepted, while limits/resolution and CPU distance-to-TjMax are excluded. The pinned library's cached readings are cleared in memory before refresh so a failed read cannot retain an old value. AMD temperature reads use checked driver results because upstream unchecked wrappers can return zeros on failure; Intel requires the hardware valid bit. Settings reports driver/access/unsupported/error states without changing the main footer's dimensions. Linux/macOS sysinfo component collection remains unchanged.
- macOS minimum is 12.0. TypeScript emits the fixed `ES2025` language target with `ES2025` library declarations while retaining native `ES2022` modules. This is not a polyfill guarantee: macOS supplies WKWebView and Linux supplies WebKitGTK, so an installed system WebView may lag newer syntax or APIs admitted by the compiler. Review each newly used feature and provide a local fallback where appropriate. Use non-disruptive automated checks and user-performed package acceptance on minimum-supported macOS and representative Linux systems; do not take over the user's desktop or assume the TypeScript target proves runtime support.
- Credentials, private keys, signing material, and GitHub tokens never belong in the repository.

## Platform boundaries

Windows release binaries request administrator permission through the embedded manifest. The per-machine NSIS installer supplies pinned official PawnIO, installs it only if absent/older, and keeps the shared driver on uninstall. The protected Program Files installation supports highest-level login tasks. Debug/unit-test builds remain unelevated. Driver provisioning is never performed by the runtime sampler, and neither driver ACLs nor UAC policy is changed.

Always-on-top cannot override UAC/security desktop, lock screens, exclusive fullscreen applications, or every Wayland compositor. Linux tray behavior depends on desktop StatusNotifier/AppIndicator support. These are OS boundaries, not reasons to weaken the architecture.

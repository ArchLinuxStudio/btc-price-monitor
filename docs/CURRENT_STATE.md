# Current development state

## Crypto Top v1.9.0 · 2026-12-27

Local release candidate for the work since [v1.8.2](https://github.com/ArchLinuxStudio/btc-price-monitor/releases/tag/v1.8.2). Publication is pending the tag workflow. Follow the [release procedure](RELEASE.md) and confirm the Chinese title and notes after publication.

## What changed

| Area | Current behavior |
| --- | --- |
| Market data | [The native engine](MARKET_DATA.md#native-market-transport) handles all eight exchanges, including directories, WebSockets, polling, retries, UTC opens, source selection and history transport. Each window owns one session. Reordering rows preserves connections. HTTPS and WebSocket upgrades share the proxy-aware client. WebView connections are limited to local content and IPC. |
| History | The chart loads older pages on demand, without an application-wide candle limit. Prepending preserves the visible anchor. Zoom remains [instantaneous](DECISIONS.md#instant-chart-zoom). SQLite stores closed candles without a time or count limit and imports this app’s IndexedDB v1 cache in resumable batches. The first page still needs a live exchange response. See [history limits](KNOWN_ISSUES.md#chart-history-availability-and-loading-time). |
| Chart | Opening from the watchlist starts on daily candles. The chart supports light and dark themes, F11 fullscreen, 25 drawing tools, Chinese tool hints and individual or global locks. Text retains its UTC time and price across zoom and interval changes. Upgrade all devices before syncing drawings created with new tools. |
| Monitor | The 211 logical pixel window shows the local clock, date and weekday. System readings are grouped with warning states. Management preserves the current height. New listings go at the end of the chosen section. Hover deletion leaves other columns in place. |
| Maintenance | See [module ownership](ARCHITECTURE.md#module-ownership) for the native modules, frontend adapters and split Windows helper. TypeScript comparison code under `tests/reference/` and icon tooling under `scripts/catalog/` stay out of the desktop build. |

## Verification

- Node 20 passed `npm.cmd ci` and `npm.cmd run check` with 578 tests. Rust formatting, locked compilation and Clippy with warnings denied passed. The locked Rust suite passed 125 tests with three opt-in checks skipped by default. The public market test was also run separately during development.
- On the Windows verification network, a direct client failed to receive prices. Using system proxy settings restored the feeds without hardcoded addresses. The public smoke test found 1,569 products, received ticks from all seven WebSocket venues, and returned valid tickers and hourly candles from all five chart sources. These observations apply to that test run only.
- Pre-migration comparisons matched 1,062 historical request, response and error scenarios covering 58,581 OHLCV rows. A shared quote replay checked pinned and automatic markets, freshness boundaries and UTC rollover. The emitted frontend passed an isolated Tauri 2.11.5 channel check with a mock native host.
- An isolated migration test recovered 12,940 candles across 47 source and interval combinations after interruption and restart. A larger run wrote 100,000 candles in 25 batches and read them back in 100 pages. Both used test data.

## Local Windows build

- `npm.cmd run build:windows` produced the standard x64 NSIS package. The local copy is `artifacts/Crypto.Top_1.9.0_x64-setup.exe` with SHA-256 `88c4736b01992f27e518e89aef8005292305082993cdbeaf128301786a8ee441`. The checksum applies only to this local build.
- Static inspection confirmed version 1.9.0, x64, UAC, NSIS integrity, license, hooks, temperature helper, PawnIO 2.2.0 and WebView2 `downloadBootstrapper`. All 86 emitted JS/CSS files matched the executable. SQLite is built in. Startup definitions and cleanup passed in-memory tests without registering, running or removing any scheduled tasks.

## Next checks

The [remaining acceptance work](TODO.md) covers installed desktop interaction, hardware readings, login startup, drawing sync and macOS/Linux runtime behavior. No installer or installed desktop app was launched for this release. Leave interactive checks to the user. The [user guide](../README.md) covers upgrades, controls and platform requirements.

# Current development state

## Source and release status · 2027-01-01

This is a source-only handoff on `main`. The [work since 33cc202](https://github.com/ArchLinuxStudio/btc-price-monitor/compare/33cc2020f48663dc90b0139216a597f76f129afc...main) expands the chart, adds DJIA and DIA, revises Bitget forex freshness and improves Windows recovery and game compatibility. The [full comparison with v1.9.0](https://github.com/ArchLinuxStudio/btc-price-monitor/compare/v1.9.0...main) also includes the earlier drawing, indicator, replay and OKX history work. Check `git status --short --branch` and `git log -1` for the current checkout.

The manifests still say `1.9.0`. The published [v1.9.0 packages](https://github.com/ArchLinuxStudio/btc-price-monitor/releases/tag/v1.9.0) came from [327f4fa](https://github.com/ArchLinuxStudio/btc-price-monitor/commit/327f4fa1157ee8cb69b5ceb6a2ed483bcb4aa648) in [run 52107464033](https://github.com/ArchLinuxStudio/btc-price-monitor/actions/runs/52107464033) on 2026-12-27. Those packages predate the features below. Follow [RELEASE.md](RELEASE.md) for a future release.

## Monitor and market data

| Area | Current behavior |
| --- | --- |
| [Bitget forex](MARKET_DATA.md#bitget-forex-cfds) | During active trading the monitor and chart accept bids up to 90 seconds old only while the exact pair has a valid confirmation within 12 seconds. A repeated bid renews only the confirmation. Other venues retain their own limits. |
| [DJIA and DIA](MARKET_DATA.md#eastmoney-dow-index-and-dia) | Search for 道指 to add either delayed Eastmoney listing. DJIA uses points without volume. DIA uses USD and shares. UTC change uses the same day's regular-session open. Six chart intervals are available. One-minute history covers the latest session only. |
| [Windows login](DECISIONS.md#recover-market-connections-when-the-windows-proxy-starts-late-2026-12-30) | Both windows detect changes to the static system proxy and restart affected connections while retaining quote ages, daily opens and cooldowns. Monitor channel failures retry with bounded backoff. |
| [Windows games](KNOWN_ISSUES.md#windows-games-covering-the-monitor) | Window-order recovery runs independently of **设置 → 游戏兼容**. The optional NVIDIA setting uses confirmation, backup, verification and restoration for an existing game profile. Layered DXGI can cause flicker, tearing or stutter. Exclusive fullscreen can still hide the monitor. |
| [OKX perpetuals](MARKET_DATA.md#okx-tradfi-reference-history) | Swaps use underlying volume from `volCcy` and weekly totals from UTC daily rows. Eligible TradFi charts can prepend marked, volume-free reference prices held in memory. The website interface may change. |
| [Bybit and Gate audit](audits/2026-12-28-perpetual-volume/README.md) | The archived comparison covers 708 contracts and 1,018 weekly findings. Both providers retain their previous volume behavior. |

## Chart workspace

Use the [Chinese chart guide](../README.md#k-线与绘图) for shortcuts and the [module map](ARCHITECTURE.md) for implementation details.

- **Navigation** · [Instrument search and replay controls](DECISIONS.md#chart-watchlist-replay-steps-and-study-management-2026-12-30) follow the monitor's active source. [Zoom](DECISIONS.md#minimum-bar-spacing-2026-12-29) is immediate in live and replay views, with at least 0.5 CSS pixels between candle centers. Pan or jump to a date to reach earlier pages.
- **Display** · [Eight chart styles](DECISIONS.md#chart-views-and-relative-scales-2026-12-29) share the same source data. The dark theme defaults to black toolbars and a `#131313` plot, axes and indicator panes. [Appearance and snapshots](DECISIONS.md#chart-appearance-and-local-snapshots-2026-12-31) support separate dark and light templates and a frozen chart-only PNG for local copy or download.
- **Drawings and indicators** · The [33 drawing tools](DECISIONS.md#plot-actions-and-drawing-shortcuts-2026-12-29) support favorites, OHLC magnets and repeated placement. Upgrade all devices before syncing new shapes. The [20 local studies](DECISIONS.md#trend-and-momentum-studies-2026-12-29) include Vegas, HMA, DMI with ADX, Williams %R and ROC. The object tree supports ordering, copying and isolating studies.
- **Inspection** · [Comparison and anchored VWAP](DECISIONS.md#anchored-analysis-and-chart-inspection-2026-12-29), [ten pattern filters](DECISIONS.md#candle-patterns-and-single-bar-analysis-2026-12-30), [price distributions and key levels](DECISIONS.md#price-distributions-and-key-levels-2026-12-31) use loaded candles. Volume-dependent actions require reported volume. Price-bin visits remain available without volume.
- **Replay** · [Practice](DECISIONS.md#replay-trading-practice-2026-12-31) simulates a single position, fees, protective exits and a trade report on revealed bars. Rewinding hides later results. Exiting clears trades. The marks and auto-pause preferences persist. No orders are sent.

## Verification

The Windows checkout passed the following checks on 2027-01-01.

| Check | Result |
| --- | --- |
| `npm.cmd run check` with Node 20.20.2 | Both strict TypeScript checks, 932 tests and a clean frontend build passed. |
| Rust format, locked tests, locked check and all-target Clippy with warnings denied | 165 tests passed. Eight opt-in checks for live services, hardware or local profile access were skipped. Formatting, compilation and Clippy passed. |

### Focused evidence from development

These checks ran separately during development. They describe recorded samples and isolated tests. They do not establish ongoing service availability or installed-app behavior.

- **Bitget** · Replaying 61 USD/CNH responses over five minutes produced 29 stale samples out of 300 at 30 seconds and zero at 90 seconds in each window mode. Prices, exchange timestamps and UTC change matched.
- **Eastmoney** · Both live checks passed for the selected symbols, including 20 chart requests across six intervals and pagination. The observed sessions were closed. Deterministic tests covered delayed trading, holidays, early closes, daylight saving time and UTC rollover.
- **Windows** · A stalled-start test recovered both Coinbase feeds and the monitor's daily open after the route changed. The startup scripts passed using simulated tasks. A private window-order test preserved focus and bounds through ten repairs. Profile inspection was read-only. Driver write and restore tests used simulated profiles.
- **Chart** · Isolated headless Edge checks used mock IPC and recorded or synthetic candles. They covered source switching, instant zoom, drawings, indicators, replay, filters, profiles, levels, narrow layouts and both themes. At 1,259 CSS pixels the chart stopped at 2,518 slots. A deterministic practice run matched full recalculation in 45,014 comparisons.
- **Snapshots** · The downloaded PNG matched its preview byte for byte. Tests exercised drawing exclusion, selection preservation and replay pause. Image clipboard success and denial used a stub.
- **OKX** · Replaying 6,033 daily candles checked 863 weekly bars. The live reference boundary check passed. The NVDA sample returned 4,903 reference rows before trading and retained a missing day at the boundary.

### Local Windows build

The standard x64 NSIS installer from 2026-12-31 is `artifacts/Crypto.Top_1.9.0_appearance-snapshot_x64-setup.exe`. Its SHA-256 is `d4b29ce6d80b69f01710ed1480984799b8821e49541b98d34b080ecd820f3f64`. This local build includes the features above. Static checks covered the 164 emitted JavaScript and CSS files, window controls, native thresholds and mappings, UAC, NSIS length and CRC, bundled resources and the WebView2 download bootstrapper. The installer and checksum are ignored by Git.

## Remaining acceptance

The installer and installed app were left unopened during handoff. [TODO.md](TODO.md) tracks user-performed WebView clipboard and download checks, regular-session data, login and game behavior, hardware readings, multi-device sync and macOS/Linux coverage. No release or desktop interaction is pending as part of this source handoff.

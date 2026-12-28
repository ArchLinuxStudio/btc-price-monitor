# Current development state

## Source and release status · 2026-12-29

The [changes on main since v1.9.0](https://github.com/ArchLinuxStudio/btc-price-monitor/compare/v1.9.0...main) cover the chart workspace, OKX history and the Bybit/Gate volume audit. This is a source-only update. The manifests still say `1.9.0`. Check `git status --short --branch` and `git log -1` for the current checkout.

[Crypto Top v1.9.0](https://github.com/ArchLinuxStudio/btc-price-monitor/releases/tag/v1.9.0) remains the published release. It was built from [327f4fa](https://github.com/ArchLinuxStudio/btc-price-monitor/commit/327f4fa1157ee8cb69b5ceb6a2ed483bcb4aa648) and published on 2026-12-27 by [run 52107464033](https://github.com/ArchLinuxStudio/btc-price-monitor/actions/runs/52107464033). Its five downloads predate the changes below. See [RELEASE.md](RELEASE.md) for future packaging and publication.

## Changes on main

| Area | Current behavior |
| --- | --- |
| [Chart window and timeline](DECISIONS.md#chart-title-future-time-and-plot-controls-2026-12-28) | The dark palette follows desktop Supercharts. The native title tracks the selected instrument and price. The default view adds 15 future slots to the last 120 available candles. The time axis, crosshair and drawings use the same projected times. Zoom remains immediate with the wheel, trackpad or keyboard. The floating controls were removed. |
| [Drawing tools](DECISIONS.md#arrows-and-geometric-shapes-2026-12-28) | Eight new arrows and shapes bring the total to 33. Text backgrounds are translucent. Ctrl+Alt+H hides or restores all drawings for the session. Upgrade every syncing device to a build that understands the selected tools before sharing new shapes. |
| [Local indicators](DECISIONS.md#vegas-tunnels-and-additional-built-ins-2026-12-28) | The library has 16 studies including Vegas with a 12-period EMA filter and 144/169 and 576/676 EMA pairs. Calculations depend on loaded history. Settings and favorites persist locally. |
| [Templates and display](DECISIONS.md#chart-templates-inspection-and-display-2026-12-29) | Four presets, named local templates, five chart styles, indicator management in the object tree, a data window, a close countdown and optional visible highs and lows are available. |
| [Replay and navigation](DECISIONS.md#chart-replay-and-history-navigation-2026-12-29) | Replay steps through loaded closed bars. The title, price guide and studies follow the revealed bars. Alt+G uses the selected chart time zone. Typed intervals respect the venue's supported periods. |
| [OKX volume](DECISIONS.md#okx-perpetual-volume-in-underlying-units-2026-12-28) | All OKX swaps use underlying units from `volCcy`. Weekly prices stay exchange-sourced and volume comes from UTC daily bars. Old contract-count caches are bypassed and refreshed on demand. No per-symbol corrections remain. |
| [OKX TradFi reference history](MARKET_DATA.md#okx-tradfi-reference-history) | After reaching the trading boundary, eligible charts request adjusted reference prices by default. The shaded range is held in memory with no volume. The setting persists locally. The anonymous OKX website endpoint is outside the documented V5 API and may change. |
| [Bybit and Gate audit](audits/2026-12-28-perpetual-volume/README.md) | Archived 708 contract summaries and 1,018 weekly findings. The user deferred Gate changes. Both venues retain their existing volume behavior. |

## Verification

The Windows checkout passed the following checks on 2026-12-29.

- Node 20.20.2 ran `npm.cmd run check` with both strict TypeScript checks, 734 passing tests and a clean frontend build.
- Rust formatting, locked compilation and Clippy with warnings denied passed. The locked suite passed 133 tests and skipped four opt-in checks. The separate `live_okx_reference_boundary` test passed through the application's HTTP client.
- Both Windows startup scripts passed. The cleanup suite used fake COM objects for 20 cases. No real scheduled tasks were changed.

### History and chart checks

- Replaying 6,033 UTC daily candles for OKX BTC, ETH, XAU and AAPL verified volume and original OHLC on all 863 weekly bars, both initially and after reopening.
- The NVDA daily scan returned 4,903 pre-listing bars from 2006-09-01 to 2026-03-02. The gap on March 3 is preserved. Contract trading began March 4. Coverage varies by product and interval.
- Isolated headless Edge with mock IPC and recorded OKX data covered 300 contract bars, all 4,903 reference bars, origin navigation, labels, blank reference volume, the first trade bar, replay, persisted opt-out and outage recovery. Coinbase replay and navigation were also checked.

### Local Windows build

The standard x64 NSIS installer is `artifacts/Crypto.Top_1.9.0_okx-tradfi-history_x64-setup.exe` with SHA-256 `c9d351e6e79f3ef52aa1746ff1774ee43b84357acd3b99db51548dad204f287e`. Static checks covered all 111 emitted JS/CSS files, chart controls, x64, UAC, NSIS length and CRC, license, hooks, temperature resources, PawnIO and the WebView2 download bootstrapper. This local build is ignored by Git.

## Next checks

The installer and installed desktop application were left unopened. [Remaining acceptance work](TODO.md) covers installed desktop interaction, hardware readings, login startup, multi-device drawing sync and macOS/Linux runtime checks. See the [user guide](../README.md#k-线与绘图) for chart controls.

# Current development state

## Source and release status · 2027-01-02

The [changes since 0ad5dfa](https://github.com/ArchLinuxStudio/btc-price-monitor/compare/0ad5dfab560ff4ac3ad1940575e2149349264ef1...main) add chart symbol details and an independent US session light. Charts remember the selected interval, horizontal zoom and historical time. The dark chart uses a solid grid and revised price tick spacing. See the [full comparison with v1.9.0](https://github.com/ArchLinuxStudio/btc-price-monitor/compare/v1.9.0...main) for all development changes. Check `git status --short --branch` and `git log -1` for the current checkout.

The manifests still say `1.9.0`. The published [v1.9.0 packages](https://github.com/ArchLinuxStudio/btc-price-monitor/releases/tag/v1.9.0) came from [327f4fa](https://github.com/ArchLinuxStudio/btc-price-monitor/commit/327f4fa1157ee8cb69b5ceb6a2ed483bcb4aa648) in [run 52107464033](https://github.com/ArchLinuxStudio/btc-price-monitor/actions/runs/52107464033) on 2026-12-27. Those packages predate the features below. Follow [RELEASE.md](RELEASE.md) for a future release.

The [README preview](../README.md#界面预览) shows the monitor, watchlist search and chart with symbol details. The [screenshots](screenshots/) use the development frontend with simulated data.

## Monitor and market data

| Area | Current behavior |
| --- | --- |
| [US session lamp](DECISIONS.md#us-stock-session-lamp-2027-01-01) | The left lamp shows LIVE for a complete set of usable quotes, including confirmed closes. The right lamp shows 开市 or 休市 on one line, with — for an unknown session. The US light follows the scheduled New York cash session, including short days. Hovering the gray dot or its label, or tabbing to the lamp, shows only the reason, such as 元旦休市 or 盘前. Clicking elsewhere in the title bar and restoring focus leave the hint hidden. It works offline and with an empty list. |
| [Bitget forex](MARKET_DATA.md#bitget-forex-cfds) | During active trading the monitor and chart accept bids up to 90 seconds old only while the exact pair has a valid confirmation within 12 seconds. A repeated bid renews only the confirmation. Other venues retain their own limits. |
| [DJIA and DIA](MARKET_DATA.md#eastmoney-dow-index-and-dia) | Search for 道指 to add either delayed Eastmoney listing. DJIA uses points without volume. DIA uses USD and shares. UTC change uses the same day's regular-session open. Six chart intervals are available. One-minute history covers the latest session only. |
| [Windows login](DECISIONS.md#recover-market-connections-when-the-windows-proxy-starts-late-2026-12-30) | Both windows detect changes to the static system proxy and restart affected connections while retaining quote ages, daily opens and cooldowns. Monitor channel failures retry with bounded backoff. |
| [Windows games](KNOWN_ISSUES.md#windows-games-covering-the-monitor) | Window-order recovery runs independently of **设置 → 游戏兼容**. The optional NVIDIA setting uses confirmation, backup, verification and restoration for an existing game profile. Layered DXGI can cause flicker, tearing or stutter. Exclusive fullscreen can still hide the monitor. |
| [OKX perpetuals](MARKET_DATA.md#okx-tradfi-reference-history) | Swaps use underlying volume from `volCcy` and weekly totals from UTC daily rows. Eligible TradFi charts can prepend marked, volume-free reference prices held in memory. The website interface may change. |
| [Bybit and Gate audit](audits/2026-12-28-perpetual-volume/README.md) | The archived comparison covers 708 contracts and 1,018 weekly findings. Both providers retain their previous volume behavior. |

## Chart workspace

Use the [Chinese chart guide](../README.md#k-线与绘图) for shortcuts and the [module map](ARCHITECTURE.md) for implementation details.

- **Symbol details** · [Click the symbol or the right-hand information icon](DECISIONS.md#chart-symbol-details-2027-01-02) for price, an industry or use, a short description and available USD market cap. Coinbase and OKX also report coin supply and platform rank when available. Supported equity perpetuals show the underlying US company's delayed market cap from Eastmoney. Current statistics stay hidden during replay. See [sources and limits](MARKET_DATA.md#chart-symbol-details).
- **Navigation** · [Instrument search and replay controls](DECISIONS.md#chart-watchlist-replay-steps-and-study-management-2026-12-30) follow the monitor's active source. [Zoom](DECISIONS.md#minimum-bar-spacing-2026-12-29) is immediate in live and replay views, with at least 0.5 CSS pixels between candle centers. [The last zoom and time](DECISIONS.md#remember-chart-zoom-and-historical-time-2027-01-01) carry across symbols and reopenings. End follows the newest bar at the current zoom. Reset clears the saved view and retains the interval.
- **Interval** · The [last manual choice](DECISIONS.md#remember-the-chart-interval-2027-01-01) applies across listings, monitor clicks, chart reopenings and app restarts. The first view uses one hour. A chart source missing the preferred interval temporarily uses daily bars. A source without candles remains unavailable. Date-range presets leave the choice intact. A [manual change to a different interval](DECISIONS.md#position-after-changing-the-chart-interval-2027-01-02) retains horizontal zoom and follows the newest available candle. Clicking the current interval leaves the view in place.
- **Display** · [Eight chart styles](DECISIONS.md#chart-views-and-relative-scales-2026-12-29) share the same source data. The default dark paper uses `#0f0f0f` for the plot, axes and indicator panes. Its solid grid renders at `#1c1c1c` with `#282828` intersections. Toolbars stay black. [Appearance and snapshots](DECISIONS.md#chart-appearance-and-local-snapshots-2026-12-31) support separate dark and light templates and a frozen chart-only PNG for local copy or download.
- **Drawings and indicators** · The [33 drawing tools](DECISIONS.md#plot-actions-and-drawing-shortcuts-2026-12-29) support favorites, OHLC magnets and repeated placement. Upgrade all devices before syncing new shapes. The [20 local studies](DECISIONS.md#trend-and-momentum-studies-2026-12-29) include Vegas, HMA, DMI with ADX, Williams %R and ROC. The object tree supports ordering, copying and isolating studies.
- **Inspection** · [Comparison and anchored VWAP](DECISIONS.md#anchored-analysis-and-chart-inspection-2026-12-29), [ten pattern filters](DECISIONS.md#candle-patterns-and-single-bar-analysis-2026-12-30), [price distributions and key levels](DECISIONS.md#price-distributions-and-key-levels-2026-12-31) use loaded candles. Volume-dependent actions require reported volume. Price-bin visits remain available without volume.
- **Replay** · [Practice](DECISIONS.md#replay-trading-practice-2026-12-31) simulates a single position, fees, protective exits and a trade report on revealed bars. Rewinding hides later results. Exiting clears trades. The marks and auto-pause preferences persist. No orders are sent.

## Verification

The Windows checkout passed the following checks on 2027-01-02.

| Check | Result |
| --- | --- |
| `npm.cmd run check` with Node 20.20.2 | Both strict TypeScript checks, 963 tests and a clean frontend build passed. |
| Rust format, locked tests, locked check and all-target Clippy with warnings denied | 177 tests passed. Ten opt-in tests were skipped in the default run. Both new network tests passed separately. Formatting, compilation and Clippy passed. |
| README preview | Verified all three PNGs, their full-size links and navigation anchors in a local Markdown render. At 320, 390, 820 and 916 CSS pixels, the preview fit without horizontal scrolling in the tested layouts. |

### Focused evidence from development

These checks ran separately during development. They describe recorded samples and isolated tests. They do not establish ongoing service availability or installed-app behavior.

- **Asset statistics** · Native requests returned Coinbase BTC, OKX BTC perpetual and ETH spot statistics and delayed market caps for NVDA, TSLA, AAPL, MSFT, Berkshire B and BA. The optional company profile returned Boeing's industry and a business sentence. A dropped connection during development led to a single bounded retry before any HTTP response. Both live tests passed on the final code.
- **Symbol details panel** · Isolated Edge with simulated data covered both entry points, switching while a request was pending, crosshair movement, chart visibility, replay, retry, missing statistics, cached reads, two themes and widths from 650 to 1,440 CSS pixels. QQQ, DIA, DJIA and USD/CNH omitted company capitalization. The data window remained independently accessible.
- **Bitget** · Replaying 61 USD/CNH responses over five minutes produced 29 stale samples out of 300 at 30 seconds and zero at 90 seconds in each window mode. Prices, exchange timestamps and UTC change matched.
- **Eastmoney** · Both live checks passed for the selected symbols, including 20 chart requests across six intervals and pagination. The observed sessions were closed. Deterministic tests covered delayed trading, holidays, early closes, daylight saving time and UTC rollover.
- **Windows** · A stalled-start test recovered both Coinbase feeds and the monitor's daily open after the route changed. The startup scripts passed using simulated tasks. A private window-order test preserved focus and bounds through ten repairs. Profile inspection was read-only. Driver write and restore tests used simulated profiles.
- **Separate lamps** · Headless Edge with mock IPC checked LIVE, PART, RETRY, LINK and OFF against both US session states. Confirmed closing prices and valid delayed prices kept the left lamp on LIVE. With no listings the right lamp still showed the closure reason.
- **Lamp hover** · In isolated Edge, restoring focus to the lamp while the pointer was over the clock reproduced a misplaced hint before the fix. The single-line indicator now has a 26×10 CSS pixel hit area. At 100%, 125%, 150% and 200% scaling, title-bar clicks, simulated focus restoration, dragging and moving to the margins left the hint hidden. Hovering the dot or text and keyboard navigation still worked. All six sample reasons, including 元旦休市, appeared verbatim and fit within the window at each scale.
- **US lamp** · Native tests covered both daylight saving transitions, scheduled holidays, early closes, New York midnight, opening and closing boundaries. Headless Edge with mock IPC at 208 CSS pixels and effective display scales of 100%, 125%, 150% and 200% verified the title bar across connection labels, open and closed states, long reasons, pointer and keyboard hints, Escape, management and an empty watchlist.
- **Chart** · Isolated headless Edge checks used mock IPC and recorded or synthetic candles. They covered source switching, instant zoom, drawings, indicators, replay, filters, profiles, levels, narrow layouts and both themes. At 1,259 CSS pixels the chart stopped at 2,518 slots. A deterministic practice run matched full recalculation in 45,014 comparisons.
- **Interval** · Headless Edge with mock monitor events covered repeated opens, cycling, search, source fallback and recovery, explicit daily selection, presets, visibility changes and storage failures. Reloading a saved five-minute selection requested only five-minute history. A pointer zoom on the daily chart saved a center timestamp 52 days back. Changing to one minute displayed the newest bar at the same fractional scale without a date search. Dropdown, typed and rapid interval changes with a late response also passed.
- **View memory** · In isolated Edge, a fractional zoom and pan more than 1,000 hourly slots back survived an instrument change, a short forex history, hiding and reopening the chart, and a full reload after seven new bars. Replay and presets preserved the selection. A delayed response from the previous symbol left the restored range intact. A separate deterministic check compared 4,000 fractional views across histories with different starting and ending dates. All matched within 0.00000001 slots.
- **Grid** · With synthetic candles at 1917×918, the rendered chart had 82 pixels between price levels and 77 between time marks. Chart and snapshot canvas samples matched the supplied background, grid and intersection colors. With the app zoom applied at 100%, 125%, 150% and 200% display scaling, grid lines were continuous and one device pixel wide. Checks covered the legacy dark appearance, named templates, Cancel, Apply, reset and an explicit dotted choice after restart.
- **Snapshots** · The downloaded PNG matched its preview byte for byte. Tests exercised drawing exclusion, selection preservation and replay pause. Image clipboard success and denial used a stub.
- **OKX** · Replaying 6,033 daily candles checked 863 weekly bars. The live reference boundary check passed. The NVDA sample returned 4,903 reference rows before trading and retained a missing day at the boundary.

### Local Windows build

The standard x64 NSIS installer from 2027-01-02 is `artifacts/Crypto.Top_1.9.0_interval-live_x64-setup.exe`. Its SHA-256 is `6081d617731d3b2d40516ad19e150b519bb09e02df9cfcc4270801b7a3859f70`. Static checks covered the 168 embedded JavaScript and CSS files, chart and monitor HTML, the one-line session state, interval position, symbol details, native providers, chart-only asset permission, UAC, NSIS length and CRC, bundled helper and the WebView2 download bootstrapper. The installer and checksum are ignored by Git.

## Remaining acceptance

The installer and installed app were left unopened. [TODO.md](TODO.md) tracks user-performed chart acceptance, regular-session data, login and game behavior, hardware readings, multi-device sync and macOS/Linux coverage. No release or desktop interaction is pending.

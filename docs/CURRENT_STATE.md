# Current development state

## Source handoff · 2026-12-06

The chart and watchlist work following `bafd84e` is complete. The application version is still **1.7.0**. The Windows installer below is a local preview of this source checkpoint. For published packages and versioning, see [the release procedure](RELEASE.md).

| Area | Delivered behavior |
| --- | --- |
| Market selection | Select the exchange when adding a listing. Multiple listings of the same pair can coexist. Spot and perpetuals have distinct identities, and quote, UTC-day change and K lines use the chosen venue. Existing automatic rows retain their order. [Market identities and history](MARKET_DATA.md) |
| Artwork | The monitor, search, management and chart legend share bundled product icons, including OKB, ANT and MU. Source records and dated coverage are in the [asset catalog](../assets/product-icons/COVERAGE.md). |
| Compact monitor | The price and daily change have separate columns at 208px. A right-click menu sets or removes a color flag for one listing. All rows are removable, including first-run defaults. Startup and a successful addition fit the rows and 44px footer to the display work area. Longer lists scroll; five or more rows allow manual height adjustment. |
| Chart workspace | Chart activation opens on the primary display. The top toolbar selects source-supported intervals and candle/line style. The left rail groups ten drawing tools. The right rail opens a crosshair-linked data window or a selectable drawing object tree. The footer has six date ranges, a clock and a timezone selector defaulting to UTC+8. Dragging the price axis, Auto and Log share the same scale with the candles and drawings. [Module map](ARCHITECTURE.md) |
| Drawings and backup | Local drawings are keyed by listing and exchange and use timestamp/price anchors. Optional GitHub backup detects the host's authenticated account and creates or validates a dedicated private repository. Settings guides account setup and handles sync status and conflicts. The chart remains usable offline. [Design decisions](DECISIONS.md) |

## Verification

- `npm.cmd run check` passed strict application and test TypeScript checks, 388 Node tests and the clean frontend build.
- Rust formatting passed. The locked native test suite passed 41 tests. The read-only hardware sampling test is opt-in and was skipped.
- Nine headless checks exercised the built chart at 1440×900 and 640×400 with simulated Coinbase BTC/USD candles. They covered the candle/line switch, OHLC inspection, drawing selection and deletion, date-range paging, timezone changes, axis drag, Auto and Log.
- Earlier focused checks covered watchlist persistence, venue-specific charts, startup and post-add sizing, plus sync setup, offline recovery and concurrent edits using mock GitHub responses. [Market fixtures](../artifacts/market-venues-2026-11-25/browser-results.json) · [Startup geometry](../artifacts/startup-fit-2026-12-05/results.json) · [Sync fixtures](../artifacts/drawing-cloud-2026-12-02/results.json)
- The Windows x64 NSIS installer was built locally. [Installer](../artifacts/supercharts-ui-2026-12-05/Crypto.Top_1.7.0_supercharts-ui_2026-12-06_x64-setup.exe) · [Desktop preview](../artifacts/supercharts-ui-2026-12-05/desktop.png) · [Compact preview](../artifacts/supercharts-ui-2026-12-05/compact.png) · [Chart checks](../artifacts/supercharts-ui-2026-12-05/results.json)

The installer, screenshots and fixture outputs are ignored local artifacts. After a fresh checkout, use the commands in [AGENTS.md](../AGENTS.md) to build from source. Interactive acceptance on an installed desktop, a real login startup and opt-in writes to a user's private drawing repository remain open in [TODO.md](TODO.md). No release was published in this handoff.

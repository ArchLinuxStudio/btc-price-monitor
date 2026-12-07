# Current development state

## Chart source handoff · 2026-12-07

Commit `760ddba` completes the chart and drawing work on top of `b767642`, which introduced exchange-specific watchlists, the chart workspace and optional drawing backup. The application version remains **1.7.0**. See the [usage guide](../README.md) for chart controls, [architecture](ARCHITECTURE.md) for rendering and navigation, and [market data](MARKET_DATA.md) for candle sources and volume units.

### Delivered

- Price ticks use the visible price range and plot height. Time ticks prioritize calendar and clock boundaries in the selected timezone. Grid dots and candle wicks align to individual device pixels. Horizontal grid, vertical grid and venue volume can be toggled independently.
- All ten drawing tools use UTC timestamp and price anchors. Moving a shape across missing candles follows the visible columns. Invalid edits preserve the saved shape, and sync acknowledgements preserve an in-progress drawing. Undo and redo retain up to 50 edits for the active listing during the session.
- The chart measures the populated OHLC and volume legend before projecting the first frame. Loading earlier history keeps placed drawings aligned when the visible candles and prices stay the same.

### Verification

| Check | Result |
| --- | --- |
| Frontend | Strict application and test type checks passed. All 401 Node tests passed. The [canvas](../tests/chart-canvas.test.ts), [price-axis](../tests/chart-price-axis.test.ts), [time-axis](../tests/chart-time-axis.test.ts) and [drawing interaction](../tests/chart-drawing-controller.test.ts) tests are in the repository. |
| Grid comparison | On identical Coinbase BTC/USD hourly fixtures, horizontal lines increased from 6 to 29 at 1440×900 and from 3 to 9 at 640×400. Median vertical spacing dropped from 131 to 27 CSS pixels and from 86 to 32.5 CSS pixels respectively. Grid lines measured one device pixel thick at 100%, 125% and 200% scale. |
| Drawing interaction | All 18 cold-start browser checks passed, covering the ten tools, a 24-hour market gap, invalid and cancelled drags, per-listing persistence, object-tree deletion and a sync acknowledgement during placement. The first-frame check measured the same 49px ETH legend height before and after history prefetch. |
| Windows package | The Windows x64 NSIS preview built successfully. Interactive acceptance on an installed desktop remains open in the [backlog](TODO.md). |

On Windows, install dependencies with `npm.cmd ci` in a fresh checkout and run `npm.cmd run check` to verify it. Run `npm.cmd run build:windows` to create the Windows preview. The installer, comparison screenshots and browser reports from this handoff are kept locally in `artifacts/tv-chart-precision-2026-12-06/`. The installer is named `Crypto.Top_1.7.0_chart-precision_2026-12-07_x64-setup.exe`. Published packages follow the [release procedure](RELEASE.md).

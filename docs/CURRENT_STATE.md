# Current development state

## Chart handoff · 2026-12-13

Commit `c75b52d` fixes both interactions in the blank area after the last candle. The source targets version **1.7.0**. See the [usage guide](../README.md) for controls and the [drawing decisions](DECISIONS.md#chart-drawings-and-local-storage-2026-11-24) for timestamp semantics.

- Hovering in the right margin shows the latest real candle in the legend and data window. Quotes continue to update its values while the pointer stays still. Over an earlier candle, the legend shows that candle’s values.
- All ten drawing tools can anchor in the right margin. The chart maps each future column to one selected interval past the preceding column. Drawings retain their UTC timestamps and prices when saved. The first candle at a matching timestamp lines up with the saved anchor.

### Verification

- Strict application and test type checks passed. On December 13, all 35 [crosshair](../tests/chart-crosshair.test.ts), [drawing geometry](../tests/chart-drawings.test.ts) and [drawing interaction](../tests/chart-drawing-controller.test.ts) tests passed.
- On December 8, headless Chromium reproduced both defects on the previous build. The fixed build passed five checks using simulated Coinbase BTC/USD hourly candles. These covered historical and future hover, live updates under a stationary pointer, drawing a trend line across the latest candle, editing its endpoint and moving the line, and restoring a future vertical marker after reload.
- The Windows x64 NSIS preview built successfully with `npm.cmd run build:windows`. The installer is local to this checkout at `artifacts/chart-future-2026-12-08/Crypto.Top_1.7.0_chart-future_x64-setup.exe`. Installed desktop acceptance is tracked in the [backlog](TODO.md).

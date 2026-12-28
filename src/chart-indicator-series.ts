import type { Candle } from "./candle-intervals.js";
import { IndicatorCalculation } from "./chart-indicator-calc.js";
import { INDICATORS, type Indicator, type IndicatorPane, type IndicatorSeries } from "./chart-indicator-model.js";

/** Each prepend or market switch installs a different array. Same-array changes
 * are live repairs, possibly several before the renderer receives a frame. */
export class IndicatorSeriesCache {
  private candles?: readonly Candle[];
  private readonly calculations = new Map<string, IndicatorCalculation>();
  private changedFrom = 0;

  invalidate(index: number): void {
    this.changedFrom = Math.min(index, this.changedFrom);
  }

  read(candles: readonly Candle[], items: readonly Indicator[]): IndicatorSeries[] {
    if (candles !== this.candles) {
      this.candles = candles;
      this.calculations.clear();
      this.changedFrom = 0;
    }
    const active = new Set<string>();
    const series: IndicatorSeries[] = [];
    for (const item of items) {
      if (item.hidden) continue;
      active.add(item.id);
      let calc = this.calculations.get(item.id);
      if (!calc) {
        calc = new IndicatorCalculation();
        this.calculations.set(item.id, calc);
      }
      series.push({ item, values: calc.update(candles, item, this.changedFrom) });
    }
    for (const key of this.calculations.keys()) if (!active.has(key)) this.calculations.delete(key);
    this.changedFrom = candles.length;
    return series;
  }
}

export const MIN_PANE_HEIGHT = 58;

/** Keep at least 40% of the plot for prices. On small windows earlier panes
 * stay accessible in the indicator legend so they can be brought forward. */
export function indicatorLayout(series: readonly IndicatorSeries[], axisTop: number, heights: ReadonlyMap<string, number>) {
  const overlays = series.filter(s => !INDICATORS[s.item.kind].pane);
  const available = Math.floor(axisTop * 0.6);
  const minimum = MIN_PANE_HEIGHT;
  const visible = series.filter(s => INDICATORS[s.item.kind].pane)
    .slice(-Math.max(1, Math.floor(available / minimum)));
  const desired = visible.map(s => Math.max(minimum, heights.get(s.item.id) ?? Math.round(axisTop * 0.225)));
  const total = desired.reduce((a, b) => a + b, 0);
  const paneHeight = Math.min(available, total);
  const surplus = total - minimum * desired.length;
  const share = total <= available || !surplus ? 1 : (available - minimum * desired.length) / surplus;
  const first = axisTop - paneHeight;
  let offset = 0;
  const panes = visible.map((s, i): IndicatorPane => {
    const start = Math.round(offset);
    offset += minimum + (desired[i] - minimum) * share;
    const end = i === visible.length - 1 ? paneHeight : Math.round(offset);
    return { series: s, top: first + start, height: end - start };
  });
  const maxPaneHeight = Math.max(0, available - minimum * Math.max(0, panes.length - 1));
  return { paneHeight, overlays, panes, maxPaneHeight };
}

import type { Candle, CandleInterval } from "./candle-intervals.js";
import { anchorIndex, AnchoredVwap, compareCloses, type AnchorKind } from "./chart-anchors.js";
import type { ChartScale } from "./chart-canvas.js";
import { priceToY } from "./chart-price-scale.js";
import { candleViewportBounds, type CandleViewport } from "./chart-viewport.js";
import { formatQuotePrice } from "./price-format.js";

/** Live and replay use independent anchors. Editing one never leaks into the other. */
export function createChartAnchorView(canvas: HTMLCanvasElement, redraw: () => void) {
  type Anchors = Partial<Record<AnchorKind, number>>;
  let anchors: Anchors = {};
  let live: Anchors | undefined;
  const vwap = new AnchoredVwap();
  let compareIndex = -1;
  let vwapIndex = -1;
  const root = document.querySelector<HTMLElement>("#chart-anchors")!;

  function bind(kind: AnchorKind) {
    const row = root.querySelector<HTMLElement>("#anchor-" + kind)!;
    row.querySelector("button")!.addEventListener("click", () => {
      delete anchors[kind];
      canvas.focus({ preventScroll: true });
      redraw();
    });
    return { row, label: row.querySelector("span")!, time: row.querySelector("time")!, value: row.querySelector("b")! };
  }
  const comparison = bind("compare");
  const price = comparison.row.querySelector("strong")!;
  const weighted = bind("vwap");

  function prepare(candles: readonly Candle[], interval: CandleInterval, formatTime: (time: number) => string, digits?: number) {
    compareIndex = anchorIndex(candles, interval, anchors.compare);
    vwapIndex = anchorIndex(candles, interval, anchors.vwap);
    vwap.update(candles, vwapIndex);
    root.hidden = compareIndex < 0 && vwapIndex < 0;
    comparison.row.hidden = compareIndex < 0;
    weighted.row.hidden = vwapIndex < 0;
    const stamp = (bar: Candle) => formatTime(bar.openTime).slice(0, /[dw]$/.test(interval) ? 10 : 16);
    if (compareIndex >= 0) {
      const bar = candles[compareIndex];
      comparison.label.textContent = bar.reference ? "参考基准" : "基准";
      comparison.time.textContent = stamp(bar);
      price.textContent = formatQuotePrice(bar.close, digits);
    }
    if (vwapIndex >= 0) weighted.time.textContent = stamp(candles[vwapIndex]);
    return vwapIndex < 0 ? undefined : vwap;
  }

  function inspect(candles: readonly Candle[], index: number | null, digits?: number) {
    if (compareIndex >= 0) {
      const base = candles[compareIndex];
      const bar = index === null ? undefined : candles[index];
      comparison.value.textContent = base ? compareCloses(base, bar, digits) : "—";
      const delta = bar && base ? bar.close - base.close : 0;
      comparison.value.dataset.direction = delta === 0 ? "flat" : delta > 0 ? "up" : "down";
    }
    if (vwapIndex >= 0) {
      weighted.value.textContent = index === null || index < vwapIndex ? "—"
        : vwap.missingVolume(index) ? "成交量缺失" : formatQuotePrice(vwap.valueAt(index), digits);
    }
  }

  function paint(ctx: CanvasRenderingContext2D, scale: ChartScale, viewport: CandleViewport, candles: readonly Candle[]) {
    if (root.hidden) return;
    const { plot } = scale;
    const { startIndex, endIndex } = candleViewportBounds(viewport, candles.length);
    const x = (i: number) => plot.left + (i + 0.5 - viewport.start) * plot.width / viewport.count;
    const y = (price: number) => priceToY(price, plot, scale);
    const dot = (i: number, price: number) => {
      if (i < startIndex || i >= endIndex || !Number.isFinite(price)) return;
      ctx.fillStyle = ctx.strokeStyle;
      ctx.beginPath();
      ctx.arc(x(i), y(price), 3.5, 0, Math.PI * 2);
      ctx.fill();
    };
    ctx.save();
    ctx.beginPath();
    ctx.rect(plot.left, plot.top, plot.width, plot.height);
    ctx.clip();
    // Only draw the comparison over candles of the same price history type.
    if (compareIndex >= 0) {
      const base = candles[compareIndex];
      let left = startIndex, right = endIndex;
      while (left < right && !!candles[left].reference !== !!base.reference) left++;
      while (right > left && !!candles[right - 1].reference !== !!base.reference) right--;
      if (right > left) {
        ctx.strokeStyle = getComputedStyle(comparison.row).color;
        ctx.lineWidth = 1.2;
        ctx.setLineDash([6, 4]);
        ctx.beginPath();
        ctx.moveTo(x(left - 0.5), y(base.close));
        ctx.lineTo(x(right - 0.5), y(base.close));
        ctx.stroke();
        dot(compareIndex, base.close);
      }
    }
    if (vwapIndex >= 0) {
      ctx.strokeStyle = getComputedStyle(weighted.row).color;
      ctx.lineWidth = 2;
      ctx.lineJoin = "round";
      ctx.setLineDash([]);
      ctx.beginPath();
      let started = false;
      for (let i = Math.max(startIndex - 1, vwapIndex); i < Math.min(candles.length, endIndex + 1); i++) {
        const value = vwap.valueAt(i);
        if (!Number.isFinite(value)) { started = false; continue; }
        if (started) ctx.lineTo(x(i), y(value));
        else ctx.moveTo(x(i), y(value));
        started = true;
      }
      ctx.stroke();
      dot(vwapIndex, vwap.valueAt(vwapIndex));
    }
    ctx.restore();
  }

  return {
    prepare, inspect, paint,
    set(kind: AnchorKind, time: number) { anchors[kind] = time; redraw(); },
    invalidate(from: number) { vwap.invalidate(from); },
    clear() { anchors = {}; live = undefined; },
    setReplay(active: boolean) {
      if (active && !live) { live = anchors; anchors = {}; }
      if (!active && live) { anchors = live; live = undefined; }
    },
  };
}

export interface SnapshotOptions {
  includeDrawings: boolean;
  includeLegend: boolean;
  replaying: boolean;
  caption: string;
  capturedAt?: string;
}

function paintLayers(ctx: CanvasRenderingContext2D, price: HTMLCanvasElement, candles: HTMLCanvasElement,
  drawings: HTMLCanvasElement | null, top: number): void {
  const { width, height } = candles;
  // Backing-store pixels stay aligned even at fractional display scaling.
  ctx.drawImage(candles, 0, top);
  if (drawings) ctx.drawImage(drawings, 0, top, width, height);
  ctx.drawImage(price, 0, top, width, height);
}

function paintHeader(ctx: CanvasRenderingContext2D, width: number, height: number, options: SnapshotOptions,
  style: CSSStyleDeclaration, reference: boolean): void {
  const read = (id: string) => document.getElementById(id)?.textContent?.trim();
  const feed = document.getElementById("feed-indicator");
  const status = options.replaying ? read("replay-time") : !feed?.hidden && feed?.getAttribute("aria-label");
  const zone = document.querySelector<HTMLSelectElement>("#chart-timezone")?.selectedOptions[0]?.textContent;
  const details = [status && status !== "实时行情" ? status : "",
    !options.replaying && options.capturedAt && "截取于 " + options.capturedAt, zone].filter(Boolean).join("  ·  ");
  const heading = [options.replaying && "回放", options.caption, reference && "含前复权参考价"].filter(Boolean).join("  ·  ");
  ctx.textBaseline = "middle";
  ctx.font = "12px " + style.fontFamily;
  const space = width - 20;
  const extra = ctx.measureText(details).width;
  const stacked = width < 500;
  if (details) {
    ctx.fillStyle = style.getPropertyValue("--chart-axis-text");
    ctx.fillText(details, stacked ? 10 : width - 10 - extra, stacked ? height - 14 : height / 2, space);
  }
  ctx.font = "600 14px " + style.fontFamily;
  ctx.fillStyle = style.getPropertyValue("--legend-ink");
  ctx.fillText(heading, 10, stacked ? 14 : height / 2, space - (details && !stacked ? extra + 16 : 0));
  ctx.fillStyle = style.getPropertyValue("--chart-border");
  ctx.fillRect(0, height - 1, width, 1);
}

/** Redraw only the chart's visible readouts. No HTML serialization or screen capture. */
function paintReadouts(ctx: CanvasRenderingContext2D, stage: HTMLElement, bounds: DOMRect, legend: boolean): void {
  const box = (el: HTMLElement) => {
    const { left, top, width, height } = el.getBoundingClientRect();
    return { x: left - bounds.left, y: top - bounds.top, width, height };
  };
  function fill(el: HTMLElement) {
    const { x, y, width, height } = box(el);
    ctx.fillStyle = getComputedStyle(el).backgroundColor;
    ctx.fillRect(x, y, width, height);
  }
  function labels(container: HTMLElement, selectors: string) {
    for (const el of container.querySelectorAll<HTMLElement>(selectors)) {
      const text = el.textContent?.trim();
      const { x, y, width, height } = box(el);
      if (!text || width <= 1 || height <= 1) continue;
      const style = getComputedStyle(el);
      if (style.visibility !== "visible") continue;
      ctx.font = style.fontWeight + " " + style.fontSize + " " + style.fontFamily;
      ctx.fillStyle = style.color;
      const left = parseFloat(style.paddingLeft) || 0;
      const right = parseFloat(style.paddingRight) || 0;
      ctx.fillText(text, x + left, y + (height - (parseFloat(style.paddingBottom) || 0)) / 2, width - left - right);
    }
  }
  function groups(selector: string, children?: string) {
    for (const el of stage.querySelectorAll<HTMLElement>(selector)) {
      if (!el.getBoundingClientRect().width) continue;
      fill(el);
      if (children) labels(el, children);
    }
  }
  groups("#current-price-marker", "#current-price-value, #current-price-status");
  groups("#history-start-marker", "#history-start-label");
  groups("#axis-currency, #reference-region span");
  labels(stage, "#axis-currency, #reference-region span");
  if (!legend) return;

  // The caption replaces the instrument row. Move OHLC to the start of that row.
  const values = stage.querySelector<HTMLElement>("#legend-values");
  if (values) {
    const { x, width } = box(values);
    if (width) {
      ctx.save();
      ctx.translate(9 - x, 0);
      fill(values);
      labels(values, "span > span, #legend-change");
      ctx.restore();
    }
  }
  groups("#legend-volume span, #price-guide-values span, .legend-time");
  labels(stage, "#legend-volume span, #price-guide-values span, .legend-time");
  groups("#chart-anchors > div", "span, time, strong, b");
  for (const el of stage.querySelectorAll<HTMLElement>('.indicator-legend[data-muted="false"]')) {
    if (!el.getBoundingClientRect().width) continue;
    ctx.save();
    // Respect the scroll position and horizontal clipping of long study lists.
    for (const row of [el, el.closest<HTMLElement>("#indicator-rows")]) {
      if (!row) continue;
      const { x, y, width, height } = box(row);
      ctx.beginPath();
      ctx.rect(x, y, width, height);
      ctx.clip();
    }
    fill(el);
    labels(el, ".indicator-label, .indicator-values span");
    ctx.restore();
  }
}

/** Take one synchronous copy of the already rendered, replay-aware chart. */
export function captureChartSnapshot(options: SnapshotOptions): HTMLCanvasElement | null {
  const stage = document.getElementById("chart-stage");
  if (!stage || !document.getElementById("chart-state")?.hidden || !options.caption.trim()) return null;
  const candles = stage.querySelector<HTMLCanvasElement>("#candle-canvas");
  const price = stage.querySelector<HTMLCanvasElement>("#current-price-canvas");
  const drawings = options.includeDrawings ? stage.querySelector<HTMLCanvasElement>("#drawing-canvas") : null;
  if (!candles?.width || !candles.height || !price?.width || !price.height) return null;
  const bounds = candles.getBoundingClientRect();
  if (bounds.width < 160 || bounds.height < 120) return null;
  const sx = candles.width / bounds.width, sy = candles.height / bounds.height;
  const top = Math.round((bounds.width < 500 ? 48 : 34) * sy);
  const image = document.createElement("canvas");
  image.width = candles.width;
  image.height = candles.height + top;
  const ctx = image.getContext("2d");
  if (!ctx) return null;
  const style = getComputedStyle(stage);
  ctx.fillStyle = style.backgroundColor;
  ctx.fillRect(0, 0, image.width, image.height);
  const region = stage.querySelector<HTMLElement>("#reference-region");
  const reference = region?.getBoundingClientRect();
  ctx.setTransform(sx, 0, 0, sy, 0, 0);
  paintHeader(ctx, bounds.width, top / sy, options, style, !!reference?.width);
  if (region && reference?.width) {
    ctx.fillStyle = getComputedStyle(region).backgroundColor;
    ctx.fillRect(reference.left - bounds.left, top / sy, reference.width, reference.height);
  }
  ctx.resetTransform();
  paintLayers(ctx, price, candles, drawings, top);
  ctx.setTransform(sx, 0, 0, sy, 0, top);
  paintReadouts(ctx, stage, bounds, options.includeLegend);
  return image;
}

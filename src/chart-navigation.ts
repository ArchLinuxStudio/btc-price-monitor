import { CANDLE_HISTORY_LIMIT, CandleHistoryError, candleIntervalDurationMs, type Candle, type CandleInterval } from "./candle-intervals.js";
import type { CandleHistoryPage } from "./candle-history.js";
import type { SavedChartView } from "./chart-view-preference.js";
import {
  DEFAULT_VISIBLE_CANDLES,
  MIN_VISIBLE_CANDLES,
  createCandleViewport,
  maximumCandleViewportCount,
  normalizeCandleViewport,
  plotSlotCapacity,
} from "./chart-viewport.js";
import type { CandleViewport } from "./chart-viewport.js";

const MAX_PAGES_PER_BATCH = 4;
const MIN_PREFETCH_BUFFER_CANDLES = 480;
const MAX_PREFETCH_BUFFER_CANDLES = 1_920;
const PREFETCH_DELAY_MS = 250;
const DEMAND_BATCH_INTERVAL_MS = 500;

function schedule(callback: () => void, delay: number): () => void {
  const timer = setTimeout(callback, delay);
  return () => clearTimeout(timer);
}

interface ChartNavigationOptions {
  /** Extra timeline slots per real candle when fitting the latest range. */
  readonly futureRatio?: number;
  readonly loadPage: (before: number, signal: AbortSignal) => Promise<CandleHistoryPage>;
  /** Prepending history shifts existing candle indices by the number of new bars. */
  readonly onChange: (indexShift: number, changedFrom?: number) => void;
  /** Only explicit navigation changes the shared live chart preference. */
  readonly onViewChange?: (view: SavedChartView | null) => void;
  readonly schedule?: (callback: () => void, delay: number) => () => void;
  readonly now?: () => number;
}

interface ZoomIntent {
  /** A continued search from an empty first page should open like any other series. */
  readonly initial?: boolean;
  /** A fractional index shifted on prepend, or the live edge during restoration. */
  position: number | null;
  readonly ratio: number;
  readonly count: number;
}

/** Prefer the containing real bar. In a gap, use the nearest actual open, earlier on ties. */
export function findCandleAt(candles: readonly Candle[], time: number, interval: CandleInterval): number {
  if (!candles.length || !Number.isFinite(time)) return -1;
  let lo = 0, hi = candles.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (candles[mid].openTime <= time) lo = mid + 1;
    else hi = mid;
  }
  if (!lo) return 0;
  const elapsed = time - candles[lo - 1].openTime;
  if (lo === candles.length || elapsed < candleIntervalDurationMs(interval)) return lo - 1;
  return elapsed <= candles[lo].openTime - time ? lo - 1 : lo;
}

/** Owns a loaded series and the user's viewport intent while older pages arrive. */
export class ChartNavigation {
  private candleData: Candle[];
  private desiredViewport: CandleViewport;
  private plotCapacity = Number.MAX_SAFE_INTEGER;
  private pendingZoom: ZoomIntent | null = null;
  private pendingDate: { time: number; interval: CandleInterval; restore?: SavedChartView } | null = null;
  private locatedOpen: number | null = null;
  private nextBefore: number;
  private historyComplete = false;
  private olderLoading = false;
  private demandPaused = false;
  private message = "";
  private cancelled = false;
  private revision = 0;
  private controller: AbortController | null = null;
  private prefetchEnabled = false;
  private prefetchPaused = false;
  private prefetchPages = 0;
  private cancelPrefetchTimer: (() => void) | null = null;
  private cancelDemandTimer: (() => void) | null = null;
  private blockedUntil = 0;
  private readonly options: ChartNavigationOptions;

  constructor(initialPage: CandleHistoryPage, options: ChartNavigationOptions) {
    this.options = options;
    this.candleData = initialPage.candles.slice();
    this.desiredViewport = this.fitLatest();
    this.nextBefore = initialPage.nextBefore;
    this.historyComplete = initialPage.historyComplete === true
      || (initialPage.historyComplete !== false && initialPage.nextBefore === 0);
    this.acceptRetryDelay(initialPage);
    this.updateBoundaryMessage();
  }

  get candles(): Candle[] {
    return this.candleData;
  }

  /** Keep the requested real candles, including sparse date presets with their own blank space. */
  fitLatest(range = createCandleViewport(this.candleData.length)): CandleViewport {
    const bars = this.candleData.length - range.start;
    const count = this.options.futureRatio && bars > 0
      ? Math.max(range.count, bars + Math.max(1, bars * this.options.futureRatio))
      : range.count;
    if (count <= this.plotCapacity) return { start: range.start, count };
    return {
      start: this.candleData.length - this.plotCapacity + this.futureSlots(this.plotCapacity),
      count: this.plotCapacity,
    };
  }

  private futureSlots(count: number): number {
    const ratio = this.options.futureRatio ?? 0;
    return ratio > 0 ? Math.min(count - 1, Math.max(1, count * ratio / (1 + ratio))) : 0;
  }

  /** An explicitly panned margin stays put when the next candle arrives. */
  private latestAnchor(view: CandleViewport): number | null {
    const margin = view.start + view.count - this.candleData.length;
    if (Math.abs(margin) < 1e-8) return 1;
    if (Math.abs(margin - this.futureSlots(view.count)) < 1e-8) return 1 - margin / view.count;
    return null;
  }

  /** Pan may include blank space; an unfinished larger zoom has separate intent. */
  get viewport(): CandleViewport {
    return normalizeCandleViewport(this.desiredViewport, this.candleData.length);
  }

  get loadingOlder(): boolean {
    return this.olderLoading || this.cancelDemandTimer !== null;
  }

  get canLoadOlder(): boolean {
    return !this.cancelled && !this.historyComplete
      && Number.isSafeInteger(this.nextBefore) && this.nextBefore > 0;
  }

  /** Limit the visible scale independently of how much history can be loaded. */
  get maximumViewportCount(): number {
    return this.canLoadOlder ? this.plotCapacity
      : Math.min(this.plotCapacity, maximumCandleViewportCount(this.candleData.length));
  }

  /** A narrower plot also retires excess zoom demand, even during an in-flight page. */
  setPlotWidth(width: number): void {
    if (this.cancelled || !Number.isFinite(width) || width <= 0) return;
    const limit = plotSlotCapacity(width);
    if (limit === this.plotCapacity) return;
    this.plotCapacity = limit;
    if (this.pendingZoom && this.pendingZoom.count > limit) {
      this.pendingZoom = { ...this.pendingZoom, count: limit };
      if (!this.candleData.length) return;
      this.updatePendingZoom(0);
    } else if (this.desiredViewport.count > limit) {
      this.desiredViewport = this.fitPlot(this.desiredViewport);
    } else {
      return;
    }
    this.publishIntent();
  }

  private fitPlot(view: CandleViewport): CandleViewport {
    const total = this.candleData.length;
    const current = normalizeCandleViewport(view, total);
    const count = this.plotCapacity;
    if (current.count <= count) return current;
    const ratio = this.latestAnchor(current) ?? 0.5;
    return normalizeCandleViewport({ start: current.start + (current.count - count) * ratio, count }, total);
  }

  /** A page edge alone never establishes the actual origin. */
  get historyStartReached(): boolean {
    return this.historyComplete && this.candleData.length > 0;
  }

  get historyMessage(): string {
    if (this.needsOlder && this.isCoolingDown) {
      return "数据源请求受限，已暂停历史加载；请稍后重试";
    }
    return this.message;
  }

  get needsOlder(): boolean {
    return this.canLoadOlder
      && (this.seekingDate || this.pendingZoom !== null || this.desiredViewport.start < -1e-8);
  }

  get seekingDate(): boolean {
    return this.pendingDate !== null;
  }

  get restoringView(): boolean {
    return !!this.pendingDate?.restore;
  }

  get locatedIndex(): number {
    return this.locatedOpen === null ? -1 : this.indexOfTime(this.locatedOpen);
  }

  restoreView(view: SavedChartView, interval: CandleInterval): void {
    if (this.cancelled || (!this.candleData.length && !this.canLoadOlder)) return;
    this.clearDate();
    this.pendingZoom = null;
    if (view.time === null) {
      this.pendingZoom = { position: null, ratio: view.ratio, count: Math.min(view.count, this.plotCapacity) };
      this.updatePendingZoom(0);
    } else {
      this.pendingDate = { time: view.time, interval, restore: view };
      this.resolveDate();
    }
    // An empty first page still requires explicit continuation.
    if (this.candleData.length) this.publishIntent();
  }

  seek(time: number, interval: CandleInterval): void {
    if (this.cancelled || !this.candleData.length || !Number.isFinite(time)) return;
    this.pendingDate = { time, interval };
    this.locatedOpen = null;
    this.pendingZoom = null;
    this.desiredViewport = this.viewport;
    this.options.onViewChange?.({ time, count: this.viewport.count, ratio: 0.5 });
    this.message = "";
    this.demandPaused = false;
    this.resolveDate();
    this.updateBoundaryMessage();
    this.options.onChange(0);
    this.continueDemand(false);
  }

  private resolveDate(): void {
    const target = this.pendingDate;
    if (!target) return;
    if (!this.candleData.length) {
      if (!this.canLoadOlder) this.pendingDate = null;
      return;
    }
    if (this.canLoadOlder && this.candleData[0].openTime > target.time) {
      // If a source pauses the search, show the closest loaded history at the requested scale.
      if (target.restore) {
        const count = Math.min(this.plotCapacity, this.candleData.length, target.restore.count);
        this.desiredViewport = normalizeCandleViewport({ start: 0, count }, this.candleData.length);
      }
      return;
    }
    const index = findCandleAt(this.candleData, target.time, target.interval);
    this.pendingDate = null;
    if (target.restore) {
      const { count, ratio } = target.restore;
      this.pendingZoom = { position: index + 0.5, ratio, count: Math.min(count, this.plotCapacity) };
      this.updatePendingZoom(0);
      return;
    }
    this.locatedOpen = this.candleData[index].openTime;
    const count = this.viewport.count;
    this.desiredViewport = normalizeCandleViewport({ start: index + 0.5 - count / 2, count }, this.candleData.length);
  }

  private clearDate(): void {
    this.locatedOpen = null;
    this.pendingDate = null;
  }

  /** Call after the owner has installed this instance and shown its first page. */
  startPrefetch(): void {
    if (this.cancelled) return;
    this.prefetchEnabled = true;
    this.schedulePrefetch();
  }

  zoom(scale: number, anchor?: number): void {
    if (this.cancelled || this.candleData.length === 0 || Number.isNaN(scale) || scale <= 0) return;
    // Only the requested count accumulates while loading. A moving pointer
    // always picks a new anchor from the scale that is actually on screen.
    const current = this.viewport;
    const baseCount = scale > 1 ? current.count : this.pendingZoom?.count ?? current.count;
    const requestedAnchor = anchor ?? this.latestAnchor(current) ?? 0.5;
    const ratio = Number.isNaN(requestedAnchor) ? 0.5 : Math.min(1, Math.max(0, requestedAnchor));
    const minimum = Math.min(MIN_VISIBLE_CANDLES, this.candleData.length);
    const maximum = this.maximumViewportCount;
    if (scale < 1 && baseCount >= maximum) return;
    const count = Math.min(maximum, Math.max(minimum, baseCount / scale));
    this.changeIntent({ position: current.start + current.count * ratio, ratio, count });
  }

  pan(delta: number): void {
    if (this.cancelled || this.candleData.length === 0 || Number.isNaN(delta) || delta === 0) return;
    if (delta === Number.POSITIVE_INFINITY) {
      const count = this.viewport.count;
      this.changeIntent({ start: this.candleData.length - count + this.futureSlots(count), count });
      return;
    }
    const current = this.viewport;
    this.changeIntent({ start: current.start + delta, count: current.count });
  }

  setViewport(viewport: CandleViewport): void {
    if (this.cancelled) return;
    this.changeIntent(viewport);
  }

  reset(): void {
    if (this.cancelled) return;
    this.options.onViewChange?.(null);
    this.clearDate();
    this.clearDemandTimer();
    this.pendingZoom = null;
    this.demandPaused = false;
    this.desiredViewport = this.fitLatest();
    this.message = "";
    this.updateBoundaryMessage();
    this.options.onChange(0);
    this.schedulePrefetch();
  }

  continueLoading(): void {
    this.continueDemand(true);
  }

  /** Applies an already reconciled same-source tail without changing the older cursor. */
  mergeRecentCandles(recent: readonly Candle[], followLatest = true): void {
    if (this.cancelled || recent.length === 0) return;
    const previousTotal = this.candleData.length;
    const latestTime = this.candleData.at(-1)?.openTime ?? Number.NEGATIVE_INFINITY;
    const byTime = new Map(recent.map((candle) => [candle.openTime, candle]));
    let changedFrom = previousTotal;
    const appended: Candle[] = [];
    // A live quote normally touches only the last candle. Avoid scanning and
    // copying the entire history on every tick, even for a deep historical view.
    for (const next of byTime.values()) {
      if (next.openTime > latestTime) {
        appended.push({ ...next });
        continue;
      }
      const index = next.openTime === latestTime ? previousTotal - 1 : this.indexOfTime(next.openTime);
      const current = this.candleData[index];
      // Recent repairs must not insert missing buckets behind the pagination cursor.
      if (!current || (next.open === current.open && next.high === current.high
        && next.low === current.low && next.close === current.close && next.volume === current.volume)) continue;
      this.candleData[index] = { ...next };
      changedFrom = Math.min(changedFrom, index);
    }
    if (changedFrom === previousTotal && appended.length === 0) return;

    const previous = this.viewport;
    const followsLatest = followLatest && this.pendingZoom === null && this.locatedOpen === null
      && this.latestAnchor(previous) !== null;
    for (const candle of appended.sort((a, b) => a.openTime - b.openTime)) this.candleData.push(candle);

    if (this.pendingZoom !== null) {
      this.updatePendingZoom(0);
    } else if (previousTotal === 0) {
      this.desiredViewport = this.fitLatest();
      this.resolveDate();
    } else if (appended.length && followsLatest && previous.start === 0 && previousTotal < MIN_VISIBLE_CANDLES) {
      // As a newly listed series grows, keep its first bars in view until the zoom floor is reached.
      this.desiredViewport = this.fitLatest(createCandleViewport(this.candleData.length, MIN_VISIBLE_CANDLES));
    } else {
      this.desiredViewport = normalizeCandleViewport(previous, this.candleData.length);
      if (followsLatest) {
        this.desiredViewport = {
          start: previous.start + appended.length,
          count: this.desiredViewport.count,
        };
      }
    }
    this.updateBoundaryMessage();
    this.options.onChange(0, changedFrom);
    if (!previousTotal && this.needsOlder) this.continueDemand(false);
    this.schedulePrefetch();
  }

  private indexOfTime(time: number): number {
    let low = 0, high = this.candleData.length - 1;
    while (low <= high) {
      const mid = Math.floor((low + high) / 2);
      const openTime = this.candleData[mid].openTime;
      if (openTime === time) return mid;
      if (openTime < time) low = mid + 1;
      else high = mid - 1;
    }
    return -1;
  }

  private continueDemand(explicit: boolean): void {
    if (this.cancelled || this.olderLoading) return;
    if (!this.candleData.length && this.canLoadOlder && !this.pendingZoom && !this.pendingDate) {
      this.pendingZoom = { initial: true, position: 0, ratio: 1, count: Math.min(DEFAULT_VISIBLE_CANDLES, this.plotCapacity) };
    }
    if (!this.needsOlder) {
      this.clearDemandTimer();
      this.demandPaused = false;
      this.schedulePrefetch();
      return;
    }
    this.clearPrefetchTimer();
    if (this.isCoolingDown) {
      this.clearDemandTimer();
      this.options.onChange(0);
      return;
    }
    if (this.demandPaused && !explicit) return;
    // A new gesture may update the queued range, but must not remove the
    // brief pause between healthy batches. Explicit continuation has priority.
    if (this.cancelDemandTimer !== null && !explicit) return;
    this.clearDemandTimer();
    this.demandPaused = false;
    void this.loadOlderBatch();
  }

  /** Invalidates even a fetch implementation that resolves after abort. */
  cancel(): void {
    this.clearDate();
    this.cancelled = true;
    this.revision += 1;
    this.clearPrefetchTimer();
    this.clearDemandTimer();
    this.controller?.abort();
    this.controller = null;
    this.olderLoading = false;
  }

  private changeIntent(requested: CandleViewport | ZoomIntent): void {
    const previous = this.viewport;
    const interrupted = this.seekingDate || !!this.pendingZoom;
    this.clearDate();
    if ("position" in requested) {
      this.pendingZoom = requested;
      this.updatePendingZoom(0);
    } else {
      this.pendingZoom = null;
      this.desiredViewport = this.fitPlot(requested);
    }
    const current = this.viewport;
    if (interrupted || current.start !== previous.start || current.count !== previous.count || this.pendingZoom) {
      this.rememberView(current);
    }
    this.publishIntent();
  }

  private rememberView(current: CandleViewport): void {
    if (!this.options.onViewChange || !current.count) return;
    const total = this.candleData.length;
    // Preserve the full requested zoom even if older pages haven't arrived yet.
    const pending = this.pendingZoom;
    const count = pending?.count ?? current.count;
    const start = pending
      ? Math.max(1 - count, Math.min(total - 1, (pending.position ?? total) - count * pending.ratio))
      : current.start;
    const edge = this.latestAnchor({ start, count });
    if (edge !== null) {
      this.options.onViewChange({ time: null, ratio: edge, count });
      return;
    }
    // Even when the center is blank, pin an actual open at its exact screen position.
    const index = Math.max(0, Math.min(total - 1, Math.floor(start + count / 2)));
    this.options.onViewChange({
      time: this.candleData[index].openTime, ratio: (index + 0.5 - start) / count, count,
    });
  }

  private publishIntent(): void {
    if (!this.needsOlder) {
      this.demandPaused = false;
      this.message = "";
    } else if (this.loadingOlder) {
      this.message = "正在加载更早 K 线…";
    } else if (!this.demandPaused) {
      this.message = "";
    }
    this.updateBoundaryMessage();
    this.options.onChange(0);
    this.continueDemand(false);
  }

  private updateBoundaryMessage(): void {
    if (this.historyStartReached) {
      this.message = "已到达历史起点";
    } else if (this.historyComplete && this.candleData.length === 0) {
      this.message = "该数据源暂无可查询的历史 K 线";
    } else if (this.nextBefore === 0) {
      this.message = "已到达查询时间边界，历史起点尚未确认";
    }
  }

  private updatePendingZoom(prepended: number): void {
    const pending = this.pendingZoom;
    if (!pending) return;
    if (pending.position !== null) pending.position += prepended;
    const total = this.candleData.length;
    // A short first page can already show more slots than bars because of the right margin.
    const available = this.canLoadOlder ? Math.max(total, this.desiredViewport.count) : this.maximumViewportCount;
    const count = Math.min(pending.count, available);
    // Project directly at the available scale. This also avoids subtracting
    // two enormous offscreen coordinates after a long sequence of wheel inputs.
    const start = (pending.position ?? total) - count * pending.ratio;
    this.desiredViewport = normalizeCandleViewport({ start, count }, total);
    if (count === pending.count || !this.canLoadOlder) {
      if (pending.initial) this.desiredViewport = this.fitLatest();
      this.pendingZoom = null;
    }
  }

  private get isCoolingDown(): boolean {
    return (this.options.now ?? Date.now)() < this.blockedUntil;
  }

  private acceptRetryDelay(page: CandleHistoryPage): void {
    if (page.olderRetryAfterMs === 60_000 || page.olderRetryAfterMs === 600_000) {
      this.blockedUntil = Math.max(this.blockedUntil,
        (this.options.now ?? Date.now)() + page.olderRetryAfterMs);
    }
  }

  private get needsPrefetch(): boolean {
    return this.prefetchEnabled && !this.prefetchPaused && this.canLoadOlder
      && this.candleData.length > 0 && !this.needsOlder && !this.isCoolingDown
      && this.viewport.start < this.prefetchBuffer;
  }

  private get prefetchBuffer(): number {
    return Math.min(MAX_PREFETCH_BUFFER_CANDLES,
      Math.max(MIN_PREFETCH_BUFFER_CANDLES, Math.ceil(this.viewport.count * 2)));
  }

  private clearDemandTimer(): void {
    this.cancelDemandTimer?.();
    this.cancelDemandTimer = null;
  }

  private scheduleDemandContinuation(delayMs: number): void {
    if (this.cancelled || !this.needsOlder || this.isCoolingDown) return;
    this.clearPrefetchTimer();
    this.cancelDemandTimer = (this.options.schedule ?? schedule)(() => {
      this.cancelDemandTimer = null;
      if (!this.cancelled && !this.olderLoading && !this.demandPaused
        && this.needsOlder && !this.isCoolingDown) void this.loadOlderBatch();
    }, delayMs);
  }

  private clearPrefetchTimer(): void {
    this.cancelPrefetchTimer?.();
    this.cancelPrefetchTimer = null;
  }

  private schedulePrefetch(delayMs = PREFETCH_DELAY_MS): void {
    if (!this.needsOlder) this.clearDemandTimer();
    if (this.viewport.start >= this.prefetchBuffer) this.prefetchPages = 0;
    if (!this.needsPrefetch) {
      this.clearPrefetchTimer();
      return;
    }
    if (this.olderLoading || this.cancelPrefetchTimer !== null) return;
    this.cancelPrefetchTimer = (this.options.schedule ?? schedule)(() => {
      this.cancelPrefetchTimer = null;
      if (this.needsPrefetch && !this.olderLoading) void this.loadOlderBatch(true);
    }, delayMs);
  }

  private prependPage(page: CandleHistoryPage): number {
    const earliest = this.candleData[0]?.openTime ?? Number.POSITIVE_INFINITY;
    const unique = new Map<number, Candle>();
    for (const candle of page.candles) {
      if (candle.openTime < earliest) unique.set(candle.openTime, candle);
    }
    const older = [...unique.values()].sort((a, b) => a.openTime - b.openTime);
    if (older.length === 0) return 0;
    this.candleData = older.concat(this.candleData);
    this.desiredViewport = {
      start: this.desiredViewport.start + older.length,
      count: this.desiredViewport.count,
    };
    return older.length;
  }

  private async loadOlderBatch(prefetch = false): Promise<void> {
    const revision = this.revision;
    const controller = new AbortController();
    this.controller = controller;
    this.olderLoading = true;
    this.message = this.needsOlder ? "正在加载更早 K 线…" : "";
    this.options.onChange(0);
    let densePages = 0;
    let networkPages = 0;
    const now = this.options.now ?? Date.now;
    const startedAt = now();
    let continueDenseDemand = false;

    try {
      for (let pageNumber = 0; pageNumber < MAX_PAGES_PER_BATCH; pageNumber += 1) {
        if (this.isCoolingDown) break;
        if (!this.needsOlder && !(prefetch && pageNumber === 0 && this.needsPrefetch)) break;
        const startedForDemand = this.needsOlder;
        const before = this.nextBefore;
        const page = await this.options.loadPage(before, controller.signal);
        if (this.cancelled || revision !== this.revision || controller.signal.aborted) return;
        if (!page.fromCache) networkPages++;
        if (!Number.isSafeInteger(page.nextBefore) || page.nextBefore < 0
          || page.nextBefore > before || (page.nextBefore === before && page.historyComplete !== true)) {
          this.prefetchPaused = true;
          this.message = this.needsOlder ? "数据源未返回更早的时间范围，可重试加载" : "";
          break;
        }
        const satisfiedDemand = startedForDemand || this.needsOlder;
        this.nextBefore = page.nextBefore;
        this.acceptRetryDelay(page);
        this.historyComplete = page.historyComplete === true
          || (page.historyComplete !== false && page.nextBefore === 0);
        const prepended = this.prependPage(page);
        // Even an empty final page can resolve a pending zoom at the real boundary.
        this.updatePendingZoom(prepended);
        this.resolveDate();
        const densePage = page.nextBefore < before && (page.fromCache
          ? prepended > 0 : prepended >= (page.capacity ?? CANDLE_HISTORY_LIMIT));
        if (densePage) densePages += 1;
        if (prepended === 0) {
          this.prefetchPaused = true;
        } else if (satisfiedDemand) {
          this.prefetchPaused = false;
          this.prefetchPages = 0;
        } else if (!densePage) {
          this.prefetchPages += 1;
          if (this.prefetchPages >= MAX_PAGES_PER_BATCH && this.viewport.start < this.prefetchBuffer) {
            this.prefetchPaused = true;
          }
        }
        if (this.needsOlder) this.message = "正在加载更早 K 线…";
        if (!this.canLoadOlder) this.desiredViewport = this.viewport;
        this.updateBoundaryMessage();
        this.options.onChange(prepended);
      }
      continueDenseDemand = densePages === MAX_PAGES_PER_BATCH && this.needsOlder && !this.isCoolingDown;
      if (this.needsOlder && !continueDenseDemand && this.message === "正在加载更早 K 线…") {
        this.message = "尚未确认历史起点，可继续查询";
      } else if (!this.needsOlder && this.message === "正在加载更早 K 线…") {
        this.message = "";
      }
    } catch (error) {
      if (this.cancelled || revision !== this.revision || controller.signal.aborted) return;
      this.prefetchPaused = true;
      if (error instanceof CandleHistoryError && (error.status === 429 || error.status === 403)) {
        this.blockedUntil = (this.options.now ?? Date.now)() + (error.status === 403 ? 600_000 : 60_000);
      }
      if (!this.needsOlder) {
        this.message = "";
        this.updateBoundaryMessage();
      } else if (error instanceof CandleHistoryError && error.code === "invalid-time") {
        this.nextBefore = Number.NaN;
        this.clearDate();
        this.pendingZoom = null;
        this.desiredViewport = this.viewport;
        this.message = "历史查询时间无效，已暂停加载";
      } else {
        this.message = "更早 K 线加载失败，已保留当前图表；可重试";
      }
    } finally {
      if (!this.cancelled && revision === this.revision) {
        this.controller = null;
        this.olderLoading = false;
        // Only four fully productive pages may continue automatically. Sparse
        // scans and failures remain paused even while a held drag keeps moving.
        this.demandPaused = this.needsOlder && !continueDenseDemand;
        // Count time already spent waiting for the exchange. A fully local
        // batch only yields to the event loop before reading the next range.
        const elapsed = Math.max(0, now() - startedAt);
        const remaining = (interval: number) => networkPages ? Math.max(0, interval - elapsed) : 0;
        if (continueDenseDemand) this.scheduleDemandContinuation(remaining(DEMAND_BATCH_INTERVAL_MS));
        this.options.onChange(0);
        this.schedulePrefetch(remaining(PREFETCH_DELAY_MS));
      }
    }
  }
}

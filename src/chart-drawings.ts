import type { Candle } from "./candle-history.js";
import { projectChartCrosshair } from "./chart-crosshair.js";
import { priceToY } from "./chart-price-scale.js";
import type { ChartPlot, ChartPoint, ChartPriceRange } from "./chart-crosshair.js";
import type { CandleViewport } from "./chart-viewport.js";
import type { MarketSource } from "./price-feed.js";
import { formatPriceDifference } from "./price-format.js";

const anchorCounts = {
  trend: 2, horizontal: 1, vertical: 1, rectangle: 2, fibonacci: 2,
  "horizontal-ray": 1, ray: 2, extended: 2, channel: 3, range: 2, text: 1,
} as const;

export type DrawingTool = keyof typeof anchorCounts;

export function drawingAnchorCount(tool: DrawingTool): 1 | 2 | 3 {
  return anchorCounts[tool];
}

export interface DrawingAnchor {
  readonly time: number;
  readonly price: number;
}

export interface ChartDrawing {
  readonly tool: DrawingTool;
  readonly start: DrawingAnchor;
  readonly end?: DrawingAnchor;
  readonly third?: DrawingAnchor;
  readonly text?: string;
}

export const DRAWING_TEXT_LIMIT = 500;

/** Keep Unicode code points intact and use LF for every line break. */
export function normalizeDrawingText(value: string): string {
  const clean = value.replace(/\r\n?|\u2028|\u2029/g, "\n").replace(/\t/g, " ")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\ud800-\udfff]/gu, "").trim();
  return Array.from(clean).slice(0, DRAWING_TEXT_LIMIT).join("").trimEnd();
}

export interface DrawingView extends ChartPriceRange {
  readonly quoteDigits?: number;
  readonly plot: ChartPlot;
  readonly viewport: CandleViewport;
  /** Exchange candles in ascending open-time order. */
  readonly candles: readonly Pick<Candle, "openTime">[];
  readonly intervalMs: number;
}

export interface DrawingSegment {
  readonly start: ChartPoint;
  readonly end: ChartPoint;
  readonly label?: string;
  readonly dashed?: boolean;
}

/** Snap to observed candle opens, then to the selected interval in the future margin. */
export function drawingAnchorAt(point: ChartPoint, view: DrawingView): DrawingAnchor | null {
  const hit = projectChartCrosshair(point, view.plot, view.viewport, view.candles.length, view);
  if (!hit) return null;
  const index = hit.index ?? hit.rightMarginIndex;
  if (index === undefined) return null;
  const anchor = { time: slotOpen(index, view), price: hit.price };
  return isAnchor(anchor) ? anchor : null;
}

function candleSlot(time: number, { candles, intervalMs }: DrawingView): number {
  if (candles.length === 0 || !Number.isFinite(intervalMs) || intervalMs <= 0) return NaN;
  let lo = 0;
  let hi = candles.length;
  while (lo < hi) {
    const mid = Math.floor((lo + hi) / 2);
    if (candles[mid].openTime <= time) lo = mid + 1;
    else hi = mid;
  }
  if (lo === 0) return Math.floor((time - candles[0].openTime) / intervalMs);
  const index = lo - 1;
  const open = candles[index].openTime;
  const bucketsSinceOpen = Math.floor((time - open) / intervalMs);
  // A finer-period anchor belongs on its containing bar in a coarser chart.
  if (bucketsSinceOpen === 0) return index;
  if (lo === candles.length) return index + bucketsSinceOpen;
  // The chart compresses trading gaps to one slot. Retain the relative time
  // within that gap for an existing anchor, without manufacturing a candle.
  return index + (time - open) / (candles[lo].openTime - open);
}

export function projectDrawingAnchor(anchor: DrawingAnchor, view: DrawingView): ChartPoint {
  const { plot, viewport } = view;
  return {
    x: plot.left + ((candleSlot(anchor.time, view) + 0.5 - viewport.start) / viewport.count) * plot.width,
    y: priceToY(anchor.price, plot, view),
  };
}

// Beyond the cache, use the same nominal slots as projectDrawingAnchor.
function slotOpen(index: number, { candles, intervalMs }: DrawingView): number {
  const nearest = Math.max(0, Math.min(index, candles.length - 1));
  return candles[nearest].openTime + (index - nearest) * intervalMs;
}

function shiftDrawingTime(time: number, bars: number, view: DrawingView): number {
  if (bars === 0) return time;
  const position = candleSlot(time, view);
  const index = Math.floor(position);
  const target = index + bars;
  const open = slotOpen(target, view);
  if (Number.isInteger(position)) {
    // Preserve a finer-period anchor's offset within its displayed candle.
    return open + (time - slotOpen(index, view));
  }
  // An existing anchor in a compressed gap keeps its relative position in
  // the destination interval. It may now fall within an observed candle.
  return open + Math.round((position - index) * (slotOpen(target + 1, view) - open));
}

/** Translate by observed chart columns so a session gap cannot stretch a drawing. */
export function translateDrawing(
  drawing: ChartDrawing, from: DrawingAnchor, to: DrawingAnchor, view: DrawingView,
): ChartDrawing | null {
  const bars = candleSlot(to.time, view) - candleSlot(from.time, view);
  if (!Number.isSafeInteger(bars)) return null;
  const move = (anchor: DrawingAnchor): DrawingAnchor => ({
    time: shiftDrawingTime(anchor.time, bars, view),
    price: view.mode === "log"
      ? anchor.price * (to.price / from.price)
      : anchor.price + (to.price - from.price),
  });
  const translated: ChartDrawing = {
    ...drawing,
    start: move(drawing.start),
    ...(drawing.end && { end: move(drawing.end) }),
    ...(drawing.third && { third: move(drawing.third) }),
  };
  return isDrawing(translated) ? translated : null;
}

// Clip each segment parametrically to the plot, keeping the slope even when
// both stored endpoints are outside the viewport and history is incomplete.
function clipSegment(start: ChartPoint, end: ChartPoint, plot: ChartPlot, enter = 0, leave = 1): DrawingSegment | null {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  if (![start.x, start.y, dx, dy].every(Number.isFinite)) return null;
  if (dx === 0 && dy === 0 && (!Number.isFinite(enter) || !Number.isFinite(leave))) return null;
  for (const [position, delta, min, max] of [
    [start.x, dx, plot.left, plot.left + plot.width],
    [start.y, dy, plot.top, plot.top + plot.height],
  ]) {
    if (delta === 0) {
      if (position < min || position > max) return null;
    } else {
      const first = (min - position) / delta;
      const second = (max - position) / delta;
      enter = Math.max(enter, Math.min(first, second));
      leave = Math.min(leave, Math.max(first, second));
      if (enter > leave) return null;
    }
  }
  return {
    start: { x: start.x + enter * dx, y: start.y + enter * dy },
    end: { x: start.x + leave * dx, y: start.y + leave * dy },
  };
}

/** Both parallel boundaries cover all three handles, including a width handle beyond the baseline. */
export function channelCorners(drawing: ChartDrawing, view: DrawingView): ChartPoint[] {
  if (drawing.tool !== "channel" || !drawing.end || !drawing.third) return [];
  const a = projectDrawingAnchor(drawing.start, view);
  const b = projectDrawingAnchor(drawing.end, view);
  const c = projectDrawingAnchor(drawing.third, view);
  if (![a.y, b.y, c.y].every(Number.isFinite)) return [];
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (dx === 0 && dy === 0 && drawing.start.time !== drawing.end.time) {
    // Two equal-price anchors can project onto a single coarser candle.
    const left = Math.min(a.x, c.x);
    const right = Math.max(a.x, c.x);
    return [{ x: left, y: a.y }, { x: right, y: a.y }, { x: right, y: c.y }, { x: left, y: c.y }];
  }
  if (dx === 0) {
    if (dy === 0) return [];
    const top = Math.min(a.y, b.y, c.y);
    const bottom = Math.max(a.y, b.y, c.y);
    return [{ x: a.x, y: top }, { x: a.x, y: bottom }, { x: c.x, y: bottom }, { x: c.x, y: top }];
  }
  const left = Math.min(a.x, b.x, c.x);
  const right = Math.max(a.x, b.x, c.x);
  const yAt = (x: number) => a.y + dy * ((x - a.x) / dx);
  const offset = c.y - yAt(c.x);
  const leftY = yAt(left);
  const rightY = yAt(right);
  return [{ x: left, y: leftY }, { x: right, y: rightY },
    { x: right, y: rightY + offset }, { x: left, y: leftY + offset }];
}

function elapsedTime(milliseconds: number): string {
  const minutes = Math.floor(milliseconds / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor(minutes % 1440 / 60);
  const parts: string[] = [];
  if (days) parts.push(`${days}天`);
  if (hours) parts.push(`${hours}小时`);
  if (minutes % 60 || !parts.length) parts.push(`${minutes % 60}分`);
  return parts.join(" ");
}

function loadedBarIndex(time: number, view: DrawingView): number | null {
  const index = candleSlot(time, view);
  // A sub-period anchor may be inside its larger candle. A market gap, or
  // an extrapolated slot outside the cache, has no observed bar to count.
  return Number.isInteger(index) && index >= 0 && index < view.candles.length ? index : null;
}

export function drawingRangeLabel(drawing: ChartDrawing, view: DrawingView): string[] {
  if (drawing.tool !== "range" || !drawing.end) return [];
  const { start, end } = drawing;
  const delta = end.price - start.price;
  const sign = delta < 0 ? "−" : delta > 0 ? "+" : "";
  const amount = sign + formatPriceDifference(delta, view.quoteDigits);
  const percent = Math.abs(delta / start.price) * 100;
  const change = start.price > 0 && Number.isFinite(percent) ? `（${sign}${percent.toFixed(2)}%）` : "";
  const from = loadedBarIndex(start.time, view);
  const to = loadedBarIndex(end.time, view);
  const bars = from !== null && to !== null ? ` · ${Math.abs(to - from)} 根` : "";
  return [`价差 ${amount}${change}`, `${elapsedTime(Math.abs(end.time - start.time))}${bars}`];
}

export function drawingSegments(drawing: ChartDrawing, view: DrawingView): DrawingSegment[] {
  const { plot } = view;
  const a = projectDrawingAnchor(drawing.start, view);
  const result: DrawingSegment[] = [];
  function add(start: ChartPoint, end: ChartPoint, label?: string): void {
    const line = clipSegment(start, end, plot);
    if (line) result.push(label ? { ...line, label } : line);
  }
  if (drawing.tool === "horizontal") {
    add({ x: plot.left, y: a.y }, { x: plot.left + plot.width, y: a.y });
  } else if (drawing.tool === "horizontal-ray") {
    if (a.x <= plot.left + plot.width) add(a, { x: plot.left + plot.width, y: a.y });
  } else if (drawing.tool === "vertical") {
    add({ x: a.x, y: plot.top }, { x: a.x, y: plot.top + plot.height });
  } else if (drawing.end) {
    const b = projectDrawingAnchor(drawing.end, view);
    if (drawing.tool === "trend") {
      add(a, b);
    } else if (drawing.tool === "ray" || drawing.tool === "extended") {
      const direction = a.x === b.x && a.y === b.y && drawing.start.time !== drawing.end.time
        ? { x: a.x + Math.sign(drawing.end.time - drawing.start.time), y: a.y } : b;
      const line = clipSegment(a, direction, plot, drawing.tool === "ray" ? 0 : -Infinity, Infinity);
      if (line) result.push(line);
    } else if (drawing.tool === "channel") {
      const corners = channelCorners(drawing, view);
      if (!corners.length) {
        add(a, b);
      } else {
        const [first, second, oppositeSecond, oppositeFirst] = corners;
        const midpoint = (p: ChartPoint, q: ChartPoint) => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });
        add(first, second);
        add(oppositeFirst, oppositeSecond);
        const center = clipSegment(midpoint(first, oppositeFirst), midpoint(second, oppositeSecond), plot);
        if (center) result.push({ ...center, dashed: true });
      }
    } else if (drawing.tool === "rectangle" || drawing.tool === "range") {
      const topRight = { x: b.x, y: a.y };
      const bottomLeft = { x: a.x, y: b.y };
      add(a, topRight);
      add(topRight, b);
      add(b, bottomLeft);
      add(bottomLeft, a);
    } else {
      const left = Math.min(a.x, b.x);
      const right = Math.max(a.x, b.x);
      for (const percentage of [0, 23.6, 38.2, 50, 61.8, 78.6, 100]) {
        const price = drawing.end.price + (drawing.start.price - drawing.end.price) * (percentage / 100);
        const y = priceToY(price, plot, view);
        add({ x: left, y }, { x: right, y }, `${percentage}%`);
      }
    }
  }
  return result;
}

type DrawingStorage = Pick<Storage, "getItem" | "setItem">;
interface DrawingEntry {
  drawings: readonly ChartDrawing[];
  updatedAt: number;
  /** Last snapshot seen in storage, undefined for an unreadable/unsupported document. */
  baseline?: string | null;
  persistent: boolean;
  dirty: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isAnchor(value: unknown): value is DrawingAnchor {
  return isRecord(value) && Object.keys(value).every(key => key === "time" || key === "price")
    && typeof value.time === "number" && Number.isSafeInteger(value.time)
    && value.time >= 0 && value.time <= 8.64e15 && typeof value.price === "number"
    && Number.isFinite(value.price) && value.price >= 0;
}

export function isDrawing(value: unknown): value is ChartDrawing {
  if (!isRecord(value) || !isAnchor(value.start)) return false;
  if (value.tool === "text") {
    return Object.keys(value).every(key => key === "tool" || key === "start" || key === "text")
      && typeof value.text === "string" && value.text.length > 0 && value.text.length <= DRAWING_TEXT_LIMIT * 2
      && value.text === normalizeDrawingText(value.text);
  }
  if (!Object.keys(value).every(key => key === "tool" || key === "start" || key === "end" || key === "third")) return false;
  if (typeof value.tool !== "string" || !Object.prototype.hasOwnProperty.call(anchorCounts, value.tool)) return false;
  const count = drawingAnchorCount(value.tool as DrawingTool);
  return (count >= 2 ? isAnchor(value.end) : value.end === undefined)
    && (count === 3 ? isAnchor(value.third) : value.third === undefined);
}

export const DRAWING_STORAGE_PREFIX = "crypto-top.chart-drawings.v1.";
/** Only the chart writes the edit receipt. Only the sync worker acknowledges it. */
export const DRAWING_JOURNAL_REPO = "crypto-top.chart-sync.journal-repo.v1";
export const DRAWING_JOURNAL_PREFIX = "crypto-top.chart-sync.edit.v1.";
export function drawingJournalPrefix(repoId: string): string {
  return DRAWING_JOURNAL_PREFIX + repoId + ".";
}
function drawingChangeId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, b => b.toString(16).padStart(2, "0")).join("");
  return [hex.slice(0,8), hex.slice(8,12), hex.slice(12,16), hex.slice(16,20), hex.slice(20)].join("-");
}

export function drawingStorageKey(productId: string, source: MarketSource): string {
  return DRAWING_STORAGE_PREFIX + JSON.stringify([source, productId]);
}

export function isDrawingTimestamp(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value >= 0 && value <= 8.64e15;
}

/** Zero is reserved for drawings saved before edits carried timestamps. */
function drawingDocumentTime(value: unknown): number | null {
  if (!isRecord(value) || !Array.isArray(value.drawings)) return null;
  const fields = Object.keys(value).length;
  if (value.version === 1 && fields === 2) return 0;
  return value.version === 2 && fields === 3 && isDrawingTimestamp(value.updatedAt) ? value.updatedAt : null;
}

export function drawingDocument(drawings: readonly ChartDrawing[], updatedAt: number): string {
  return JSON.stringify({ version: 2, drawings, updatedAt });
}

function editJournal(storage: DrawingStorage, key: string): string | null {
  const repoId = storage.getItem(DRAWING_JOURNAL_REPO);
  return repoId && /^[1-9][0-9]{0,19}$/.test(repoId) ? drawingJournalPrefix(repoId) + key : null;
}

interface DrawingSnapshot {
  drawings: readonly ChartDrawing[];
  updatedAt: number;
}

export function readDrawingSnapshot(raw: string): DrawingSnapshot | null {
  const doc: unknown = JSON.parse(raw);
  const updatedAt = drawingDocumentTime(doc);
  if (updatedAt === null || !isRecord(doc) || !Array.isArray(doc.drawings) || !doc.drawings.every(isDrawing)) return null;
  return { updatedAt, drawings: doc.drawings };
}

/** Keep the chart and sync worker on the same winner even for simultaneous edits. */
export function isLaterDrawing(candidate: DrawingSnapshot, current: DrawingSnapshot): boolean {
  if (candidate.updatedAt !== current.updatedAt) return candidate.updatedAt > current.updatedAt;
  if (!candidate.updatedAt) return false;
  if (!candidate.drawings.length || !current.drawings.length) return current.drawings.length > 0;
  // Canonical property order makes an exact millisecond tie independent of upload order.
  const fields = ["tool", "start", "end", "third", "text", "time", "price"];
  return JSON.stringify(candidate.drawings, fields) > JSON.stringify(current.drawings, fields);
}

// A sibling WebView can finish writing its download just after our edit.
// Keep using the newer, unacknowledged edit while offline, even after a restart.
function latestDrawingRaw(storage: DrawingStorage, key: string): string | null {
  const raw = storage.getItem(key);
  const journal = editJournal(storage, key);
  if (!journal) return raw;
  try {
    const pending = storage.getItem(journal);
    if (!pending) return raw;
    const edit: unknown = JSON.parse(pending);
    if (!isRecord(edit) || typeof edit.id !== "string" || typeof edit.after !== "string"
      || edit.after === raw || storage.getItem(journal + ".ack") === edit.id) return raw;
    const current = raw === null ? { drawings: [], updatedAt: 0 } : readDrawingSnapshot(raw);
    const next = readDrawingSnapshot(edit.after);
    if (current && next && isLaterDrawing(next, current)) return edit.after;
  } catch { /* An unreadable receipt must not hide the saved chart. */ }
  return raw;
}

/** One reusable chart window owns these documents. Commit only completed edits. */
export class DrawingStore {
  private readonly storage: () => DrawingStorage;
  private readonly entries = new Map<string, DrawingEntry>();

  constructor(storage: () => DrawingStorage = () => globalThis.localStorage) {
    this.storage = storage;
  }

  private entry(key: string): DrawingEntry {
    const cached = this.entries.get(key);
    if (cached) return cached;
    const entry: DrawingEntry = { drawings: [], updatedAt: 0, persistent: false, dirty: false };
    try {
      const raw = latestDrawingRaw(this.storage(), key);
      if (raw === null) {
        entry.baseline = null;
        entry.persistent = true;
      } else {
        const document: unknown = JSON.parse(raw);
        if (isRecord(document) && (document.version === 1 || document.version === 2) && Array.isArray(document.drawings)) {
          entry.drawings = document.drawings.filter(isDrawing);
          const updatedAt = drawingDocumentTime(document);
          if (updatedAt !== null && entry.drawings.length === document.drawings.length) {
            entry.updatedAt = updatedAt;
            entry.baseline = raw;
            entry.persistent = true;
          }
        }
      }
    } catch {
      // Keep malformed bytes, newer documents and blocked storage intact.
    }
    this.entries.set(key, entry);
    return entry;
  }

  read(productId: string, source: MarketSource): readonly ChartDrawing[] {
    return this.entry(drawingStorageKey(productId, source)).drawings;
  }

  /** Reload a synchronized market without discarding session-only edits after a failed write. */
  refresh(productId: string, source: MarketSource): readonly ChartDrawing[] {
    const key = drawingStorageKey(productId, source);
    const entry = this.entries.get(key);
    if (entry && !entry.dirty) {
      try {
        if (latestDrawingRaw(this.storage(), key) !== entry.baseline) this.entries.delete(key);
      } catch { /* Retain the last readable document. */ }
    }
    return this.entry(key).drawings;
  }

  canPersist(productId: string, source: MarketSource): boolean {
    return this.entry(drawingStorageKey(productId, source)).persistent;
  }

  write(productId: string, source: MarketSource, drawings: readonly ChartDrawing[]): boolean {
    if (!drawings.every(isDrawing)) return false;
    const key = drawingStorageKey(productId, source);
    const entry = this.entry(key);
    entry.drawings = drawings.slice();
    entry.persistent = false;
    entry.dirty = true;
    try {
      const storage = this.storage();
      if (entry.baseline === undefined) return false;
      const journal = editJournal(storage, key);
      const current = storage.getItem(key);
      if (current !== entry.baseline && !journal) return false;
      // Stamp the edit here, including offline edits and deletion of the last line.
      // Consecutive edits in the same clock tick must remain ordered.
      const updatedAt = Math.max(Date.now(), entry.updatedAt + 1);
      if (!isDrawingTimestamp(updatedAt)) return false;
      const concurrent = current !== null && current !== entry.baseline;
      const incoming = concurrent ? readDrawingSnapshot(current) : null;
      if (concurrent && !incoming) return false;
      const raw = drawingDocument(entry.drawings, updatedAt);
      // Sibling WebViews can write the primary key concurrently. The chart's
      // receipt records what it edited even if a simultaneous download wins.
      if (journal) {
        try {
          storage.setItem(journal, JSON.stringify({ id: drawingChangeId(), after: raw }));
        } catch {
          // A full sync journal must not prevent the normal local-only save.
          // Let the worker reconcile an earlier receipt if one still exists.
          if (current !== entry.baseline) return false;
        }
      }
      if (!incoming || isLaterDrawing({ drawings, updatedAt }, incoming)) storage.setItem(key, raw);
      entry.updatedAt = updatedAt;
      entry.baseline = raw;
      entry.persistent = true;
      entry.dirty = false;
    } catch {
      // A quota failure can be retried on the next edit (including deletion).
    }
    return entry.persistent;
  }
}

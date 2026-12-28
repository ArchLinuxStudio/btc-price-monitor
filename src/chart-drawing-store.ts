import type { MarketSource } from "./price-feed-types.js";
import { isDrawing, isRecord, type ChartDrawing } from "./chart-drawing-model.js";

type DrawingStorage = Pick<Storage, "getItem" | "setItem">;
interface DrawingEntry {
  drawings: readonly ChartDrawing[];
  updatedAt: number;
  /** Last snapshot seen in storage, undefined for an unreadable/unsupported document. */
  baseline?: string | null;
  persistent: boolean;
  dirty: boolean;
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
  const fields = ["tool", "start", "end", "third", "fourth", "points", "text", "locked", "time", "price"];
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

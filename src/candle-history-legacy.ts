import type { StoredHistoryRange } from "./candle-history-store.js";
import { validStoredRange } from "./candle-history-validation.js";

export type HistoryKey = [string, number];

interface HistoryBatch {
  ranges: StoredHistoryRange[];
  after: HistoryKey | null;
  complete: boolean;
}

export interface LegacyHistory {
  read(series: string, before: number): Promise<StoredHistoryRange | undefined>;
  batch(after: HistoryKey | null): Promise<HistoryBatch>;
}

const BATCH_SIZE = 4;
const STORE = "ranges";
const encoder = new TextEncoder();

// IndexedDB v1 stored OKX swap contracts. The exchange must supply the base
// quantities again because the contract size can change within a candle.
function hasLegacyContracts(series: string): boolean {
  let key: unknown;
  try { key = JSON.parse(series); } catch { return false; }
  return Array.isArray(key) && key[0] === "okx" && typeof key[1] === "string" && key[1].endsWith("-USDT-SWAP");
}

function checkpointKey(key: IDBValidKey): key is HistoryKey {
  return Array.isArray(key) && key.length === 2
    && typeof key[0] === "string" && key[0].length <= 512
    // The native checkpoint stores UTF-8. Unpaired UTF-16 surrogates cannot round-trip.
    && !/[\uD800-\uDFFF]/u.test(key[0]) && encoder.encode(key[0]).length <= 512
    && Number.isSafeInteger(key[1]);
}

function decodeRange(key: HistoryKey, value: unknown): StoredHistoryRange | undefined {
  const now = Date.now();
  if (!validStoredRange(value, now) || value.before > now || value.series !== key[0] || value.before !== key[1]) return;
  // Only send the original history fields across IPC, even if the stored object has extra data.
  const { series, before, nextBefore, savedAt } = value;
  const candles: StoredHistoryRange["candles"] = [];
  for (const { openTime, open, high, low, close, volume } of value.candles) {
    const candle = { openTime, open, high, low, close };
    candles.push(volume === undefined ? candle : { ...candle, volume });
  }
  return { series, before, nextBefore, savedAt, candles };
}

type Scan = { after: HistoryKey | null } | { series: string; before: number };

function scan(query: Scan): Promise<HistoryBatch> {
  const lookup = "series" in query;
  const page: HistoryBatch = { ranges: [], after: lookup ? null : query.after, complete: false };
  return new Promise((resolve, reject) => {
    // Opening a nonexistent IndexedDB normally creates it. Abort that upgrade so
    // a fresh installation leaves no legacy database behind.
    const open = indexedDB.open("crypto-top.candle-history", 1);
    let absent = false;
    let finished = false;
    let db: IDBDatabase | undefined;
    let tx: IDBTransaction | undefined;
    const timer = setTimeout(() => {
      finish(new Error("Legacy history lookup timed out"));
      try { tx?.abort(); } catch { /* Already committing. */ }
    }, lookup ? 100 : 5_000);

    function finish(error?: unknown): void {
      if (finished) return;
      finished = true;
      clearTimeout(timer);
      db?.close();
      if (error !== undefined) reject(error);
      else resolve(page);
    }

    open.onblocked = () => finish(new Error("Legacy history database is blocked"));
    open.onupgradeneeded = event => {
      open.transaction!.abort();
      absent = event.oldVersion === 0;
    };
    open.onerror = () => {
      if (absent && open.error?.name === "AbortError") {
        page.complete = true;
        finish();
      } else finish(open.error ?? new Error("Cannot open legacy history"));
    };
    open.onsuccess = () => {
      db = open.result;
      if (finished) {
        db.close();
        return;
      }
      try {
        tx = db.transaction(STORE, "readonly");
        tx.onabort = tx.onerror = () => finish(tx?.error ?? new Error("Legacy history transaction failed"));
        // A cursor result is provisional until the transaction commits.
        tx.oncomplete = () => finish();
        const keys = lookup
          ? IDBKeyRange.bound([query.series, query.before], [query.series, Number.MAX_SAFE_INTEGER])
          : query.after && IDBKeyRange.lowerBound(query.after, true);
        const request = tx.objectStore(STORE).openCursor(keys);
        let visited = 0;
        request.onerror = () => finish(request.error ?? new Error("Legacy history cursor failed"));
        request.onsuccess = () => {
          if (finished) return;
          const cursor = request.result;
          if (!cursor) {
            page.complete = true;
            return;
          }
          if (checkpointKey(cursor.key)) {
            // Even a corrupt value must advance the checkpoint. Never infer it
            // from the list of valid ranges, which can be empty for a full batch.
            page.after = cursor.key;
            const range = hasLegacyContracts(cursor.key[0]) ? undefined : decodeRange(cursor.key, cursor.value);
            if (range && (!lookup || range.nextBefore < query.before)) page.ranges.push(range);
            visited++;
            if (visited === BATCH_SIZE || (lookup && page.ranges.length > 0)) return;
          }
          // Keep every request inside the active callback, including in WebKit.
          cursor.continue();
        };
      } catch (error) {
        finish(error ?? new Error("Cannot read legacy history"));
      }
    };
  });
}

export const legacyHistory: LegacyHistory = {
  async read(series, before) {
    if (hasLegacyContracts(series)) return;
    return (await scan({ series, before })).ranges[0];
  },
  batch(after) {
    return scan({ after });
  },
};

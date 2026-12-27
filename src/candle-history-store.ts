import { legacyHistory, type HistoryKey, type LegacyHistory } from "./candle-history-legacy.js";
import { HISTORY_PAGE_SIZE } from "./candle-history-validation.js";
import type { Candle } from "./candle-intervals.js";

/** A verified history interval [nextBefore, before), oldest candle first. */
export interface StoredHistoryRange {
  series: string;
  before: number;
  nextBefore: number;
  candles: Candle[];
  savedAt: number;
}

export interface HistoryStore {
  read(series: string, before: number): Promise<StoredHistoryRange | undefined>;
  write(range: StoredHistoryRange): Promise<void>;
}

type Command = "read_candle_history" | "write_candle_history" | "candle_migration_status" | "import_candle_history";
type Invoke = (command: Command, args?: Record<string, unknown>) => Promise<unknown>;

interface Progress {
  after: HistoryKey | null;
  complete: boolean;
}

function progress(value: unknown): Progress {
  const result = value as Progress;
  if (typeof result?.complete !== "boolean" || !(result.after === null
    || (Array.isArray(result.after) && result.after.length === 2
      && typeof result.after[0] === "string" && Number.isSafeInteger(result.after[1])))) {
    throw new Error("Invalid history migration checkpoint");
  }
  return result;
}

// Matches candle_history::encode. Keep the wire representation independent of
// native byte order. One page holds at most 1,000 rows regardless of DB size.
function decode(series: string, before: number, response: unknown): StoredHistoryRange | undefined {
  // Tauri's postMessage fallback can return raw bytes as a JS array on macOS.
  let bytes = response;
  if (Array.isArray(response)) {
    if (response.length > 8 + HISTORY_PAGE_SIZE * 48
      || !response.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255)) return;
    bytes = Uint8Array.from(response).buffer;
  }
  if (!(bytes instanceof ArrayBuffer) || !bytes.byteLength) return;
  if (bytes.byteLength < 56 || bytes.byteLength > 8 + HISTORY_PAGE_SIZE * 48 || (bytes.byteLength - 8) % 48) return;
  const data = new DataView(bytes);
  const candles: Candle[] = [];
  for (let offset = 8; offset < bytes.byteLength; offset += 48) {
    const row: Candle = {
      openTime: data.getFloat64(offset, true),
      open: data.getFloat64(offset + 8, true),
      high: data.getFloat64(offset + 16, true),
      low: data.getFloat64(offset + 24, true),
      close: data.getFloat64(offset + 32, true),
    };
    const volume = data.getFloat64(offset + 40, true);
    if (volume !== -1) row.volume = volume;
    candles.push(row);
  }
  return { series, before, nextBefore: candles[0].openTime, savedAt: data.getFloat64(0, true), candles };
}

function bounded<T>(pending: Promise<T>, timeout: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("History storage timeout")), timeout);
    pending.then(
      value => { clearTimeout(timer); resolve(value); },
      error => { clearTimeout(timer); reject(error); },
    );
  });
}

export interface ChartHistoryStore extends HistoryStore {
  migrate(): Promise<void>;
}

export function createHistoryStore(invoke?: Invoke, legacy: LegacyHistory = legacyHistory): ChartHistoryStore {
  let migrated = false;
  let active: Promise<void> | undefined;
  let retryMigrationAt = 0;
  let retryReadsAt = 0;
  let retryWritesAt = 0;

  async function importLegacy(): Promise<void> {
    if (!invoke) return;
    let cursor = progress(await bounded(invoke("candle_migration_status"), 5_000));
    while (!cursor.complete) {
      const previous = cursor.after;
      // One short, read-only IDB transaction finishes before the first native await.
      const page = await legacy.batch(previous);
      cursor = progress(await bounded(invoke("import_candle_history", {
        batch: { previous, ...page },
      }), 15_000));
      if (!cursor.complete && cursor.after?.[0] === previous?.[0] && cursor.after?.[1] === previous?.[1]) {
        throw new Error("History migration did not advance");
      }
    }
    migrated = true;
  }

  function migrate(): Promise<void> {
    if (active) return active;
    if (!invoke || migrated || Date.now() < retryMigrationAt) return Promise.resolve();
    active = importLegacy().catch(() => {
      // Retry from SQLite's last committed key on focus, chart use or next launch.
      retryMigrationAt = Date.now() + 10_000;
    }).finally(() => { active = undefined; });
    return active;
  }

  return {
    migrate,
    async read(series, before) {
      const allowLegacy = !migrated;
      if (allowLegacy) void migrate();
      if (invoke && Date.now() >= retryReadsAt) {
        try {
          const result = await bounded(invoke("read_candle_history", { series, before }), 100);
          const range = decode(series, before, result);
          if (range) return range;
        } catch {
          retryReadsAt = Date.now() + 10_000;
        }
      }
      // A user can open any chart while the background scan is still in progress.
      if (allowLegacy) return legacy.read(series, before).catch(() => undefined);
      return undefined;
    },
    async write(range) {
      if (!invoke || Date.now() < retryWritesAt) return;
      try {
        await bounded(invoke("write_candle_history", { range }), 5_000);
      } catch {
        // A full or read-only disk must not suppress successful cache reads.
        retryWritesAt = Date.now() + 60_000;
      }
    },
  };
}

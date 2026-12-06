import {
  DRAWING_STORAGE_PREFIX, DRAWING_JOURNAL_REPO, drawingStorageKey, drawingJournalPrefix, drawingChangeId,
  isDrawing, type ChartDrawing, type DrawingAnchor,
} from "./chart-drawings.js";
import type { MarketSource } from "./price-feed.js";

interface Market {
  source: MarketSource;
  productId: string;
  drawings: ChartDrawing[];
}
interface Conflict extends Market { id: string; createdAt: number }
interface CloudDocument { version: 1; markets: Market[]; conflicts: Conflict[] }
export type DrawingConflictSummary = Omit<Conflict, "drawings"> & { count: number };
export interface DrawingSyncResult {
  enabled: boolean;
  repoId: string | null;
  conflicts: DrawingConflictSummary[];
  pending: boolean;
}
interface DrawingRemote {
  config(): Promise<{ enabled: boolean; repoId: string | null }>;
  pull(repoId: string): Promise<{ revision: string | null; content: string | null }>;
  push(repoId: string, revision: string | null, content: string): Promise<string>;
}
interface SyncOptions { storage: Storage; remote: DrawingRemote }
interface LocalMarket {
  market: Market;
  /** Raw local value when the merge started; never replace a later local edit. */
  raw: string;
}
interface EditReceipt {
  journalKey: string;
  id: string;
  market: Market;
  before: string | null;
}
const MAX_BYTES = 900_000;
const BASE_PREFIX = "crypto-top.chart-sync.base.v1.";
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;
const invalidCloud = () => new Error("云端画线文件格式无法识别，原数据已保留");

function record(value: unknown, fields: readonly string[]): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    && Object.keys(value).length === fields.length
    && fields.every(field => Object.prototype.hasOwnProperty.call(value, field));
}

function validSource(value: unknown): value is MarketSource {
  return value === "coinbase" || value === "bybit" || value === "gate" || value === "okx";
}

function validProduct(value: unknown): value is string {
  return typeof value === "string" && /^[A-Z0-9][A-Z0-9._-]{0,127}$/.test(value);
}

function marketKey(market: Market): string { return drawingStorageKey(market.productId, market.source); }

// Property order may differ between the GitHub document, Rust, and a previous WebView.
function anchor({ time, price }: DrawingAnchor): DrawingAnchor { return { time, price }; }
function drawingList(value: unknown): ChartDrawing[] {
  if (!Array.isArray(value) || !value.every(isDrawing)) throw invalidCloud();
  return value.map(({ tool, start, end, third }) => ({
    tool, start: anchor(start), end: end && anchor(end), third: third && anchor(third),
  }));
}

function parseMarket(value: Record<string, unknown>): Market {
  if (!validSource(value.source) || !validProduct(value.productId)) throw invalidCloud();
  return { source: value.source, productId: value.productId, drawings: drawingList(value.drawings) };
}

function checkSize(content: string): void {
  if (content.length > MAX_BYTES || new TextEncoder().encode(content).length > MAX_BYTES) {
    throw new Error("画线快照超过 900 KB 的同步上限");
  }
}

function parseCloud(raw: string | null): CloudDocument {
  if (raw === null) return { version: 1, markets: [], conflicts: [] };
  checkSize(raw);
  let doc: unknown;
  try { doc = JSON.parse(raw); } catch { throw invalidCloud(); }
  if (!record(doc, ["version", "markets", "conflicts"]) || doc.version !== 1
    || !Array.isArray(doc.markets) || !Array.isArray(doc.conflicts)) throw invalidCloud();
  const fields = ["source", "productId", "drawings"];
  const markets = doc.markets.map(value => {
    if (!record(value, fields)) throw invalidCloud();
    return parseMarket(value);
  });
  const conflicts = doc.conflicts.map(value => {
    if (!record(value, [...fields, "id", "createdAt"]) || typeof value.id !== "string" || !uuidPattern.test(value.id)
      || typeof value.createdAt !== "number" || !Number.isSafeInteger(value.createdAt)
      || value.createdAt < 0 || value.createdAt > 8.64e15) throw invalidCloud();
    return { ...parseMarket(value), id: value.id, createdAt: value.createdAt };
  });
  if (new Set(markets.map(marketKey)).size !== markets.length
    || new Set(conflicts.map(c => c.id)).size !== conflicts.length) throw invalidCloud();
  return { version: 1, markets, conflicts };
}

function localMarketId(key: string): Pick<Market, "source" | "productId"> | null {
  if (!key.startsWith(DRAWING_STORAGE_PREFIX)) return null;
  let ids: unknown;
  try { ids = JSON.parse(key.slice(DRAWING_STORAGE_PREFIX.length)); } catch { return null; }
  if (!Array.isArray(ids) || ids.length !== 2 || !validSource(ids[0]) || !validProduct(ids[1])
    || key !== drawingStorageKey(ids[1], ids[0])) return null;
  return {source: ids[0], productId: ids[1]};
}

function localDrawings(raw: string): ChartDrawing[] {
  const doc: unknown = JSON.parse(raw);
  if (!record(doc, ["version", "drawings"]) || doc.version !== 1) throw invalidCloud();
  return drawingList(doc.drawings);
}

function readLocal(storage: Storage, repoId: string) {
  const output = new Map<string, LocalMarket>();
  const receipts: EditReceipt[] = [];
  const prefix = drawingJournalPrefix(repoId);
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key) continue;
    const receipt = key.startsWith(prefix);
    const id = localMarketId(receipt ? key.slice(prefix.length) : key);
    if (!id) continue;
    const raw = storage.getItem(key);
    if (raw === null) continue;
    try {
      if (receipt) {
        const edit: unknown = JSON.parse(raw);
        if (!record(edit, ["id", "before", "after"]) || typeof edit.id !== "string" || !uuidPattern.test(edit.id)
          || !(edit.before === null || typeof edit.before === "string") || typeof edit.after !== "string") throw invalidCloud();
        if (storage.getItem(key + ".ack") === edit.id) continue;
        receipts.push({ journalKey: key, id: edit.id, market: { ...id, drawings: localDrawings(edit.after) },
          before: edit.before === null ? null : JSON.stringify(localDrawings(edit.before)) });
      } else output.set(key, { raw, market: { ...id, drawings: localDrawings(raw) } });
    } catch {
      throw new Error(`${id.source} ${id.productId} 的本机画线格式无法识别，已暂停同步`);
    }
  }
  return { markets: output, receipts };
}

function backup(market: Market, conflicts: Conflict[]): void {
  const fingerprint = JSON.stringify(market.drawings);
  const exists = conflicts.some(copy => copy.source === market.source && copy.productId === market.productId
    && JSON.stringify(copy.drawings) === fingerprint);
  if (!exists) conflicts.push({ ...market, id: drawingChangeId(), createdAt: Date.now() });
}

function baseKey(repoId: string, key: string): string { return BASE_PREFIX + repoId + "." + key; }

function reconcile(storage: Storage, repoId: string, cloud: CloudDocument, local: Map<string, LocalMarket>, receipts: EditReceipt[],
  restoreId?: string): CloudDocument {
  const markets = new Map(cloud.markets.map(market => [marketKey(market), market]));
  const conflicts = cloud.conflicts.slice();
  for (const [key, { market }] of local) {
    const remote = markets.get(key);
    const data = JSON.stringify(market.drawings);
    if (!remote) {
      // Missing cloud markets never erase a local copy. [] is an explicit deletion.
      markets.set(key, market);
      continue;
    }
    const other = JSON.stringify(remote.drawings);
    if (other === data) continue;
    const base = storage.getItem(baseKey(repoId, key));
    if (base === other) markets.set(key, market);
    else if (base !== data && !(base === null && market.drawings.length === 0)) backup(market, conflicts);
  }
  // The chart alone writes receipts; the monitor alone writes acknowledgments.
  // Even if both WebViews updated the primary storage key between two reads,
  // the chart's finished edit survives (also across a process restart).
  for (const receipt of receipts) {
    const key = marketKey(receipt.market);
    const primary = markets.get(key);
    if (!primary) { markets.set(key, receipt.market); continue; }
    const after = JSON.stringify(receipt.market.drawings);
    const primaryData = JSON.stringify(primary.drawings);
    if (primaryData !== after) {
      backup(receipt.market, conflicts);
    } else {
      const remote = cloud.markets.find(m => marketKey(m) === key);
      const other = remote && JSON.stringify(remote.drawings);
      // A download may have advanced the worker's base while the chart was still
      // editing an older frame. Keep the incoming version in this case as well.
      if (remote && other !== after && other !== receipt.before) backup(remote, conflicts);
    }
  }
  if (restoreId !== undefined) {
    const copy = cloud.conflicts.find(conflict => conflict.id === restoreId);
    if (!copy) throw new Error("这份画线副本已不存在，请重新同步");
    const key = marketKey(copy);
    const current = markets.get(key);
    const original = cloud.markets.find(market => marketKey(market) === key);
    const restored = JSON.stringify(copy.drawings);
    // A pending local edit may have replaced the remote primary in the merge above.
    for (const replaced of [original, current]) {
      if (replaced && JSON.stringify(replaced.drawings) !== restored) backup(replaced, conflicts);
    }
    markets.set(key, { source: copy.source, productId: copy.productId, drawings: copy.drawings });
  }
  return { version: 1, markets: [...markets.values()], conflicts };
}

export class DrawingSync {
  private readonly storage: Storage;
  private readonly remote: DrawingRemote;
  private queue: Promise<void> = Promise.resolve();

  constructor({ storage, remote }: SyncOptions) {
    this.storage = storage;
    this.remote = remote;
  }

  run(): Promise<DrawingSyncResult> { return this.enqueue(); }

  restoreConflict(repoId: string, id: string): Promise<DrawingSyncResult> {
    return this.enqueue({ repoId, id });
  }

  private enqueue(restore?: { repoId: string; id: string }): Promise<DrawingSyncResult> {
    const operation = this.queue.then(async () => {
      try {
        return await this.sync(restore);
      } catch (error) {
        if (String(error).includes("CLOUD_CONFLICT")) return this.sync(restore);
        throw error;
      }
    });
    this.queue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  private async sync(restore?: { repoId: string; id: string }): Promise<DrawingSyncResult> {
    const config = await this.remote.config();
    if (restore && (!config.enabled || config.repoId !== restore.repoId)) throw new Error("云同步仓库已变更");
    if (!config.enabled) {
      if (this.storage.getItem(DRAWING_JOURNAL_REPO) !== null) this.storage.removeItem(DRAWING_JOURNAL_REPO);
      return { ...config, conflicts: [], pending: false };
    }
    const repoId = config.repoId;
    if (!repoId || !/^[1-9][0-9]{0,19}$/.test(repoId)) throw new Error("云同步仓库标识无效");
    if (this.storage.getItem(DRAWING_JOURNAL_REPO) !== repoId) this.storage.setItem(DRAWING_JOURNAL_REPO, repoId);
    const snapshot = await this.remote.pull(repoId);
    if ((snapshot.content === null) !== (snapshot.revision === null)) throw invalidCloud();
    const cloud = parseCloud(snapshot.content);
    const { markets: local, receipts } = readLocal(this.storage, repoId);
    const next = reconcile(this.storage, repoId, cloud, local, receipts, restore?.id);
    const content = JSON.stringify(next);
    if (content !== JSON.stringify(cloud)) {
      checkSize(content);
      await this.remote.push(repoId, snapshot.revision, content);
    }
    const latest = await this.remote.config();
    if (!latest.enabled || latest.repoId !== repoId) throw new Error("云同步设置已变更");
    let pending = false;
    for (const market of next.markets) {
      const key = marketKey(market);
      const previous = local.get(key);
      const data = JSON.stringify(market.drawings);
      if (this.storage.getItem(key) !== (previous?.raw ?? null)) {
        // This device edited the market during a network call. Reconcile again using
        // the original base unless the remote just acknowledged our earlier local version.
        pending = true;
        if (previous && JSON.stringify(previous.market.drawings) === data) this.storage.setItem(baseKey(repoId, key), data);
        continue;
      }
      if (!previous || JSON.stringify(previous.market.drawings) !== data) {
        this.storage.setItem(key, JSON.stringify({ version: 1, drawings: market.drawings }));
      }
      if (this.storage.getItem(baseKey(repoId, key)) !== data) this.storage.setItem(baseKey(repoId, key), data);
    }
    // A concurrent new edit has a different UUID, so acknowledging an old one
    // cannot delete or suppress the new receipt.
    for (const receipt of receipts) this.storage.setItem(receipt.journalKey + ".ack", receipt.id);
    const conflicts = next.conflicts.map(({ id, source, productId, drawings, createdAt }) =>
      ({ id, source, productId, count: drawings.length, createdAt }));
    return { enabled: true, repoId, conflicts, pending };
  }
}

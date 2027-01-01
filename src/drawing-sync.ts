import {
  DRAWING_STORAGE_PREFIX, DRAWING_JOURNAL_REPO, drawingStorageKey, drawingJournalPrefix,
  drawingDocument, readDrawingSnapshot, isLaterDrawing, isDrawingTimestamp,
} from "./chart-drawing-store.js";
import { isDrawing, type ChartDrawing, type DrawingAnchor } from "./chart-drawing-model.js";
import type { MarketSource } from "./price-feed-types.js";

interface Market {
  source: MarketSource;
  productId: string;
  drawings: ChartDrawing[];
  updatedAt: number;
}
export interface DrawingSyncResult {
  enabled: boolean;
  repoId: string | null;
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
  raw: string;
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
  return value === "coinbase" || value === "bybit" || value === "gate" || value === "okx" || value === "bitget" || value === "eastmoney";
}

function validProduct(source: MarketSource, value: unknown): value is string {
  if (typeof value !== "string") return false;
  const cash = value === "DJIA-INDEX" || value === "DIA-ETF";
  if (source === "eastmoney" || cash) return source === "eastmoney" && cash;
  if (source === "bitget") return /^[A-Z]{3}-[A-Z]{3}-CFD$/.test(value) && value.slice(0, 3) !== value.slice(4, 7);
  return !value.endsWith("-CFD") && /^[A-Z0-9][A-Z0-9._-]{0,127}$/.test(value);
}

function marketKey(market: Market): string { return drawingStorageKey(market.productId, market.source); }

// Property order may differ between the GitHub document, Rust, and a previous WebView.
function anchor({ time, price }: DrawingAnchor): DrawingAnchor { return { time, price }; }
function drawingList(value: unknown): ChartDrawing[] {
  if (!Array.isArray(value) || !value.every(isDrawing)) throw invalidCloud();
  return value.map(({ tool, start, end, third, fourth, points, text, locked }) => {
    const drawing: ChartDrawing = tool === "text"
      ? { tool, start: anchor(start), text }
      : points ? { tool, start: anchor(start), points: points.map(anchor) }
      : { tool, start: anchor(start), end: end && anchor(end), third: third && anchor(third), fourth: fourth && anchor(fourth) };
    return locked === undefined ? drawing : { ...drawing, locked };
  });
}

function parseMarket(value: Record<string, unknown>, updatedAt: number): Market {
  if (!validSource(value.source) || !validProduct(value.source, value.productId)) throw invalidCloud();
  return { source: value.source, productId: value.productId, updatedAt, drawings: drawingList(value.drawings) };
}

function checkSize(content: string): void {
  if (content.length > MAX_BYTES || new TextEncoder().encode(content).length > MAX_BYTES) {
    throw new Error("画线快照超过 900 KB 的同步上限");
  }
}

// Older clients preserved alternate copies. Validate the entire legacy file,
// but only its primary markets participate in the first download.
function validateLegacyCopies(copies: unknown): void {
  if (!Array.isArray(copies)) throw invalidCloud();
  const ids = new Set<string>();
  for (const copy of copies) {
    if (!record(copy, ["source", "productId", "drawings", "id", "createdAt"])
      || typeof copy.id !== "string" || !uuidPattern.test(copy.id) || ids.has(copy.id)
      || !isDrawingTimestamp(copy.createdAt)) throw invalidCloud();
    parseMarket(copy, 0);
    ids.add(copy.id);
  }
}

function parseCloud(raw: string | null): Market[] {
  if (raw === null) return [];
  checkSize(raw);
  let doc: unknown;
  try { doc = JSON.parse(raw); } catch { throw invalidCloud(); }
  if (record(doc, ["version", "markets", "conflicts"]) && doc.version === 1) {
    validateLegacyCopies(doc.conflicts);
  } else if (!record(doc, ["version", "markets"]) || doc.version !== 2) throw invalidCloud();
  if (!Array.isArray(doc.markets)) throw invalidCloud();
  const legacy = doc.version === 1;
  const fields = legacy ? ["source", "productId", "drawings"] : ["source", "productId", "drawings", "updatedAt"];
  const markets = doc.markets.map(value => {
    if (!record(value, fields)) throw invalidCloud();
    const time = legacy ? 0 : value.updatedAt;
    if (!isDrawingTimestamp(time)) throw invalidCloud();
    return parseMarket(value, time);
  });
  if (new Set(markets.map(marketKey)).size !== markets.length) throw invalidCloud();
  return markets;
}

function localMarketId(key: string): Pick<Market, "source" | "productId"> | null {
  if (!key.startsWith(DRAWING_STORAGE_PREFIX)) return null;
  let ids: unknown;
  try { ids = JSON.parse(key.slice(DRAWING_STORAGE_PREFIX.length)); } catch { return null; }
  if (!Array.isArray(ids) || ids.length !== 2 || !validSource(ids[0]) || !validProduct(ids[0], ids[1])
    || key !== drawingStorageKey(ids[1], ids[0])) return null;
  return {source: ids[0], productId: ids[1]};
}

function localSnapshot(raw: string) {
  const doc = readDrawingSnapshot(raw);
  if (!doc) throw invalidCloud();
  return { updatedAt: doc.updatedAt, drawings: drawingList(doc.drawings) };
}

function readLocal(storage: Storage, repoId: string) {
  const markets = new Map<string, LocalMarket>();
  const receipts = new Map<string, EditReceipt>();
  const prefix = drawingJournalPrefix(repoId);
  for (let i = 0; i < storage.length; i++) {
    const key = storage.key(i);
    if (!key) continue;
    const receipt = key.startsWith(prefix);
    const primary = receipt ? key.slice(prefix.length) : key;
    const id = localMarketId(primary);
    if (!id) continue;
    const raw = storage.getItem(key);
    if (raw === null) continue;
    try {
      if (!receipt) {
        markets.set(key, { raw, market: { ...id, ...localSnapshot(raw) } });
        continue;
      }
      const edit: unknown = JSON.parse(raw);
      if (!(record(edit, ["id", "after"]) || record(edit, ["id", "before", "after"]))
        || typeof edit.id !== "string" || !uuidPattern.test(edit.id) || typeof edit.after !== "string") throw invalidCloud();
      if (storage.getItem(key + ".ack") === edit.id) continue;
      if (edit.before != null && typeof edit.before !== "string") throw invalidCloud();
      receipts.set(primary, { journalKey: key, raw, id: edit.id, market: { ...id, ...localSnapshot(edit.after) },
        before: edit.before == null ? null : JSON.stringify(localSnapshot(edit.before).drawings) });
    } catch {
      throw new Error(`${id.source} ${id.productId} 的本机画线格式无法识别，已暂停同步`);
    }
  }
  return { markets, receipts };
}

function baseKey(repoId: string, key: string): string { return BASE_PREFIX + repoId + "." + key; }

function prefer(candidate: Market, current: Market | undefined, legacyBase: string | null): boolean {
  if (!current) return true;
  if (candidate.updatedAt || current.updatedAt) return isLaterDrawing(candidate, current);
  // A v1 local edit is only known to be newer if the cloud still matches its base.
  // Otherwise keep the cloud primary. Never assign a reconnect time to an old edit.
  return legacyBase === JSON.stringify(current.drawings) && legacyBase !== JSON.stringify(candidate.drawings);
}

function reconcile(storage: Storage, repoId: string, cloud: Market[], local: Map<string, LocalMarket>,
  receipts: Map<string, EditReceipt>): Map<string, Market> {
  const markets = new Map(cloud.map(market => [marketKey(market), market]));
  for (const [key, { market }] of local) {
    const base = market.updatedAt === 0 ? storage.getItem(baseKey(repoId, key)) : null;
    if (prefer(market, markets.get(key), base)) markets.set(key, market);
  }
  // The chart is the only receipt writer. Even when a download overwrites its
  // primary key, the finished edit is still compared by its original edit time.
  for (const [key, { market, before }] of receipts) {
    // A v1 receipt may predate edits made with sync turned off. If the local
    // document has since changed, the receipt has no timestamp to prove otherwise.
    const primary = local.get(key);
    if (!market.updatedAt && primary && JSON.stringify(primary.market.drawings) !== JSON.stringify(market.drawings)) continue;
    if (prefer(market, markets.get(key), before)) markets.set(key, market);
  }
  return markets;
}

export class DrawingSync {
  private readonly storage: Storage;
  private readonly remote: DrawingRemote;
  private queue: Promise<void> = Promise.resolve();

  constructor({ storage, remote }: SyncOptions) {
    this.storage = storage;
    this.remote = remote;
  }

  run(): Promise<DrawingSyncResult> {
    const operation = this.queue.then(async () => {
      try {
        return await this.sync();
      } catch (error) {
        if (String(error).includes("CLOUD_CONFLICT")) return this.sync();
        throw error;
      }
    });
    this.queue = operation.then(() => undefined, () => undefined);
    return operation;
  }

  private async sync(): Promise<DrawingSyncResult> {
    const config = await this.remote.config();
    if (!config.enabled) {
      if (this.storage.getItem(DRAWING_JOURNAL_REPO) !== null) this.storage.removeItem(DRAWING_JOURNAL_REPO);
      return { ...config, pending: false };
    }
    const repoId = config.repoId;
    if (!repoId || !/^[1-9][0-9]{0,19}$/.test(repoId)) throw new Error("云同步仓库标识无效");
    if (this.storage.getItem(DRAWING_JOURNAL_REPO) !== repoId) this.storage.setItem(DRAWING_JOURNAL_REPO, repoId);
    const snapshot = await this.remote.pull(repoId);
    if ((snapshot.content === null) !== (snapshot.revision === null)) throw invalidCloud();
    const cloud = parseCloud(snapshot.content);
    const { markets: local, receipts } = readLocal(this.storage, repoId);
    const next = reconcile(this.storage, repoId, cloud, local, receipts);
    // A fresh install only downloads, including when the repository still uses v1.
    if (next.size !== cloud.length || cloud.some(market => next.get(marketKey(market)) !== market)) {
      const content = JSON.stringify({ version: 2, markets: [...next.values()] });
      checkSize(content);
      await this.remote.push(repoId, snapshot.revision, content);
    }
    const latest = await this.remote.config();
    if (!latest.enabled || latest.repoId !== repoId) throw new Error("云同步设置已变更");
    let pending = false;
    for (const [key, market] of next) {
      const previous = local.get(key);
      const receipt = receipts.get(key);
      if (this.storage.getItem(key) !== (previous?.raw ?? null)
        || (receipt && this.storage.getItem(receipt.journalKey) !== receipt.raw)) {
        pending = true;
        continue;
      }
      if (!previous || previous.market.updatedAt !== market.updatedAt
        || JSON.stringify(previous.market.drawings) !== JSON.stringify(market.drawings)) {
        this.storage.setItem(key, drawingDocument(market.drawings, market.updatedAt));
      }
      if (receipt) this.storage.setItem(receipt.journalKey + ".ack", receipt.id);
      if (this.storage.getItem(baseKey(repoId, key)) !== null) this.storage.removeItem(baseKey(repoId, key));
    }
    return { enabled: true, repoId, pending };
  }
}

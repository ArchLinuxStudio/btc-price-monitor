import {
  BITGET_TICKERS_ENDPOINT, DEFAULT_PRODUCTS, MARKET_VENUES, getBitgetSymbol, getOkxSymbol,
  isMarketVenue, normalizeBitgetForexProduct, productKey, venueInstrument,
  type MarketVenue, type Product,
} from "./watchlist.js";
import { bitgetCandlesUrl, parseBitgetCandles } from "./candle-history.js";
import { bitgetForexBreak, type ForexBreak } from "./bitget-forex-hours.js";

export type MarketSource = MarketVenue;
export type RestQuoteSource = "coinbaseRest" | "bybitRest" | "gateRest" | "okxRest" | "bitgetRest";
export type QuoteSource = MarketSource | RestQuoteSource;
export type QuoteTransport = "ws" | "rest";
export type SourceConnectionStatus = "idle" | "connecting" | "reconnecting" | "open";
export type FeedStatus = "live" | "closed" | "partial" | "reconnecting" | "connecting" | "offline";

export interface Quote {
  kind?: never;
  asset: string;
  price: number;
  source: QuoteSource;
  marketSource: MarketSource;
  transport?: QuoteTransport;
  sourceLabel: string;
  exchangeAt: number;
  receivedAt: number;
}

export interface DisplayQuote extends Quote {
  stale: boolean;
  marketClosed?: true;
  changeUtc: number | null;
}

export interface PriceFeedState {
  status: FeedStatus;
  prices: Record<string, DisplayQuote | null>;
  sources: Record<QuoteSource, SourceConnectionStatus>;
  lastUpdateAt: number | null;
}

export interface WebSocketLike {
  readyState: number;
  addEventListener(type: string, listener: (event: { data?: unknown }) => void): void;
  send(data: string): void;
  close(code?: number, reason?: string): void;
}

export type WebSocketConstructor = new (url: string) => WebSocketLike;

export interface FetchResponseLike {
  ok: boolean;
  status?: number;
  json(): Promise<unknown>;
}

export type FetchImpl = (url: string, init: RequestInit) => Promise<FetchResponseLike>;

export interface PriceFeedOptions {
  WebSocketImpl?: WebSocketConstructor;
  fetchImpl?: FetchImpl | null;
  now?: () => number;
  utcOpenTimeoutMs?: number;
  utcOpenRetryDelayImpl?: (attempt: number) => number;
  products?: readonly Product[];
}

export type ExactPriceSource = "coinbase" | "bybit" | "gate" | "okx" | "bitget";

export interface ExactPriceSocket {
  start(): void;
  stop(): void;
  reconnectNow(): void;
}

export interface ExactPriceSocketOptions {
  product: Product;
  marketSource: MarketSource | null | undefined;
  onQuotes: (quotes: Quote[]) => void;
  WebSocketImpl?: WebSocketConstructor;
  now?: () => number;
}

interface UtcOpenEvent {
  kind: "utcOpen";
  asset: string;
  source: "bitfinex";
  marketSource: "bitfinex";
  candleAt: number;
  openPrice: number;
}

interface SubscriptionAckEvent {
  kind: "subscriptionAck";
  key: string;
}

interface SubscriptionErrorEvent {
  kind: "subscriptionError";
  code: number | null;
  message: string;
}

type ParsedSocketEvent = Quote | UtcOpenEvent | SubscriptionAckEvent | SubscriptionErrorEvent;
type QuoteOrUtcOpenEvent = Quote | UtcOpenEvent;
type HandledFeedEvent = IncomingQuote | UtcOpenEvent | SubscriptionAckEvent | SubscriptionErrorEvent;
type SymbolMapping = Map<string, string> | Readonly<Record<string, unknown>> | null;
type StoredQuote = Quote & { confirmedBreak?: ForexBreak };
type SourceQuotes = Partial<Record<QuoteSource, StoredQuote | null>>;
type TimerHandle = ReturnType<typeof setTimeout>;

interface SourceConfig {
  id: MarketSource;
  label: string;
  url: string;
  subscriptions: Array<unknown | (() => unknown)>;
  parser: (raw: unknown, receivedAt: number) => ParsedSocketEvent[];
  idleTimeoutMs: number;
  quoteTimeoutMs: number;
  assets: string[];
  sentinelAssets: string[];
  pingMessage?: () => unknown;
  subscriptionAckKeys?: string[];
  subscriptionAckTimeoutMs?: number;
}

interface SocketHandlers {
  onQuotes: (quotes: QuoteOrUtcOpenEvent[]) => void;
  onStatus: (id: MarketSource, status: SourceConnectionStatus) => void;
}

interface UtcOpenRecord {
  dayStart: number;
  price: number;
}

interface IncomingQuote {
  kind?: never;
  asset: string;
  price: number;
  source: QuoteSource;
  marketSource?: MarketSource;
  transport?: QuoteTransport;
  sourceLabel: string;
  exchangeAt: number;
  receivedAt: number;
}

interface CoinbaseMessage {
  channel?: unknown;
  timestamp?: unknown;
  events?: Array<{ tickers?: Array<Record<string, unknown>> } | null>;
}

interface KrakenMessage {
  channel?: unknown;
  data?: Array<Record<string, unknown>>;
}

interface BitstampMessage {
  event?: unknown;
  channel?: unknown;
  data?: Record<string, unknown>;
}

interface BybitMessage {
  topic?: unknown;
  type?: unknown;
  ts?: unknown;
  data?: unknown;
  op?: unknown;
  success?: unknown;
  ret_msg?: unknown;
}

interface GateMessage {
  time?: unknown;
  time_ms?: unknown;
  channel?: unknown;
  event?: unknown;
  error?: unknown;
  result?: unknown;
}

const STALE_AFTER_MS = 12_000;
const PRIMARY_PREFERENCE_MS = 5_000;
const REST_FALLBACK_INTERVAL_MS = 5_000;
const DAY_MS = 86_400_000;
const UTC_OPEN_GRANULARITY_SECONDS = 3_600;
const COINBASE_API_ROOT = "https://api.exchange.coinbase.com/products";
const KRAKEN_TICKER_ROOT = "https://api.kraken.com/0/public/Ticker";
const BITSTAMP_API_ROOT = "https://www.bitstamp.net/api/v2";
const BYBIT_API_ROOT = "https://api.bybit.com/v5/market";
const GATE_API_ROOT = "https://api.gateio.ws/api/v4/futures/usdt";
const OKX_API_ROOT = "https://www.okx.com/api/v5/market";
const REST_FALLBACK_SOURCES: RestQuoteSource[] = ["coinbaseRest", "bybitRest", "gateRest", "okxRest"];
const REST_QUOTE_SOURCE_IDS: RestQuoteSource[] = [...REST_FALLBACK_SOURCES, "bitgetRest"];
const QUOTE_SOURCE_IDS: QuoteSource[] = [...MARKET_VENUES, ...REST_QUOTE_SOURCE_IDS];
const REST_CONCURRENCY = 3;
const SOURCE_PRIORITY = new Map(QUOTE_SOURCE_IDS.map((source, index) => [source, index]));

const LEGACY_COINBASE_ASSETS = new Map([
  ["BTC-USD", "BTC"],
  ["ETH-USD", "ETH"],
]);
const LEGACY_KRAKEN_ASSETS = new Map([
  ["BTC/USD", "BTC"],
  ["ETH/USD", "ETH"],
]);

function parseJson<T = unknown>(raw: unknown): T | null {
  try {
    if (typeof raw === "string") return JSON.parse(raw) as T;
    if (raw instanceof ArrayBuffer) {
      return JSON.parse(new TextDecoder().decode(raw)) as T;
    }
    if (ArrayBuffer.isView(raw)) {
      return JSON.parse(new TextDecoder().decode(raw)) as T;
    }
  } catch {
    return null;
  }
  return null;
}

function finiteNumber(value: unknown): number | null {
  const result = Number(value);
  return Number.isFinite(result) ? result : null;
}

function positivePrice(value: unknown): number | null {
  const result = finiteNumber(value);
  return result !== null && result > 0 ? result : null;
}

function timestamp(value: unknown, fallback: number): number {
  const parsed = value ? Date.parse(value as string) : Number.NaN;
  return Number.isFinite(parsed) ? parsed : fallback;
}

function hasOwn(object: object, key: PropertyKey): boolean {
  return Object.prototype.hasOwnProperty.call(object, key);
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  mapper: (item: T, index: number) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;
  const workerCount = Math.min(items.length, Math.max(1, limit));
  const workers = Array.from({ length: workerCount }, async () => {
    while (nextIndex < items.length) {
      const index = nextIndex;
      nextIndex += 1;
      results[index] = await mapper(items[index], index);
    }
  });
  await Promise.all(workers);
  return results;
}

function newestQuoteFirst<T extends { receivedAt: number; source: string }>(left: T, right: T): number {
  const recency = right.receivedAt - left.receivedAt;
  if (recency !== 0) return recency;
  return (SOURCE_PRIORITY.get(left.source as QuoteSource) || 0)
    - (SOURCE_PRIORITY.get(right.source as QuoteSource) || 0);
}

function mappedAsset(
  mapping: SymbolMapping,
  key: unknown,
  legacyMapping: ReadonlyMap<string, string>,
): string | null {
  if (mapping instanceof Map) return mapping.get(key as string) || null;
  if (mapping && typeof mapping === "object") {
    return hasOwn(mapping, key as PropertyKey)
      ? mapping[key as keyof typeof mapping] as string | null
      : null;
  }
  return legacyMapping.get(key as string) || null;
}

function normalizeProduct(raw: Record<string, unknown> | null | undefined): Product | null {
  if (!raw || typeof raw !== "object") return null;
  const rawId = raw.id || raw.coinbaseProductId || raw.productId;
  const id = typeof rawId === "string" ? rawId.trim().toUpperCase() : "";
  if (!id || (raw.venue !== undefined && !isMarketVenue(raw.venue))) return null;
  if (id.endsWith("-CFD") || raw.venue === "bitget" || raw.marketType === "cfd" || raw.bitgetSymbol != null) {
    return normalizeBitgetForexProduct(raw);
  }

  const perpetualMatch = /^([A-Z0-9][A-Z0-9.]{0,39})-USDT-(?:(CRYPTO|COMMODITY|FOREX|BOND)-)?PERP$/.exec(id);
  const usdtSpotMatch = /^([A-Z0-9][A-Z0-9.]{0,39})-USDT$/.exec(id);
  const isSpotId = /^[A-Z0-9][A-Z0-9._-]{0,63}-USD$/.test(id);
  if (!isSpotId && !usdtSpotMatch && !perpetualMatch) return null;

  const parsedBybitSymbol = typeof raw.bybitSymbol === "string" && /^[A-Z0-9]+USDT$/.test(raw.bybitSymbol.trim().toUpperCase())
    ? raw.bybitSymbol.trim().toUpperCase()
    : null;
  const parsedGateSymbol = typeof raw.gateSymbol === "string" && /^[A-Z0-9]+_USDT$/.test(raw.gateSymbol.trim().toUpperCase())
    ? raw.gateSymbol.trim().toUpperCase()
    : null;
  const isPerpetual = Boolean(perpetualMatch);
  const assetClass = (perpetualMatch?.[2]?.toLowerCase() || (isPerpetual ? "equity" : "crypto")) as Product["assetClass"];
  const quoteCurrency = isSpotId ? "USD" : "USDT";
  const marketType = isPerpetual ? "perpetual" : "spot";
  const bybitSymbol = assetClass === "equity" ? parsedBybitSymbol : null;
  const gateSymbol = assetClass === "equity"
    && parsedGateSymbol === `${perpetualMatch![1]}_USDT`
    ? parsedGateSymbol
    : null;
  const ticker = perpetualMatch?.[1] || usdtSpotMatch?.[1];
  const expectedOkx = ticker ? `${ticker}-USDT${isPerpetual ? "-SWAP" : ""}` : null;
  const okxSymbol = expectedOkx && raw.okxSymbol === expectedOkx
    && raw.quoteCurrency === quoteCurrency && raw.marketType === marketType
    && raw.assetClass === assetClass ? expectedOkx : null;
  const inactiveOkx = raw.okxSymbol === null && raw.quoteCurrency === quoteCurrency
    && raw.marketType === marketType && raw.assetClass === assetClass;
  const unavailableVenue = isMarketVenue(raw.venue) && raw.venueUnavailable === true;
  if (((isPerpetual && !bybitSymbol && !gateSymbol && !okxSymbol) || (usdtSpotMatch && !okxSymbol))
    && !inactiveOkx && !unavailableVenue) {
    return null;
  }

  const rawSymbol = isPerpetual
    ? `${perpetualMatch![1]}.P`
    : usdtSpotMatch ? `${usdtSpotMatch[1]}/USDT`
    : typeof raw.symbol === "string"
    ? raw.symbol.trim().toUpperCase()
    : id.split("-")[0];
  if (!rawSymbol) return null;

  const rawKrakenSymbol = raw.krakenSymbol || raw.krakenWsSymbol || raw.krakenPair;
  const krakenSymbol = isSpotId && typeof rawKrakenSymbol === "string" && rawKrakenSymbol.trim()
    ? rawKrakenSymbol.trim().toUpperCase()
    : null;
  const bitstampSymbol = isSpotId && typeof raw.bitstampSymbol === "string" && raw.bitstampSymbol.trim()
    ? raw.bitstampSymbol.trim().toLowerCase()
    : null;
  const bitfinexSymbol = isSpotId && typeof raw.bitfinexSymbol === "string" && raw.bitfinexSymbol.trim()
    ? raw.bitfinexSymbol.trim()
    : null;

  return {
    ...raw,
    id,
    symbol: rawSymbol,
    name: typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : rawSymbol,
    krakenSymbol,
    bitstampSymbol,
    bitfinexSymbol,
    bybitSymbol,
    gateSymbol,
    okxSymbol,
    quoteCurrency,
    marketType,
    assetClass,
    fixed: false,
  };
}

function normalizeProducts(products: unknown): Product[] {
  if (Array.isArray(products) && products.length === 0) return [];
  const normalized: Product[] = [];
  const seen = new Set<string>();
  for (const raw of Array.isArray(products) ? products : []) {
    const product = normalizeProduct(raw as Record<string, unknown> | null | undefined);
    if (!product || seen.has(productKey(product))) continue;
    seen.add(productKey(product));
    normalized.push(product);
  }

  if (normalized.length > 0 || products === DEFAULT_PRODUCTS) return normalized;
  return normalizeProducts(DEFAULT_PRODUCTS);
}

// One subscription per exchange and canonical product, shared by automatic and pinned rows.
type Subscriptions = Record<MarketSource, Map<string, Product>>;

function collectSubscriptions(products: readonly Product[]): Subscriptions {
  return Object.fromEntries(MARKET_VENUES.map((source) => {
    const subscriptions = new Map<string, Product>();
    for (const product of products) {
      if (!venueInstrument(product, source)) continue;
      // A saved automatic row can temporarily have older directory metadata.
      if (!subscriptions.has(product.id) || product.venue === source) subscriptions.set(product.id, product);
    }
    return [source, subscriptions];
  })) as Subscriptions;
}

function sameSubscriptions(a: Subscriptions, b: Subscriptions): boolean {
  return MARKET_VENUES.every((source) => a[source].size === b[source].size
    && Array.from(a[source]).every(([id, product]) => {
      const next = b[source].get(id);
      return next && venueInstrument(product, source) === venueInstrument(next, source);
    }));
}

export function parseCoinbaseMessage(
  raw: unknown,
  receivedAt = Date.now(),
  productMapping: SymbolMapping = null,
): Quote[] {
  const message = parseJson<CoinbaseMessage>(raw);
  if (!message || message.channel !== "ticker" || !Array.isArray(message.events)) {
    return [];
  }

  const exchangeAt = timestamp(message.timestamp, receivedAt);
  const quotes: Quote[] = [];

  for (const event of message.events) {
    if (!event || !Array.isArray(event.tickers)) continue;

    for (const ticker of event.tickers) {
      const asset = mappedAsset(
        productMapping,
        ticker.product_id,
        LEGACY_COINBASE_ASSETS,
      );
      const price = positivePrice(ticker.price);
      if (!asset || price === null) continue;

      quotes.push({
        asset,
        price,
        source: "coinbase",
        marketSource: "coinbase",
        transport: "ws",
        sourceLabel: "Coinbase",
        exchangeAt,
        receivedAt,
      });
    }
  }

  return quotes;
}

export function parseKrakenMessage(
  raw: unknown,
  receivedAt = Date.now(),
  symbolMapping: SymbolMapping = null,
): Quote[] {
  const message = parseJson<KrakenMessage>(raw);
  if (!message || message.channel !== "ticker" || !Array.isArray(message.data)) {
    return [];
  }

  const quotes: Quote[] = [];
  for (const ticker of message.data) {
    const asset = mappedAsset(symbolMapping, ticker.symbol, LEGACY_KRAKEN_ASSETS);
    const price = positivePrice(ticker.last);
    if (!asset || price === null) continue;

    quotes.push({
      asset,
      price,
      source: "kraken",
      marketSource: "kraken",
      transport: "ws",
      sourceLabel: "Kraken",
      exchangeAt: timestamp(ticker.timestamp, receivedAt),
      receivedAt,
    });
  }

  return quotes;
}

function bitstampExchangeAt(data: Record<string, unknown>, receivedAt: number): number {
  const microseconds = finiteNumber(data && data.microtimestamp);
  if (microseconds !== null && microseconds > 0) return Math.floor(microseconds / 1_000);
  const seconds = finiteNumber(data && data.timestamp);
  return seconds !== null && seconds > 0 ? Math.floor(seconds * 1_000) : receivedAt;
}

export function parseBitstampMessage(
  raw: unknown,
  receivedAt = Date.now(),
  symbolMapping: SymbolMapping = null,
): Quote[] {
  const message = parseJson<BitstampMessage>(raw);
  if (
    !message
    || message.event !== "trade"
    || typeof message.channel !== "string"
    || !message.channel.startsWith("live_trades_")
    || !message.data
    || typeof message.data !== "object"
  ) return [];

  const marketSymbol = message.channel.slice("live_trades_".length);
  const asset = mappedAsset(symbolMapping, marketSymbol, new Map());
  const price = positivePrice(message.data.price_str || message.data.price);
  if (!asset || price === null) return [];
  return [{
    asset,
    price,
    source: "bitstamp",
    marketSource: "bitstamp",
    transport: "ws",
    sourceLabel: "Bitstamp",
    exchangeAt: bitstampExchangeAt(message.data, receivedAt),
    receivedAt,
  }];
}

export function parseBybitMessage(
  raw: unknown,
  receivedAt = Date.now(),
  symbolMapping: SymbolMapping = null,
): ParsedSocketEvent[] {
  const message = parseJson<BybitMessage>(raw);
  if (!message) return [];

  if (message.op === "subscribe") {
    return message.success === true
      ? [{ kind: "subscriptionAck", key: "bybit:tickers" }]
      : [{
        kind: "subscriptionError",
        code: null,
        message: typeof message.ret_msg === "string" ? message.ret_msg : "Bybit subscription error",
      }];
  }
  if (typeof message.topic !== "string" || !message.topic.startsWith("tickers.")) return [];

  const entries = Array.isArray(message.data) ? message.data : [message.data];
  const exchangeAt = finiteNumber(message.ts);
  const quotes: Quote[] = [];
  for (const entry of entries) {
    if (!entry || typeof entry !== "object") continue;
    const ticker = entry as Record<string, unknown>;
    const asset = mappedAsset(symbolMapping, ticker.symbol, new Map());
    const price = positivePrice(ticker.lastPrice);
    if (!asset || price === null) continue;
    quotes.push({
      asset,
      price,
      source: "bybit",
      marketSource: "bybit",
      transport: "ws",
      sourceLabel: "Bybit Perp",
      exchangeAt: exchangeAt !== null && exchangeAt > 0 ? exchangeAt : receivedAt,
      receivedAt,
    });
  }
  return quotes;
}

export function parseOkxMessage(
  raw: unknown,
  receivedAt = Date.now(),
  symbolMapping: SymbolMapping = null,
): ParsedSocketEvent[] {
  if (raw === "pong") return [];
  const message = parseJson<Record<string, unknown>>(raw);
  if (!message || typeof message !== "object") return [];
  if (message.event === "error") {
    return [{ kind: "subscriptionError", code: finiteNumber(message.code), message: "OKX subscription error" }];
  }
  const arg = message.arg as Record<string, unknown> | null;
  if (!arg || arg.channel !== "tickers" || !mappedAsset(symbolMapping, arg.instId, new Map())) return [];
  if (message.event === "subscribe") {
    return [{ kind: "subscriptionAck", key: `okx:tickers:${String(arg.instId)}` }];
  }
  if (message.event || !Array.isArray(message.data)) return [];
  const quotes: Quote[] = [];
  for (const entry of message.data) {
    if (!entry || typeof entry !== "object" || entry.instId !== arg.instId) continue;
    const asset = mappedAsset(symbolMapping, entry.instId, new Map());
    const price = positivePrice(entry.last);
    const exchangeAt = finiteNumber(entry.ts);
    if (!asset || price === null || exchangeAt === null || exchangeAt <= 0) continue;
    quotes.push({ asset, price, source: "okx", marketSource: "okx", transport: "ws",
      sourceLabel: "OKX", exchangeAt, receivedAt });
  }
  return quotes;
}

export function parseGateMessage(
  raw: unknown,
  receivedAt = Date.now(),
  symbolMapping: SymbolMapping = null,
): ParsedSocketEvent[] {
  const message = parseJson<GateMessage>(raw);
  if (!message || message.channel !== "futures.tickers") return [];

  if (message.event === "subscribe") {
    const result = message.result as Record<string, unknown> | null;
    return !message.error && result && result.status === "success"
      ? [{ kind: "subscriptionAck", key: "gate:tickers" }]
      : [{ kind: "subscriptionError", code: null, message: "Gate subscription error" }];
  }
  if (message.event !== "update" || !Array.isArray(message.result)) return [];

  const timeMs = finiteNumber(message.time_ms);
  const timeSeconds = finiteNumber(message.time);
  const exchangeAt = timeMs !== null && timeMs > 0
    ? timeMs
    : timeSeconds !== null && timeSeconds > 0
      ? timeSeconds * 1_000
      : receivedAt;
  const quotes: Quote[] = [];
  for (const entry of message.result) {
    if (!entry || typeof entry !== "object") continue;
    const ticker = entry as Record<string, unknown>;
    const asset = mappedAsset(symbolMapping, ticker.contract, new Map());
    const price = positivePrice(ticker.last);
    if (!asset || price === null) continue;
    quotes.push({
      asset,
      price,
      source: "gate",
      marketSource: "gate",
      transport: "ws",
      sourceLabel: "Gate Perp",
      exchangeAt,
      receivedAt,
    });
  }
  return quotes;
}

function bitfinexTradeQuote(
  asset: string,
  trade: unknown,
  receivedAt: number,
  snapshot: boolean,
): Quote | null {
  if (!Array.isArray(trade)) return null;
  const exchangeAt = finiteNumber(trade[1]);
  const price = positivePrice(trade[3]);
  if (exchangeAt === null || exchangeAt <= 0 || price === null) return null;
  return {
    asset,
    price,
    source: "bitfinex",
    marketSource: "bitfinex",
    transport: "ws",
    sourceLabel: "Bitfinex",
    exchangeAt,
    receivedAt: snapshot ? Math.min(receivedAt, exchangeAt) : receivedAt,
  };
}

function bitfinexUtcOpenEvent(asset: string, candle: unknown): UtcOpenEvent | null {
  if (!Array.isArray(candle)) return null;
  const candleAt = finiteNumber(candle[0]);
  const openPrice = positivePrice(candle[1]);
  const volume = positivePrice(candle[5]);
  if (candleAt === null || candleAt <= 0 || openPrice === null || volume === null) return null;
  return {
    kind: "utcOpen",
    asset,
    source: "bitfinex",
    marketSource: "bitfinex",
    candleAt,
    openPrice,
  };
}

export function createBitfinexTradesParser(symbolMapping: SymbolMapping = null) {
  const channels = new Map<number, { asset: string; channel: "trades" | "candles" }>();
  const candleMapping = new Map<string, string>();
  if (symbolMapping instanceof Map) {
    for (const [symbol, asset] of symbolMapping.entries()) {
      candleMapping.set(`trade:1D:${symbol}`, asset);
    }
  }
  return (raw: unknown, receivedAt = Date.now()): ParsedSocketEvent[] => {
    const message = parseJson(raw) as unknown[] | Record<string, unknown> | null;
    if (!message) return [];

    if (!Array.isArray(message)) {
      if (message.event === "subscribed" && finiteNumber(message.chanId) !== null) {
        if (message.channel === "trades") {
          const asset = mappedAsset(symbolMapping, message.symbol, new Map());
          if (asset) {
            channels.set(Number(message.chanId), { asset, channel: "trades" });
            return [{ kind: "subscriptionAck", key: `trades:${message.symbol}` }];
          }
        } else if (message.channel === "candles") {
          const asset = candleMapping.get(message.key as string);
          if (asset) {
            channels.set(Number(message.chanId), { asset, channel: "candles" });
            return [{ kind: "subscriptionAck", key: `candles:${message.key}` }];
          }
        }
      }
      if (message.event === "error") {
        return [{
          kind: "subscriptionError",
          code: finiteNumber(message.code),
          message: typeof message.msg === "string" ? message.msg : "Bitfinex subscription error",
        }];
      }
      return [];
    }

    const channel = channels.get(Number(message[0]));
    if (!channel || message[1] === "hb") return [];
    if (channel.channel === "candles") {
      const candles = Array.isArray(message[1]) && Array.isArray(message[1][0])
        ? message[1]
        : [message[1]];
      let newest = null;
      for (const candle of candles) {
        const event = bitfinexUtcOpenEvent(channel.asset, candle);
        if (event && (!newest || event.candleAt > newest.candleAt)) newest = event;
      }
      return newest ? [newest] : [];
    }
    if (Array.isArray(message[1])) {
      let newest = null;
      for (const trade of message[1]) {
        const quote = bitfinexTradeQuote(channel.asset, trade, receivedAt, true);
        if (quote && (!newest || quote.exchangeAt > newest.exchangeAt)) newest = quote;
      }
      return newest ? [newest] : [];
    }
    if ((message[1] === "te" || message[1] === "tu") && Array.isArray(message[2])) {
      const quote = bitfinexTradeQuote(channel.asset, message[2], receivedAt, false);
      return quote ? [quote] : [];
    }
    return [];
  };
}

export function parseRestTicker(
  asset: unknown,
  payload: unknown,
  receivedAt?: number,
): Quote | null;
export function parseRestTicker(
  asset: unknown,
  payload: unknown,
  receivedAt = Date.now(),
): Quote | null {
  if (typeof asset !== "string" || !asset || !payload || typeof payload !== "object") {
    return null;
  }
  const price = positivePrice((payload as Record<string, unknown>).price);
  if (price === null) return null;
  const tickerAt = timestamp((payload as Record<string, unknown>).time, receivedAt);
  return {
    asset,
    price,
    source: "coinbaseRest",
    marketSource: "coinbase",
    transport: "rest",
    sourceLabel: "Coinbase REST",
    exchangeAt: tickerAt,
    // Coinbase's ticker time is the last trade time. Using it for freshness
    // prevents a quiet market's old last trade from looking newly received.
    receivedAt: tickerAt,
  };
}

export function parseBybitRestTicker(
  asset: unknown,
  payload: unknown,
  receivedAt = Date.now(),
  expectedSymbol: string | null = null,
): Quote | null {
  if (typeof asset !== "string" || !asset || !payload || typeof payload !== "object") return null;
  const value = payload as Record<string, unknown>;
  const result = value.result as Record<string, unknown> | null;
  if (value.retCode !== 0 || !result || !Array.isArray(result.list)) return null;
  const ticker = result.list[0] as Record<string, unknown> | null | undefined;
  if (expectedSymbol && (!ticker || ticker.symbol !== expectedSymbol)) return null;
  const price = ticker && positivePrice(ticker.lastPrice);
  if (price === null || price === undefined) return null;
  const serverAt = finiteNumber(value.time);
  return {
    asset,
    price,
    source: "bybitRest",
    marketSource: "bybit",
    transport: "rest",
    sourceLabel: "Bybit REST",
    exchangeAt: serverAt !== null && serverAt > 0 ? serverAt : receivedAt,
    receivedAt,
  };
}

export function parseGateRestTicker(
  asset: unknown,
  payload: unknown,
  receivedAt = Date.now(),
  expectedSymbol: string | null = null,
): Quote | null {
  if (typeof asset !== "string" || !asset || !Array.isArray(payload)) return null;
  const ticker = payload[0] as Record<string, unknown> | null | undefined;
  if (expectedSymbol && (!ticker || ticker.contract !== expectedSymbol)) return null;
  const price = ticker && positivePrice(ticker.last);
  if (price === null || price === undefined) return null;
  return {
    asset,
    price,
    source: "gateRest",
    marketSource: "gate",
    transport: "rest",
    sourceLabel: "Gate REST",
    exchangeAt: receivedAt,
    receivedAt,
  };
}

export function parseOkxRestTicker(
  asset: unknown,
  payload: unknown,
  receivedAt = Date.now(),
  expectedSymbol: string | null = null,
): Quote | null {
  if (typeof asset !== "string" || !asset || !expectedSymbol || !payload || typeof payload !== "object") return null;
  const value = payload as Record<string, unknown>;
  if (value.code !== "0" || !Array.isArray(value.data) || value.data.length !== 1) return null;
  const ticker = value.data[0];
  if (!ticker || typeof ticker !== "object" || ticker.instId !== expectedSymbol) return null;
  const price = positivePrice(ticker.last);
  const exchangeAt = finiteNumber(ticker.ts);
  if (price === null || exchangeAt === null || exchangeAt <= 0) return null;
  return { asset, price, source: "okxRest", marketSource: "okx", transport: "rest",
    sourceLabel: "OKX REST", exchangeAt, receivedAt: Math.min(receivedAt, exchangeAt) };
}

/** Bitget CFD is quoted on the bid side. Its published change uses a different day boundary. */
export function parseBitgetTickers(
  products: readonly Product[], payload: unknown, now = Date.now(),
): Quote[] {
  if (!payload || typeof payload !== "object") return [];
  const { code, data } = payload as Record<string, unknown>;
  if (code !== "00000" || !Array.isArray(data)) return [];
  const targets = new Map<string, string>();
  for (const product of products) {
    const symbol = getBitgetSymbol(product);
    if (symbol) targets.set(symbol, product.id);
  }
  const quotes = new Map<string, Quote>();
  for (const row of data) {
    if (!row || typeof row !== "object") continue;
    const asset = targets.get(row.symbol);
    if (!asset || typeof row.bid1 !== "string" || !/^\d+(?:\.\d+)?$/.test(row.bid1)
      || typeof row.quoteTime !== "string" || !/^\d{13}$/.test(row.quoteTime)) continue;
    const price = positivePrice(row.bid1);
    const exchangeAt = Number(row.quoteTime);
    if (price === null || exchangeAt <= 0 || exchangeAt > now + 60_000
      || exchangeAt <= (quotes.get(asset)?.exchangeAt ?? 0)) continue;
    quotes.set(asset, { asset, price, source: "bitgetRest", marketSource: "bitget", transport: "rest",
      sourceLabel: "Bitget", exchangeAt, receivedAt: Math.min(now, exchangeAt) });
  }
  return [...quotes.values()];
}

export function bitgetCooldown(status?: number, payload?: unknown): number {
  const code = (payload as { code?: unknown } | null)?.code;
  if (status === 403 || status === 401 || code === "40006") return 600_000;
  if (status === 429 || code === "429" || code === "25004") return 60_000;
  return 0;
}

export function utcDayStart(timestampMs: number): number;
export function utcDayStart(timestampMs: unknown): number | null;
export function utcDayStart(timestampMs: unknown): number | null {
  const value = finiteNumber(timestampMs);
  return value === null ? null : Math.floor(value / DAY_MS) * DAY_MS;
}

export function calculateUtcChange(price: unknown, openPrice: unknown): number | null {
  const current = positivePrice(price);
  const open = positivePrice(openPrice);
  return current === null || open === null ? null : ((current / open) - 1) * 100;
}

function marketSourceForQuoteSource(source: QuoteSource): MarketSource {
  if (source === "coinbaseRest") return "coinbase";
  if (source === "bybitRest") return "bybit";
  if (source === "gateRest") return "gate";
  if (source === "okxRest") return "okx";
  if (source === "bitgetRest") return "bitget";
  return source;
}

function isRestQuoteSource(source: string): source is RestQuoteSource {
  return (REST_QUOTE_SOURCE_IDS as string[]).includes(source);
}

function utcOpenSource(
  quoteOrSource: Quote | IncomingQuote | UtcOpenEvent | QuoteSource | MarketSource,
): MarketSource;
function utcOpenSource(quoteOrSource: unknown): MarketSource | null;
function utcOpenSource(quoteOrSource: unknown): MarketSource | null {
  if (
    quoteOrSource
    && typeof quoteOrSource === "object"
    && (quoteOrSource as Record<string, unknown>).marketSource
  ) {
    return (quoteOrSource as Record<string, unknown>).marketSource as MarketSource;
  }
  const source = quoteOrSource && typeof quoteOrSource === "object"
    ? (quoteOrSource as Record<string, unknown>).source
    : quoteOrSource;
  return typeof source === "string" && (QUOTE_SOURCE_IDS as string[]).includes(source)
    ? marketSourceForQuoteSource(source as QuoteSource)
    : null;
}

function utcOpenRetryDelay(attempt: number): number {
  return Math.min(2_000 * (2 ** Math.min(Math.max(0, attempt), 5)), 60_000);
}

export function parseCoinbaseUtcOpen(
  payload: unknown,
  dayStartMs: number,
  windowMs = DAY_MS,
): number | null {
  if (!Array.isArray(payload)) return null;
  const startSeconds = Math.floor(dayStartMs / 1_000);
  const endSeconds = Math.floor((dayStartMs + windowMs) / 1_000);
  const matching = payload
    .filter((candle) => (
      Array.isArray(candle)
      && finiteNumber(candle[0]) !== null
      && Number(candle[0]) >= startSeconds
      && Number(candle[0]) < endSeconds
      && positivePrice(candle[3]) !== null
    ))
    .sort((left, right) => Number(left[0]) - Number(right[0]));
  return matching.length > 0 ? positivePrice(matching[0][3]) : null;
}

export function parseBybitUtcOpen(payload: unknown, dayStartMs: number): number | null {
  const value = payload as Record<string, unknown> | null;
  const result = value && value.result as Record<string, unknown> | null;
  const candles = result && result.list;
  if (!value || value.retCode !== 0 || !Array.isArray(candles)) return null;
  for (const candle of candles) {
    if (
      Array.isArray(candle)
      && finiteNumber(candle[0]) === dayStartMs
      && positivePrice(candle[1]) !== null
    ) return positivePrice(candle[1]);
  }
  return null;
}

export function parseOkxUtcOpen(payload: unknown, dayStartMs: number): number | null {
  if (!payload || typeof payload !== "object") return null;
  const value = payload as Record<string, unknown>;
  if (value.code !== "0" || !Array.isArray(value.data)) return null;
  for (const candle of value.data) {
    if (Array.isArray(candle) && candle.length === 9 && finiteNumber(candle[0]) === dayStartMs
      && (candle[8] === "0" || candle[8] === "1") && positivePrice(candle[1]) !== null) {
      return positivePrice(candle[1]);
    }
  }
  return null;
}

export function parseGateUtcOpen(payload: unknown, dayStartMs: number): number | null {
  if (!Array.isArray(payload)) return null;
  const dayStartSeconds = Math.floor(dayStartMs / 1_000);
  for (const candle of payload) {
    if (
      candle
      && typeof candle === "object"
      && finiteNumber(candle.t) === dayStartSeconds
      && positivePrice(candle.o) !== null
    ) return positivePrice(candle.o);
  }
  return null;
}

export function parseBitstampUtcOpen(
  payload: unknown,
  dayStartMs: number,
  windowMs = DAY_MS,
): number | null {
  const value = payload as { data?: { ohlc?: unknown } } | null;
  const candles = value && value.data && value.data.ohlc;
  if (!Array.isArray(candles)) return null;
  const startSeconds = Math.floor(dayStartMs / 1_000);
  const endSeconds = Math.floor((dayStartMs + windowMs) / 1_000);
  const matching = candles
    .filter((candle) => (
      candle
      && typeof candle === "object"
      && finiteNumber(candle.timestamp) !== null
      && Number(candle.timestamp) >= startSeconds
      && Number(candle.timestamp) < endSeconds
      && positivePrice(candle.open) !== null
      && positivePrice(candle.volume) !== null
    ))
    .sort((left, right) => Number(left.timestamp) - Number(right.timestamp));
  return matching.length > 0 ? positivePrice(matching[0].open) : null;
}

function legacyKrakenUtcOpens(payload: unknown): Record<string, number | null> {
  const parsed: Record<string, number | null> = { BTC: null, ETH: null };
  const value = payload as Record<string, unknown> | null;
  if (
    !value
    || typeof value !== "object"
    || !Array.isArray(value.error)
    || value.error.length > 0
    || !value.result
    || typeof value.result !== "object"
  ) return parsed;

  for (const [key, entry] of Object.entries(value.result)) {
    if (!entry || typeof entry !== "object") continue;
    const result = entry as Record<string, unknown>;
    const normalized = key.toUpperCase().replace(/[^A-Z]/g, "");
    if (normalized.includes("ETH") && normalized.endsWith("USD")) {
      parsed.ETH = positivePrice(result.o);
    } else if (
      (normalized.includes("BTC") || normalized.includes("XBT"))
      && normalized.endsWith("USD")
    ) {
      parsed.BTC = positivePrice(result.o);
    }
  }
  return parsed;
}

export function parseKrakenUtcOpens(
  payload: unknown,
  products: ReadonlyMap<string, string> | readonly Product[] | null = null,
): Record<string, number | null> {
  if (!products) return legacyKrakenUtcOpens(payload);

  const targets = products instanceof Map
    ? products
    : new Map(
      (Array.isArray(products) ? products : [])
        .filter((product) => product && product.krakenSymbol)
        .map((product) => [product.krakenSymbol, product.id]),
    );
  const parsed: Record<string, number | null> = {};
  for (const asset of targets.values()) parsed[asset] = null;

  const value = payload as Record<string, unknown> | null;
  if (
    !value
    || typeof value !== "object"
    || !Array.isArray(value.error)
    || value.error.length > 0
    || !value.result
    || typeof value.result !== "object"
  ) return parsed;

  const normalizedTargets = new Map();
  for (const [symbol, asset] of targets.entries()) {
    normalizedTargets.set(String(symbol).toUpperCase(), asset);
  }
  for (const [key, entry] of Object.entries(value.result)) {
    if (!entry || typeof entry !== "object") continue;
    const asset = normalizedTargets.get(key.toUpperCase());
    if (!asset) continue;
    parsed[asset] = positivePrice((entry as Record<string, unknown>).o);
  }
  return parsed;
}

export function reconnectDelay(attempt: number, random: () => number = Math.random): number {
  const exponent = Math.min(Math.max(0, attempt), 6);
  const base = Math.min(500 * (2 ** exponent), 30_000);
  const jitter = 0.75 + random() * 0.5;
  return Math.round(base * jitter);
}

interface SelectableQuote {
  source: string;
  receivedAt: number;
}

export function selectQuote<T extends SelectableQuote>(
  sourceQuotes: Partial<Record<QuoteSource, T | null | undefined>> | null | undefined,
  now = Date.now(),
): (T & { stale: boolean }) | null {
  const quotes = Object.values(sourceQuotes || {}).filter((quote): quote is T => Boolean(quote));
  if (quotes.length === 0) return null;

  const preferred = sourceQuotes?.coinbase || sourceQuotes?.bybit || sourceQuotes?.okx;
  if (preferred && now - preferred.receivedAt <= PRIMARY_PREFERENCE_MS) {
    return { ...preferred, stale: false };
  }

  const freshWebSockets = quotes
    .filter((quote) => !isRestQuoteSource(quote.source))
    .filter((quote) => now - quote.receivedAt <= STALE_AFTER_MS)
    .sort(newestQuoteFirst);
  if (freshWebSockets.length > 0) return { ...freshWebSockets[0], stale: false };

  const freshRest = quotes
    .filter((quote) => isRestQuoteSource(quote.source))
    .filter((quote) => now - quote.receivedAt <= STALE_AFTER_MS)
    .sort(newestQuoteFirst);
  if (freshRest.length > 0) return { ...freshRest[0], stale: false };

  const newest = quotes.sort(newestQuoteFirst)[0];
  return { ...newest, stale: true };
}

class ResilientSocket {
  declare config: SourceConfig;
  declare WebSocketImpl: WebSocketConstructor;
  declare handlers: SocketHandlers;
  declare now: () => number;
  declare socket: WebSocketLike | null;
  declare status: SourceConnectionStatus;
  declare stopped: boolean;
  declare reconnectAttempt: number;
  declare lastMessageAt: number;
  declare openedAt: number;
  declare lastQuoteAt: Record<string, number>;
  declare openTimer: TimerHandle | null;
  declare watchdogTimer: TimerHandle | null;
  declare reconnectTimer: TimerHandle | null;
  declare subscriptionAckTimer: TimerHandle | null;
  declare pendingSubscriptionAcks: Set<string>;

  constructor(
    config: SourceConfig,
    WebSocketImpl: WebSocketConstructor,
    handlers: SocketHandlers,
    now: () => number = () => Date.now(),
  ) {
    this.config = config;
    this.WebSocketImpl = WebSocketImpl;
    this.handlers = handlers;
    this.now = now;
    this.socket = null;
    this.status = "idle";
    this.stopped = true;
    this.reconnectAttempt = 0;
    this.lastMessageAt = 0;
    this.openedAt = 0;
    this.lastQuoteAt = Object.fromEntries(config.assets.map((asset) => [asset, 0]));
    this.openTimer = null;
    this.watchdogTimer = null;
    this.reconnectTimer = null;
    this.subscriptionAckTimer = null;
    this.pendingSubscriptionAcks = new Set();
  }

  start(): void {
    if (!this.stopped) return;
    this.stopped = false;
    this.connect();
  }

  stop(): void {
    this.stopped = true;
    this.clearTimers();
    const socket = this.socket;
    this.socket = null;
    if (socket && socket.readyState < 2) {
      try {
        socket.close(1000, "monitor stopped");
      } catch {
        // The browser may reject close() while the handshake is still pending.
      }
    }
    this.setStatus("idle");
  }

  reconnectNow(): void {
    if (this.stopped) return;
    clearTimeout(this.reconnectTimer as TimerHandle);
    this.reconnectTimer = null;
    const socket = this.socket;
    if (socket && socket.readyState < 2) {
      try {
        socket.close(4001, "manual reconnect");
        return;
      } catch {
        // Fall through and open a fresh socket.
      }
    }
    if (socket && socket.readyState === 2) return;
    this.connect();
  }

  hasExpiredSentinelQuotes(now = this.now()): boolean {
    return this.config.sentinelAssets.some((asset) => {
      const lastQuoteAt = this.lastQuoteAt[asset] || this.openedAt;
      return now - lastQuoteAt > this.config.quoteTimeoutMs;
    });
  }

  connect(): void {
    if (this.stopped || this.socket) return;
    clearTimeout(this.reconnectTimer as TimerHandle);
    this.reconnectTimer = null;
    this.setStatus(this.reconnectAttempt === 0 ? "connecting" : "reconnecting");

    let socket: WebSocketLike;
    try {
      socket = new this.WebSocketImpl(this.config.url);
    } catch {
      this.scheduleReconnect();
      return;
    }

    this.socket = socket;
    this.openTimer = setTimeout(() => {
      if (socket === this.socket && socket.readyState !== 1) {
        try { socket.close(); } catch { /* no-op */ }
        this.socket = null;
        this.scheduleReconnect();
      }
    }, 12_000);

    socket.addEventListener("open", () => {
      if (socket !== this.socket || this.stopped) return;
      clearTimeout(this.openTimer as TimerHandle);
      this.openTimer = null;
      this.lastMessageAt = this.now();
      this.openedAt = this.lastMessageAt;
      for (const asset of this.config.assets) this.lastQuoteAt[asset] = 0;
      this.setStatus("open");

      for (const subscription of this.config.subscriptions) {
        socket.send(JSON.stringify(typeof subscription === "function" ? subscription() : subscription));
      }

      this.pendingSubscriptionAcks = new Set(this.config.subscriptionAckKeys || []);
      if (this.pendingSubscriptionAcks.size > 0) {
        this.subscriptionAckTimer = setTimeout(() => {
          if (socket === this.socket && socket.readyState === 1) {
            try { socket.close(4003, "subscription acknowledgement timeout"); } catch { /* no-op */ }
          }
        }, this.config.subscriptionAckTimeoutMs || 10_000);
      }

      this.watchdogTimer = setInterval(() => {
        if (socket !== this.socket || socket.readyState !== 1) return;
        const idleFor = this.now() - this.lastMessageAt;
        if (idleFor > this.config.idleTimeoutMs) {
          try { socket.close(4000, "feed timeout"); } catch { /* no-op */ }
          return;
        }
        // Custom products can legitimately go many seconds without a trade.
        // Only subscribed BTC/ETH sentinels may declare a shared ticker
        // subscription unhealthy; individual custom products become stale and
        // use the REST fallback without disrupting every other product.
        if (this.hasExpiredSentinelQuotes()) {
          try { socket.close(4002, "ticker timeout"); } catch { /* no-op */ }
          return;
        }
        if (this.config.pingMessage) {
          const ping = this.config.pingMessage();
          socket.send(typeof ping === "string" ? ping : JSON.stringify(ping));
        }
      }, 5_000);
    });

    socket.addEventListener("message", (event) => {
      if (socket !== this.socket || this.stopped) return;
      this.lastMessageAt = this.now();
      const events = this.config.parser(event.data, this.lastMessageAt);
      const quotes: QuoteOrUtcOpenEvent[] = [];
      let subscriptionFailed = false;
      for (const item of events) {
        if (item.kind === "subscriptionAck") {
          this.pendingSubscriptionAcks.delete(item.key);
          if (this.pendingSubscriptionAcks.size === 0) {
            clearTimeout(this.subscriptionAckTimer as TimerHandle);
            this.subscriptionAckTimer = null;
          }
        } else if (item.kind === "subscriptionError") {
          subscriptionFailed = true;
        } else {
          quotes.push(item);
        }
      }
      if (subscriptionFailed) {
        try { socket.close(4003, "subscription rejected"); } catch { /* no-op */ }
        return;
      }
      if (quotes.length > 0) {
        this.reconnectAttempt = 0;
        for (const item of quotes) {
          if (item.kind !== "utcOpen") this.lastQuoteAt[item.asset] = this.lastMessageAt;
        }
        this.handlers.onQuotes(quotes);
      }
    });

    socket.addEventListener("error", () => {
      if (socket !== this.socket || this.stopped) return;
      this.setStatus("reconnecting");
      try { socket.close(); } catch { /* close event or timeout will recover */ }
    });

    socket.addEventListener("close", () => {
      if (socket !== this.socket) return;
      this.socket = null;
      clearTimeout(this.openTimer as TimerHandle);
      clearInterval(this.watchdogTimer as TimerHandle);
      clearTimeout(this.subscriptionAckTimer as TimerHandle);
      this.openTimer = null;
      this.watchdogTimer = null;
      this.subscriptionAckTimer = null;
      this.pendingSubscriptionAcks.clear();
      if (!this.stopped) this.scheduleReconnect();
    });
  }

  scheduleReconnect(): void {
    if (this.stopped || this.reconnectTimer) return;
    this.setStatus("reconnecting");
    const delay = reconnectDelay(this.reconnectAttempt);
    this.reconnectAttempt += 1;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      this.connect();
    }, delay);
  }

  setStatus(status: SourceConnectionStatus): void {
    if (status === this.status) return;
    this.status = status;
    this.handlers.onStatus(this.config.id, status);
  }

  clearTimers(): void {
    clearTimeout(this.openTimer as TimerHandle);
    clearTimeout(this.reconnectTimer as TimerHandle);
    clearInterval(this.watchdogTimer as TimerHandle);
    clearTimeout(this.subscriptionAckTimer as TimerHandle);
    this.openTimer = null;
    this.reconnectTimer = null;
    this.watchdogTimer = null;
    this.subscriptionAckTimer = null;
    this.pendingSubscriptionAcks.clear();
  }
}

function buildSourceConfigs(subscriptions: Subscriptions): SourceConfig[] {
  const coinbaseProducts = Array.from(subscriptions.coinbase.values());
  const coinbaseMapping = new Map(coinbaseProducts.map((product) => [product.id, product.id]));
  const krakenProducts = Array.from(subscriptions.kraken.values()) as Array<
    Product & { krakenSymbol: string }
  >;
  const krakenMapping = new Map(
    krakenProducts.map((product) => [product.krakenSymbol, product.id]),
  );
  const sentinelIds = ["BTC-USD", "ETH-USD"];
  const bitstampProducts = Array.from(subscriptions.bitstamp.values()) as Array<
    Product & { bitstampSymbol: string }
  >;
  const bitstampMapping = new Map(
    bitstampProducts.map((product) => [product.bitstampSymbol, product.id]),
  );
  const bitfinexProducts = Array.from(subscriptions.bitfinex.values()) as Array<
    Product & { bitfinexSymbol: string }
  >;
  const bitfinexMapping = new Map(
    bitfinexProducts.map((product) => [product.bitfinexSymbol, product.id]),
  );
  const bybitProducts = Array.from(subscriptions.bybit.values()) as Array<
    Product & { bybitSymbol: string }
  >;
  const bybitMapping = new Map(
    bybitProducts.map((product) => [product.bybitSymbol, product.id]),
  );
  const gateProducts = Array.from(subscriptions.gate.values()) as Array<
    Product & { gateSymbol: string }
  >;
  const gateMapping = new Map(
    gateProducts.map((product) => [product.gateSymbol, product.id]),
  );
  const bitfinexSubscriptions: Array<{
    event: "subscribe";
    channel: "trades";
    symbol: string;
  } | {
    event: "subscribe";
    channel: "candles";
    key: string;
  }> = [];
  for (const product of bitfinexProducts) {
    bitfinexSubscriptions.push(
      {
        event: "subscribe",
        channel: "trades",
        symbol: product.bitfinexSymbol,
      },
      {
        event: "subscribe",
        channel: "candles",
        key: `trade:1D:${product.bitfinexSymbol}`,
      },
    );
  }

  const configs: SourceConfig[] = [];

  const okxProducts = Array.from(subscriptions.okx.values());
  // Batch arguments within one connection: do not burst past OKX's per-IP
  // connection limit when restoring a long watchlist.
  if (okxProducts.length > 0) {
    const group = okxProducts;
    const mapping = new Map(group.map((product) => [getOkxSymbol(product)!, product.id]));
    const subscriptions = [];
    const symbols = [...mapping.keys()];
    for (let offset = 0; offset < symbols.length; offset += 100) {
      subscriptions.push({ op: "subscribe", args: symbols.slice(offset, offset + 100).map((instId) => ({ channel: "tickers", instId })) });
    }
    configs.push({
      id: "okx", label: "OKX", url: "wss://ws.okx.com/ws/v5/public",
      subscriptions,
      parser: (raw, receivedAt) => parseOkxMessage(raw, receivedAt, mapping),
      subscriptionAckKeys: [...mapping.keys()].map((symbol) => `okx:tickers:${symbol}`),
      subscriptionAckTimeoutMs: 10_000,
      idleTimeoutMs: 25_000, quoteTimeoutMs: 30_000,
      assets: group.map((product) => product.id), sentinelAssets: [],
      pingMessage: () => "ping",
    });
  }

  if (coinbaseProducts.length > 0) {
    configs.push({
      id: "coinbase",
      label: "Coinbase",
      url: "wss://advanced-trade-ws.coinbase.com",
      subscriptions: [
        {
          type: "subscribe",
          product_ids: coinbaseProducts.map((product) => product.id),
          channel: "ticker",
        },
        { type: "subscribe", channel: "heartbeats" },
      ],
      parser: (raw, receivedAt) => parseCoinbaseMessage(raw, receivedAt, coinbaseMapping),
      idleTimeoutMs: 10_000,
      quoteTimeoutMs: 20_000,
      assets: coinbaseProducts.map((product) => product.id),
      sentinelAssets: sentinelIds.filter((id) => coinbaseProducts.some((product) => product.id === id)),
    });
  }

  if (krakenProducts.length > 0) {
    configs.push({
      id: "kraken",
      label: "Kraken",
      url: "wss://ws.kraken.com/v2",
      subscriptions: [{
        method: "subscribe",
        params: {
          channel: "ticker",
          symbol: krakenProducts.map((product) => product.krakenSymbol),
          event_trigger: "trades",
          snapshot: true,
        },
        req_id: 1,
      }],
      parser: (raw, receivedAt) => parseKrakenMessage(raw, receivedAt, krakenMapping),
      idleTimeoutMs: 10_000,
      quoteTimeoutMs: 20_000,
      assets: krakenProducts.map((product) => product.id),
      sentinelAssets: sentinelIds.filter((id) => krakenProducts.some((product) => product.id === id)),
      pingMessage: () => ({ method: "ping", req_id: Date.now() % 2_147_483_647 }),
    });
  }

  if (bybitProducts.length > 0) {
    configs.push({
      id: "bybit",
      label: "Bybit Perp",
      url: "wss://stream.bybit.com/v5/public/linear",
      subscriptions: [{
        op: "subscribe",
        args: bybitProducts.map((product) => `tickers.${product.bybitSymbol}`),
      }],
      parser: (raw, receivedAt) => parseBybitMessage(raw, receivedAt, bybitMapping),
      subscriptionAckKeys: ["bybit:tickers"],
      subscriptionAckTimeoutMs: 10_000,
      idleTimeoutMs: 35_000,
      quoteTimeoutMs: 30_000,
      assets: bybitProducts.map((product) => product.id),
      sentinelAssets: [],
      pingMessage: () => ({ op: "ping" }),
    });
  }

  if (gateProducts.length > 0) {
    configs.push({
      id: "gate",
      label: "Gate Perp",
      url: "wss://fx-ws.gateio.ws/v4/ws/usdt",
      subscriptions: [() => ({
        time: Math.floor(Date.now() / 1_000),
        channel: "futures.tickers",
        event: "subscribe",
        payload: gateProducts.map((product) => product.gateSymbol),
      })],
      parser: (raw, receivedAt) => parseGateMessage(raw, receivedAt, gateMapping),
      subscriptionAckKeys: ["gate:tickers"],
      subscriptionAckTimeoutMs: 10_000,
      idleTimeoutMs: 35_000,
      quoteTimeoutMs: 30_000,
      assets: gateProducts.map((product) => product.id),
      sentinelAssets: [],
    });
  }

  if (bitstampProducts.length > 0) {
    configs.push({
      id: "bitstamp",
      label: "Bitstamp",
      url: "wss://ws.bitstamp.net",
      subscriptions: bitstampProducts.map((product) => ({
        event: "bts:subscribe",
        data: { channel: `live_trades_${product.bitstampSymbol}` },
      })),
      parser: (raw, receivedAt) => parseBitstampMessage(raw, receivedAt, bitstampMapping),
      idleTimeoutMs: 30_000,
      quoteTimeoutMs: 30_000,
      assets: bitstampProducts.map((product) => product.id),
      sentinelAssets: sentinelIds.filter((id) => (
        bitstampProducts.some((product) => product.id === id)
      )),
    });
  }

  if (bitfinexProducts.length > 0) {
    configs.push({
      id: "bitfinex",
      label: "Bitfinex",
      url: "wss://api-pub.bitfinex.com/ws/2",
      subscriptions: bitfinexSubscriptions,
      parser: createBitfinexTradesParser(bitfinexMapping),
      subscriptionAckKeys: bitfinexSubscriptions.map((subscription) => (
        subscription.channel === "trades"
          ? `trades:${subscription.symbol}`
          : `candles:${subscription.key}`
      )),
      subscriptionAckTimeoutMs: 10_000,
      idleTimeoutMs: 30_000,
      quoteTimeoutMs: 30_000,
      assets: bitfinexProducts.map((product) => product.id),
      sentinelAssets: sentinelIds.filter((id) => (
        bitfinexProducts.some((product) => product.id === id)
      )),
    });
  }

  return configs;
}

/** Opens only the frozen chart market, reusing the monitor's socket recovery. */
export function createExactPriceSocket({
  product,
  marketSource,
  onQuotes,
  WebSocketImpl = globalThis.WebSocket as unknown as WebSocketConstructor,
  now = () => Date.now(),
}: ExactPriceSocketOptions): ExactPriceSocket {
  if (marketSource !== "coinbase" && marketSource !== "bybit" && marketSource !== "gate" && marketSource !== "okx") {
    throw new TypeError("Unsupported exact price source");
  }
  const frozen = { ...product };
  if (marketSource === "coinbase") {
    if (frozen.marketType === "perpetual" || frozen.quoteCurrency === "USDT"
      || frozen.assetClass === "equity" || !/^[A-Z0-9][A-Z0-9._-]{0,63}-USD$/.test(frozen.id)) {
      throw new TypeError("Coinbase requires a real USD spot product");
    }
  } else if (marketSource === "okx") {
    if (!getOkxSymbol(frozen)) throw new TypeError("Missing exact OKX USDT symbol");
  } else {
    const match = /^([A-Z0-9][A-Z0-9.]{0,39})-USDT-PERP$/.exec(frozen.id);
    if (!match || frozen.marketType !== "perpetual" || frozen.quoteCurrency !== "USDT"
      || frozen.assetClass !== "equity") {
      throw new TypeError("An exact stock-related USDT perpetual is required");
    }
    if (marketSource === "bybit"
      && (typeof frozen.bybitSymbol !== "string" || !/^[A-Z0-9]{2,80}USDT$/.test(frozen.bybitSymbol))) {
      throw new TypeError("Missing exact Bybit symbol");
    }
    if (marketSource === "gate"
      && (typeof frozen.gateSymbol !== "string" || !/^[A-Z0-9]{1,80}_USDT$/.test(frozen.gateSymbol)
        || frozen.gateSymbol !== `${match[1]}_USDT`)) {
      throw new TypeError("Missing exact Gate symbol");
    }
  }
  if (!WebSocketImpl) throw new Error("WebSocket is not available in this runtime");
  // Building configurations is side-effect free; only this source gets a socket.
  const config = buildSourceConfigs(collectSubscriptions([frozen])).find((entry) => entry.id === marketSource);
  if (!config) throw new TypeError("Product is unavailable on this exchange");
  const connection = new ResilientSocket(config, WebSocketImpl, {
    onQuotes: (quotes) => onQuotes(quotes.filter((quote): quote is Quote => (
      quote.kind !== "utcOpen" && quote.asset === frozen.id && quote.marketSource === marketSource
    ))),
    onStatus: () => {},
  }, now);
  return {
    start: () => connection.start(),
    stop: () => connection.stop(),
    reconnectNow: () => connection.reconnectNow(),
  };
}

export class PriceFeed {
  declare WebSocketImpl: WebSocketConstructor;
  declare now: () => number;
  declare utcOpenTimeoutMs: number;
  declare utcOpenRetryDelay: (attempt: number) => number;
  declare listeners: Set<(state: PriceFeedState) => void>;
  declare started: boolean;
  declare revision: number;
  declare staleTimer: TimerHandle | null;
  declare restTimer: TimerHandle | null;
  declare restRequest: AbortController | null;
  private bitgetRequest: AbortController | null = null;
  private bitgetRetryAt = 0;
  private bitgetOpenAt = 0;
  declare fetchImpl: FetchImpl | null;
  declare sourceStatus: Record<QuoteSource, SourceConnectionStatus>;
  declare utcOpenDay: Record<MarketSource, number | null>;
  declare utcOpenRequests: Record<MarketSource, Promise<void> | null>;
  declare utcOpenControllers: Record<MarketSource, AbortController | null>;
  declare utcOpenPending: Record<MarketSource, Set<string>>;
  declare utcOpenRetryTimers: Record<MarketSource, TimerHandle | null>;
  declare utcOpenRetryTimerAt: Record<MarketSource, number>;
  declare products: Product[];
  declare subscriptions: Subscriptions;
  declare rowTransports: Map<Product, QuoteSource[]>;
  declare productIdBySymbol: Map<string, string>;
  declare quotes: Record<string, SourceQuotes>;
  declare utcOpens: Record<MarketSource, Record<string, UtcOpenRecord | null>>;
  declare utcOpenRetryAt: Record<MarketSource, Record<string, number>>;
  declare utcOpenRetryAttempt: Record<MarketSource, Record<string, number>>;
  declare connections: ResilientSocket[];

  constructor({
    WebSocketImpl = globalThis.WebSocket as unknown as WebSocketConstructor,
    fetchImpl = typeof globalThis.fetch === "function"
      ? globalThis.fetch.bind(globalThis) as FetchImpl
      : null,
    now = () => Date.now(),
    utcOpenTimeoutMs = 8_000,
    utcOpenRetryDelayImpl = utcOpenRetryDelay,
    products = DEFAULT_PRODUCTS,
  }: PriceFeedOptions = {}) {
    this.WebSocketImpl = WebSocketImpl;
    this.now = now;
    this.utcOpenTimeoutMs = utcOpenTimeoutMs;
    this.utcOpenRetryDelay = typeof utcOpenRetryDelayImpl === "function"
      ? utcOpenRetryDelayImpl
      : utcOpenRetryDelay;
    this.listeners = new Set();
    this.started = false;
    this.revision = 0;
    this.staleTimer = null;
    this.restTimer = null;
    this.restRequest = null;
    this.fetchImpl = fetchImpl;
    this.sourceStatus = Object.fromEntries(
      QUOTE_SOURCE_IDS.map((source) => [source, "idle"]),
    ) as Record<QuoteSource, SourceConnectionStatus>;
    this.utcOpenDay = Object.fromEntries(
      MARKET_VENUES.map((source) => [source, null]),
    ) as Record<MarketSource, number | null>;
    this.utcOpenRequests = Object.fromEntries(
      MARKET_VENUES.map((source) => [source, null]),
    ) as Record<MarketSource, Promise<void> | null>;
    this.utcOpenControllers = Object.fromEntries(
      MARKET_VENUES.map((source) => [source, null]),
    ) as Record<MarketSource, AbortController | null>;
    this.utcOpenPending = Object.fromEntries(
      MARKET_VENUES.map((source) => [source, new Set()]),
    ) as Record<MarketSource, Set<string>>;
    this.utcOpenRetryTimers = Object.fromEntries(
      MARKET_VENUES.map((source) => [source, null]),
    ) as Record<MarketSource, TimerHandle | null>;
    this.utcOpenRetryTimerAt = Object.fromEntries(
      MARKET_VENUES.map((source) => [source, 0]),
    ) as Record<MarketSource, number>;
    this.products = [];
    this.subscriptions = collectSubscriptions([]);
    this.productIdBySymbol = new Map();
    this.quotes = {};
    this.utcOpens = Object.fromEntries(
      MARKET_VENUES.map((source) => [source, {}]),
    ) as Record<MarketSource, Record<string, UtcOpenRecord | null>>;
    this.utcOpenRetryAt = Object.fromEntries(
      MARKET_VENUES.map((source) => [source, {}]),
    ) as Record<MarketSource, Record<string, number>>;
    this.utcOpenRetryAttempt = Object.fromEntries(
      MARKET_VENUES.map((source) => [source, {}]),
    ) as Record<MarketSource, Record<string, number>>;
    this.applyProducts(normalizeProducts(products), false);
    this.connections = this.createConnections();
  }

  createConnections(): ResilientSocket[] {
    const configs = buildSourceConfigs(this.subscriptions);
    if (configs.length && !this.WebSocketImpl) throw new Error("WebSocket is not available in this runtime");
    return configs.map((source) => new ResilientSocket(
      source,
      this.WebSocketImpl,
      {
        onQuotes: (quotes) => this.handleQuotes(quotes),
        onStatus: (id, status) => this.handleStatus(id, status),
      },
      this.now,
    ));
  }

  applyProducts(products: Product[], preserve: boolean, subscriptions = collectSubscriptions(products)): void {
    const previous = this.subscriptions;
    const previousQuotes = this.quotes;
    const previousOpens = this.utcOpens;
    const previousRetryAt = this.utcOpenRetryAt;
    const previousRetryAttempt = this.utcOpenRetryAttempt;

    this.products = products;
    this.subscriptions = subscriptions;
    this.rowTransports = new Map(products.map((product) => {
      const markets = MARKET_VENUES.filter((source) => {
        const subscription = subscriptions[source].get(product.id);
        return subscription && venueInstrument(product, source) === venueInstrument(subscription, source);
      });
      return [product, QUOTE_SOURCE_IDS.filter((transport) => markets.includes(marketSourceForQuoteSource(transport)))];
    }));
    this.productIdBySymbol = new Map();
    for (const product of products) {
      if (!this.productIdBySymbol.has(product.symbol)) {
        this.productIdBySymbol.set(product.symbol, product.id);
      }
    }

    this.quotes = {};
    this.utcOpens = Object.fromEntries(
      MARKET_VENUES.map((source) => [source, {}]),
    ) as Record<MarketSource, Record<string, UtcOpenRecord | null>>;
    this.utcOpenRetryAt = Object.fromEntries(
      MARKET_VENUES.map((source) => [source, {}]),
    ) as Record<MarketSource, Record<string, number>>;
    this.utcOpenRetryAttempt = Object.fromEntries(
      MARKET_VENUES.map((source) => [source, {}]),
    ) as Record<MarketSource, Record<string, number>>;

    for (const id of new Set(products.map((product) => product.id))) {
      const oldQuotes = preserve ? previousQuotes[id] : null;
      const sameSourcePair = Object.fromEntries(MARKET_VENUES.map((source) => [
        source,
        previous[source].has(id) && subscriptions[source].has(id)
          && venueInstrument(previous[source].get(id)!, source) === venueInstrument(subscriptions[source].get(id)!, source),
      ]));
      this.quotes[id] = Object.fromEntries(QUOTE_SOURCE_IDS.map((source) => {
        const marketSource = marketSourceForQuoteSource(source);
        const mayPreserve = sameSourcePair[marketSource];
        return [source, oldQuotes && mayPreserve ? oldQuotes[source] || null : null];
      }));

      for (const source of MARKET_VENUES) {
        const mayPreserve = sameSourcePair[source];
        this.utcOpens[source][id] = preserve && mayPreserve && previousOpens[source]
          ? previousOpens[source][id] || null
          : null;
        this.utcOpenRetryAt[source][id] = preserve && mayPreserve && previousRetryAt[source]
          ? previousRetryAt[source][id] || 0
          : 0;
        this.utcOpenRetryAttempt[source][id] = preserve
          && mayPreserve
          && previousRetryAttempt[source]
          ? previousRetryAttempt[source][id] || 0
          : 0;
      }
    }
  }

  subscribe(listener: (state: PriceFeedState) => void): () => boolean {
    this.listeners.add(listener);
    listener(this.getState());
    return () => this.listeners.delete(listener);
  }

  start(): void {
    if (this.started) return;
    this.started = true;
    if (this.connections.length === 0 && !this.subscriptions.bitget.size) return;
    for (const connection of this.connections) connection.start();
    this.staleTimer = setInterval(() => this.emit(), 1_000);
    this.restTimer = setInterval(() => void this.pollRestFallback(), REST_FALLBACK_INTERVAL_MS);
    void this.pollRestFallback();
  }

  stop(): void {
    if (!this.started) return;
    this.started = false;
    this.revision += 1;
    clearInterval(this.staleTimer as TimerHandle);
    clearInterval(this.restTimer as TimerHandle);
    this.staleTimer = null;
    this.restTimer = null;
    this.abortRequests();
    for (const connection of this.connections) connection.stop();
  }

  abortRequests(): void {
    this.bitgetRequest?.abort();
    this.bitgetRequest = null;
    if (this.restRequest) this.restRequest.abort();
    this.restRequest = null;
    for (const source of MARKET_VENUES) {
      if (this.utcOpenControllers[source]) this.utcOpenControllers[source].abort();
      clearTimeout(this.utcOpenRetryTimers[source] as TimerHandle);
      this.utcOpenControllers[source] = null;
      this.utcOpenRequests[source] = null;
      this.utcOpenRetryTimers[source] = null;
      this.utcOpenRetryTimerAt[source] = 0;
      this.utcOpenPending[source].clear();
    }
  }

  setProducts(products: readonly Product[]): void {
    const nextProducts = normalizeProducts(products);
    const subscriptions = collectSubscriptions(nextProducts);
    if (sameSubscriptions(this.subscriptions, subscriptions)) {
      this.applyProducts(nextProducts, true, subscriptions);
      this.emit();
      return;
    }

    const wasStarted = this.started;
    // Closing sockets emits status synchronously. Publish those updates against the new rows.
    this.applyProducts(nextProducts, true, subscriptions);
    this.stop();
    for (const source of REST_QUOTE_SOURCE_IDS) this.sourceStatus[source] = "idle";
    this.connections = this.createConnections();

    if (wasStarted) this.start();
    this.emit();
  }

  reconnectAll(): void {
    for (const connection of this.connections) connection.reconnectNow();
    void this.pollRestFallback();
  }

  async pollRestFallback(): Promise<void> {
    await Promise.all([this.pollBitget(), this.pollSocketFallbacks()]);
  }

  // CFD has its own public REST feed. A single snapshot serves the whole FX list,
  // independently of the per-instrument fallback queue for socket-based markets.
  private async pollBitget(): Promise<void> {
    if (!this.started || !this.fetchImpl || this.bitgetRequest || this.now() < this.bitgetRetryAt) return;
    const products = [...this.subscriptions.bitget.values()];
    if (!products.length) return;
    const request = new AbortController();
    this.bitgetRequest = request;
    const timeout = setTimeout(() => request.abort(), 8_000);
    this.sourceStatus.bitgetRest = "connecting";
    try {
      const url = products.length === 1
        ? BITGET_TICKERS_ENDPOINT + "?symbol=" + encodeURIComponent(getBitgetSymbol(products[0])!)
        : BITGET_TICKERS_ENDPOINT;
      const response = await this.fetchImpl(url, {
        signal: request.signal, cache: "no-store", headers: { Accept: "application/json" },
      });
      if (request.signal.aborted) return;
      const payload = response.ok ? await response.json() : null;
      if (request.signal.aborted) return;
      const cooldown = bitgetCooldown(response.status, payload);
      if (cooldown) this.bitgetRetryAt = Math.max(this.bitgetRetryAt, this.now() + cooldown);
      const quotes = parseBitgetTickers(products, payload, this.now());
      if (!quotes.length) throw new Error("No valid Bitget CFD quotes");
      this.sourceStatus.bitgetRest = "open";
      this.handleQuotes(quotes);
    } catch {
      // Keep the last exchange timestamp. Failed polls cannot renew a stale quote.
    } finally {
      clearTimeout(timeout);
      if (this.bitgetRequest === request) {
        this.bitgetRequest = null;
        if (this.sourceStatus.bitgetRest === "connecting") this.handleStatus("bitgetRest", "reconnecting");
      }
    }
  }

  private async pollSocketFallbacks(): Promise<void> {
    if (!this.started || !this.fetchImpl || this.restRequest) return;

    const now = this.now();
    const requests = new Map<string, { source: RestQuoteSource; product: Product }>();
    for (const product of this.products) {
      const transports = this.rowTransports.get(product)!;
      const freshSocket = transports.some((source) => {
        const quote = this.quotes[product.id][source];
        return !isRestQuoteSource(source) && quote && now - quote.receivedAt <= STALE_AFTER_MS;
      });
      if (freshSocket) continue;
      for (const source of transports) {
        if (source !== "bitgetRest" && isRestQuoteSource(source)) requests.set(source + ":" + product.id, { source, product });
      }
    }
    if (requests.size === 0) {
      for (const source of REST_FALLBACK_SOURCES) this.sourceStatus[source] = "idle";
      this.emit();
      return;
    }
    const controller = new AbortController();
    const revision = this.revision;
    this.restRequest = controller;
    const work = Array.from(requests.values());
    const attemptedSources = new Set(work.map((request) => request.source));
    for (const source of REST_FALLBACK_SOURCES) {
      this.sourceStatus[source] = attemptedSources.has(source) ? "connecting" : "idle";
    }
    this.emit();
    const timeout = setTimeout(() => controller.abort(), 8_000);

    try {
      const fetchedAt = this.now();
      const results = await mapWithConcurrency(work, REST_CONCURRENCY, async ({ source, product }) => {
        try {
          let url: string;
          if (source === "coinbaseRest") {
            url = `${COINBASE_API_ROOT}/${encodeURIComponent(product.id)}/ticker`;
          } else if (source === "bybitRest") {
            url = `${BYBIT_API_ROOT}/tickers?category=linear`
              + `&symbol=${encodeURIComponent(product.bybitSymbol as string)}`;
          } else if (source === "okxRest") {
            url = `${OKX_API_ROOT}/ticker?instId=${encodeURIComponent(product.okxSymbol as string)}`;
          } else {
            url = `${GATE_API_ROOT}/tickers?contract=${encodeURIComponent(product.gateSymbol as string)}`;
          }
          const response = await this.fetchImpl!(url, {
            signal: controller.signal,
            cache: "no-store",
            headers: { Accept: "application/json" },
          });
          if (!response.ok) throw new Error(`REST ${response.status}`);
          const payload = await response.json();
          const quote = source === "coinbaseRest"
            ? parseRestTicker(product.id, payload, fetchedAt)
            : source === "bybitRest"
              ? parseBybitRestTicker(product.id, payload, fetchedAt, product.bybitSymbol || null)
              : source === "okxRest"
                ? parseOkxRestTicker(product.id, payload, fetchedAt, product.okxSymbol || null)
              : parseGateRestTicker(product.id, payload, fetchedAt, product.gateSymbol || null);
          return { source, quote };
        } catch {
          return { source, quote: null };
        }
      });
      if (!this.started || revision !== this.revision) return;
      const quotes = results.map((result) => result.quote).filter(Boolean) as Quote[];
      const successfulSources = new Set(
        results.filter((result) => result.quote).map((result) => result.source),
      );
      if (quotes.length > 0) this.handleQuotes(quotes);
      for (const source of attemptedSources) {
        this.sourceStatus[source] = successfulSources.has(source) ? "open" : "reconnecting";
      }
      this.emit();
    } catch {
      if (this.started && revision === this.revision) {
        for (const source of attemptedSources) this.sourceStatus[source] = "reconnecting";
        this.emit();
      }
    } finally {
      clearTimeout(timeout);
      if (this.restRequest === controller) this.restRequest = null;
    }
  }

  resetUtcOpenDay(source: MarketSource, dayStart: number, exchangeAt: number): void {
    if (this.utcOpenControllers[source]) this.utcOpenControllers[source].abort();
    clearTimeout(this.utcOpenRetryTimers[source] as TimerHandle);
    this.utcOpenControllers[source] = null;
    this.utcOpenRequests[source] = null;
    this.utcOpenRetryTimers[source] = null;
    this.utcOpenRetryTimerAt[source] = 0;
    this.utcOpenPending[source].clear();
    this.utcOpenDay[source] = dayStart;
    const millisecondsIntoDay = Math.max(0, exchangeAt - dayStart);
    const firstRetryAt = this.now() + Math.max(0, 2_000 - millisecondsIntoDay);
    for (const product of this.products) {
      this.utcOpens[source][product.id] = null;
      this.utcOpenRetryAttempt[source][product.id] = 0;
      this.utcOpenRetryAt[source][product.id] = firstRetryAt;
    }
  }

  ensureUtcOpen(quote: Quote): void {
    this.ensureUtcOpens([quote]);
  }

  quotesForRow(product: Product): SourceQuotes {
    const quotes: SourceQuotes = {};
    const cached = this.quotes[product.id];
    for (const source of this.rowTransports.get(product)!) quotes[source] = cached[source];
    return quotes;
  }

  ensureSelectedUtcOpens(): void {
    const now = this.now();
    const selected = [];
    for (const product of this.products) {
      const quote = selectQuote(this.quotesForRow(product), now);
      if (quote) selected.push(quote);
    }
    this.ensureUtcOpens(selected);
  }

  ensureUtcOpens(quotes: readonly Quote[]): void {
    if (!this.started || !this.fetchImpl) return;
    const currentDayStart = utcDayStart(this.now());
    const touchedSources = new Set<MarketSource>();

    for (const quote of quotes) {
      const productId = this.resolveProductId(quote.asset);
      const source = utcOpenSource(quote);
      if (
        !productId || !isMarketVenue(source) || !this.subscriptions[source].has(productId)
      ) continue;

      const dayStart = utcDayStart(quote.exchangeAt);
      if (dayStart === null || dayStart !== currentDayStart) continue;
      // Bitfinex sends the UTC daily candle on the same public socket as
      // trades. Its REST API does not expose browser CORS, so the WebView must
      // not attempt a REST candle request for this source.
      if (source === "bitfinex") continue;
      const trackedDay = this.utcOpenDay[source];
      if (trackedDay === null || dayStart > trackedDay) {
        this.resetUtcOpenDay(source, dayStart, quote.exchangeAt);
      } else if (dayStart < trackedDay) {
        continue;
      }

      const record = this.utcOpens[source][productId];
      if (!record || record.dayStart !== dayStart) {
        this.utcOpenPending[source].add(productId);
        touchedSources.add(source);
      }
    }

    for (const source of touchedSources) {
      this.drainUtcOpen(source, this.utcOpenDay[source] as number);
    }
  }

  scheduleUtcOpenRetry(
    source: MarketSource,
    dayStart: number,
    revision = this.revision,
  ): void {
    if (
      !this.started
      || revision !== this.revision
      || this.utcOpenDay[source] !== dayStart
    ) return;

    let nextRetryAt = Number.POSITIVE_INFINITY;
    for (const productId of Array.from(this.utcOpenPending[source])) {
      const product = this.subscriptions[source].get(productId);
      const record = this.utcOpens[source][productId];
      if (
        !product
        || (record && record.dayStart === dayStart)
      ) {
        this.utcOpenPending[source].delete(productId);
        continue;
      }
      nextRetryAt = Math.min(
        nextRetryAt,
        this.utcOpenRetryAt[source][productId] || 0,
      );
    }

    clearTimeout(this.utcOpenRetryTimers[source] as TimerHandle);
    this.utcOpenRetryTimers[source] = null;
    this.utcOpenRetryTimerAt[source] = 0;
    if (!Number.isFinite(nextRetryAt)) return;
    if (source === "bitget") nextRetryAt = Math.max(nextRetryAt, this.bitgetOpenAt, this.bitgetRetryAt);

    const delay = Math.max(0, nextRetryAt - this.now());
    this.utcOpenRetryTimerAt[source] = nextRetryAt;
    this.utcOpenRetryTimers[source] = setTimeout(() => {
      this.utcOpenRetryTimers[source] = null;
      this.utcOpenRetryTimerAt[source] = 0;
      if (
        !this.started
        || revision !== this.revision
        || this.utcOpenDay[source] !== dayStart
      ) return;
      this.drainUtcOpen(source, dayStart);
    }, delay);
  }

  drainUtcOpen(source: MarketSource, dayStart: number): void {
    if (
      !this.started
      || !this.fetchImpl
      || this.utcOpenRequests[source]
      || this.utcOpenDay[source] !== dayStart
    ) return;

    const now = this.now();
    if (source === "bitget" && now < Math.max(this.bitgetOpenAt, this.bitgetRetryAt)) {
      this.scheduleUtcOpenRetry(source, dayStart);
      return;
    }
    const productIds: string[] = [];
    for (const productId of this.utcOpenPending[source]) {
      const product = this.subscriptions[source].get(productId);
      const record = this.utcOpens[source][productId];
      if (
        product
        && (!record || record.dayStart !== dayStart)
        && now >= (this.utcOpenRetryAt[source][productId] || 0)
      ) productIds.push(productId);
      // Keep startup and UTC rollover below the public market rate limit,
      // leaving headroom for the visible chart, even with every FX pair selected.
      if (source === "bitget" && productIds.length === REST_CONCURRENCY) break;
    }
    for (const productId of productIds) this.utcOpenPending[source].delete(productId);
    if (productIds.length === 0) {
      this.scheduleUtcOpenRetry(source, dayStart);
      return;
    }

    if (source === "bitget") this.bitgetOpenAt = now + 1_000;
    const requestedProducts = productIds
      .map((id) => this.subscriptions[source].get(id))
      .filter(Boolean) as Product[];
    const controller = new AbortController();
    const revision = this.revision;
    this.utcOpenControllers[source] = controller;
    const timeout = setTimeout(() => controller.abort(), this.utcOpenTimeoutMs);
    const request = this.fetchUtcOpens(source, dayStart, requestedProducts, controller)
      .then((opens) => this.commitUtcOpens(
        source,
        dayStart,
        opens,
        productIds,
        revision,
      ))
      .catch(() => this.deferUtcOpenRetry(source, dayStart, productIds, revision))
      .finally(() => {
        clearTimeout(timeout);
        if (this.utcOpenRequests[source] === request) {
          this.utcOpenRequests[source] = null;
          this.utcOpenControllers[source] = null;
          if (this.utcOpenPending[source].size > 0) {
            this.drainUtcOpen(source, dayStart);
          }
        }
      });
    this.utcOpenRequests[source] = request;
  }

  async fetchUtcOpens(
    source: MarketSource,
    dayStart: number,
    products: readonly Product[],
    controller: AbortController,
  ): Promise<Record<string, number | null>> {
    const options: RequestInit = {
      signal: controller.signal,
      cache: "no-store",
      headers: { Accept: "application/json" },
    };

    if (source === "bitget") {
      const results = await mapWithConcurrency<Product, [string, number | null]>(
        products, REST_CONCURRENCY, async (product) => {
          try {
            const symbol = getBitgetSymbol(product);
            if (!symbol) return [product.id, null];
            const response = await this.fetchImpl!(bitgetCandlesUrl(symbol, "1d", 2), options);
            const payload = response.ok ? await response.json() : null;
            if (controller.signal.aborted) return [product.id, null];
            const cooldown = bitgetCooldown(response.status, payload);
            if (cooldown) this.bitgetRetryAt = Math.max(this.bitgetRetryAt, this.now() + cooldown);
            const candle = parseBitgetCandles(payload, "1d").find(row => row.openTime === dayStart);
            return [product.id, candle?.open ?? null];
          } catch { return [product.id, null]; }
        });
      return Object.fromEntries(results);
    }

    if (source === "okx") {
      const results = await mapWithConcurrency<Product, [string, number | null]>(
        products, REST_CONCURRENCY, async (product) => {
          try {
            const symbol = getOkxSymbol(product);
            if (!symbol) return [product.id, null];
            const response = await this.fetchImpl!(
              `${OKX_API_ROOT}/candles?instId=${encodeURIComponent(symbol)}&bar=1Dutc&limit=2`, options);
            if (!response.ok) return [product.id, null];
            return [product.id, parseOkxUtcOpen(await response.json(), dayStart)];
          } catch { return [product.id, null]; }
        });
      return Object.fromEntries(results);
    }

    if (source === "kraken") {
      const pairs = products.map((product) => product.krakenSymbol).filter(Boolean) as string[];
      if (pairs.length === 0) return {};
      const pair = encodeURIComponent(pairs.join(","));
      const response = await this.fetchImpl!(
        `${KRAKEN_TICKER_ROOT}?pair=${pair}&assetVersion=1`,
        options,
      );
      if (!response.ok) throw new Error(`Kraken UTC open ${response.status}`);
      return parseKrakenUtcOpens(await response.json(), products);
    }

    if (source === "bitstamp") {
      const endMs = Math.max(dayStart + 1_000, this.now());
      const startSeconds = Math.floor(dayStart / 1_000);
      const endSeconds = Math.floor(endMs / 1_000);
      const windowMs = Math.max(1_000, endMs - dayStart + 1);
      const results = await mapWithConcurrency<Product, [string, number | null]>(
        products,
        REST_CONCURRENCY,
        async (product) => {
        try {
          const marketSymbol = encodeURIComponent(product.bitstampSymbol as string);
          const url = `${BITSTAMP_API_ROOT}/ohlc/${marketSymbol}/`
            + `?step=${UTC_OPEN_GRANULARITY_SECONDS}&limit=24`
            + `&start=${startSeconds}&end=${endSeconds}`;
          const response = await this.fetchImpl!(url, options);
          if (!response.ok) throw new Error(`Bitstamp UTC open ${response.status}`);
          return [product.id, parseBitstampUtcOpen(await response.json(), dayStart, windowMs)];
        } catch {
          return [product.id, null];
        }
        },
      );
      return Object.fromEntries(results);
    }

    if (source === "bybit") {
      const endMs = Math.max(dayStart + 1_000, this.now());
      const results = await mapWithConcurrency<Product, [string, number | null]>(
        products,
        REST_CONCURRENCY,
        async (product) => {
          try {
            const symbol = encodeURIComponent(product.bybitSymbol as string);
            const url = `${BYBIT_API_ROOT}/kline?category=linear&symbol=${symbol}`
              + `&interval=D&start=${dayStart}&end=${endMs}&limit=2`;
            const response = await this.fetchImpl!(url, options);
            if (!response.ok) throw new Error(`Bybit UTC open ${response.status}`);
            return [product.id, parseBybitUtcOpen(await response.json(), dayStart)];
          } catch {
            return [product.id, null];
          }
        },
      );
      return Object.fromEntries(results);
    }

    if (source === "gate") {
      const endSeconds = Math.floor(Math.max(dayStart + 1_000, this.now()) / 1_000);
      const startSeconds = Math.floor(dayStart / 1_000);
      const results = await mapWithConcurrency<Product, [string, number | null]>(
        products,
        REST_CONCURRENCY,
        async (product) => {
          try {
            const symbol = encodeURIComponent(product.gateSymbol as string);
            const url = `${GATE_API_ROOT}/candlesticks?contract=${symbol}`
              + `&interval=1d&from=${startSeconds}&to=${endSeconds}`;
            const response = await this.fetchImpl!(url, options);
            if (!response.ok) throw new Error(`Gate UTC open ${response.status}`);
            return [product.id, parseGateUtcOpen(await response.json(), dayStart)];
          } catch {
            return [product.id, null];
          }
        },
      );
      return Object.fromEntries(results);
    }

    const endMs = Math.max(dayStart + 1_000, this.now());
    const start = encodeURIComponent(new Date(dayStart).toISOString());
    const end = encodeURIComponent(new Date(endMs).toISOString());
    const results = await mapWithConcurrency<Product, [string, number | null]>(
      products,
      REST_CONCURRENCY,
      async (product) => {
      try {
        const productId = encodeURIComponent(product.id);
        const url = `${COINBASE_API_ROOT}/${productId}/candles`
          + `?granularity=${UTC_OPEN_GRANULARITY_SECONDS}&start=${start}&end=${end}`;
        const response = await this.fetchImpl!(url, options);
        if (!response.ok) throw new Error(`Coinbase UTC open ${response.status}`);
        const windowMs = Math.max(1_000, endMs - dayStart + 1);
        return [product.id, parseCoinbaseUtcOpen(await response.json(), dayStart, windowMs)];
      } catch {
        return [product.id, null];
      }
      },
    );
    return Object.fromEntries(results);
  }

  commitUtcOpens(
    source: MarketSource,
    dayStart: number,
    opens: Readonly<Record<string, unknown>> | null,
    productIds: readonly string[],
    revision = this.revision,
  ): void {
    if (
      !this.started
      || revision !== this.revision
      || this.utcOpenDay[source] !== dayStart
    ) return;

    const missing: string[] = [];
    for (const productId of productIds) {
      if (!this.subscriptions[source].has(productId)) continue;
      const price = positivePrice(opens && opens[productId]);
      if (price !== null) {
        this.utcOpens[source][productId] = { dayStart, price };
        this.utcOpenRetryAttempt[source][productId] = 0;
        this.utcOpenRetryAt[source][productId] = 0;
      } else {
        missing.push(productId);
      }
    }
    if (missing.length > 0) {
      this.deferUtcOpenRetry(source, dayStart, missing, revision);
    }
    this.emit();
  }

  deferUtcOpenRetry(
    source: MarketSource,
    dayStart: number,
    productIds: readonly string[] | null = null,
    revision = this.revision,
  ): void {
    if (
      !this.started
      || revision !== this.revision
      || this.utcOpenDay[source] !== dayStart
    ) return;
    const targets = productIds || this.subscriptions[source].keys();
    for (const productId of targets) {
      if (!this.subscriptions[source].has(productId)) continue;
      const attempt = this.utcOpenRetryAttempt[source][productId] || 0;
      this.utcOpenRetryAttempt[source][productId] = attempt + 1;
      this.utcOpenRetryAt[source][productId] = this.now() + this.utcOpenRetryDelay(attempt);
      this.utcOpenPending[source].add(productId);
    }
    this.scheduleUtcOpenRetry(source, dayStart, revision);
  }

  resolveProductId(asset: unknown): string | null {
    if (typeof asset === "string" && hasOwn(this.quotes, asset)) return asset as string;
    return this.productIdBySymbol.get(asset as string) || null;
  }

  handleStreamUtcOpen(rawEvent: UtcOpenEvent): boolean {
    const productId = this.resolveProductId(rawEvent.asset);
    const source = utcOpenSource(rawEvent);
    const dayStart = utcDayStart(rawEvent.candleAt);
    const openPrice = positivePrice(rawEvent.openPrice);
    if (
      !productId || !isMarketVenue(source) || !this.subscriptions[source].has(productId)
      || dayStart === null
      || rawEvent.candleAt !== dayStart
      || dayStart !== utcDayStart(this.now())
      || openPrice === null
    ) return false;

    const trackedDay = this.utcOpenDay[source];
    if (trackedDay === null || dayStart > trackedDay) {
      this.resetUtcOpenDay(source, dayStart, rawEvent.candleAt);
    } else if (dayStart < trackedDay) {
      return false;
    }
    this.utcOpens[source][productId] = { dayStart, price: openPrice };
    this.utcOpenRetryAttempt[source][productId] = 0;
    this.utcOpenRetryAt[source][productId] = 0;
    this.utcOpenPending[source].delete(productId);
    return true;
  }

  handleQuotes(quotes: readonly HandledFeedEvent[]): void {
    const accepted: Quote[] = [];
    for (const rawQuote of quotes) {
      if (rawQuote && rawQuote.kind === "utcOpen") {
        this.handleStreamUtcOpen(rawQuote);
        continue;
      }
      const incoming = rawQuote as IncomingQuote;
      const productId = this.resolveProductId(incoming.asset);
      if (!productId) continue;
      const marketSource = utcOpenSource(incoming);
      if (!isMarketVenue(marketSource) || marketSourceForQuoteSource(incoming.source) !== marketSource
        || !this.subscriptions[marketSource].has(productId)) continue;
      if (!hasOwn(this.quotes[productId], incoming.source)) continue;
      if (incoming.source === "bitgetRest"
        && incoming.exchangeAt < (this.quotes[productId].bitgetRest?.exchangeAt ?? 0)) continue;
      const quote: StoredQuote = { ...incoming, asset: productId, marketSource };
      if (incoming.source === "bitgetRest") {
        const symbol = this.subscriptions.bitget.get(productId)?.bitgetSymbol;
        const pause = symbol && bitgetForexBreak(symbol, incoming.exchangeAt);
        // Only another valid snapshot of this exact pair can extend this
        // confirmation. A failed or partial batch cannot refresh other rows.
        if (pause) quote.confirmedBreak = {
          from: pause.from,
          until: Math.min(pause.until, this.now() + STALE_AFTER_MS),
        };
      }
      this.quotes[productId][quote.source] = quote;
      accepted.push(quote);
    }
    if (accepted.length > 0) this.ensureSelectedUtcOpens();
    this.emit();
  }

  handleStatus(source: QuoteSource, status: SourceConnectionStatus): void {
    this.sourceStatus[source] = status;
    this.emit();
  }

  getState(): PriceFeedState {
    const now = this.now();
    const currentDayStart = utcDayStart(now);
    const prices = Object.fromEntries(
      this.products.map((product) => {
        const selected = selectQuote(this.quotesForRow(product), now);
        if (!selected) return [productKey(product), null];
        const { confirmedBreak, ...quote } = selected;
        const source = utcOpenSource(quote);
        const dayStart = utcDayStart(quote.exchangeAt);
        const record = this.utcOpens[source] && this.utcOpens[source][product.id];
        const changeUtc = dayStart === currentDayStart && record && record.dayStart === dayStart
          ? calculateUtcChange(quote.price, record.price)
          : null;
        if (confirmedBreak && now >= confirmedBreak.from && now < confirmedBreak.until) {
          return [productKey(product), { ...quote, changeUtc, marketClosed: true, stale: false }];
        }
        return [productKey(product), { ...quote, changeUtc }];
      }),
    ) as Record<string, DisplayQuote | null>;
    const current = Object.values(prices).filter(Boolean) as DisplayQuote[];
    const closed = current.filter(quote => quote.marketClosed).length;
    const activeCount = this.products.length - closed;
    const fresh = current.filter(quote => !quote.marketClosed && !quote.stale);
    const sourceStates = Object.values(this.sourceStatus);

    let status: FeedStatus;
    if (closed > 0 && activeCount === 0) status = "closed";
    else if (activeCount > 0 && fresh.length === activeCount) status = "live";
    else if (fresh.length > 0) status = "partial";
    else if (current.length > closed) status = "reconnecting";
    else if (sourceStates.some((state) => (
      state === "connecting" || state === "reconnecting" || state === "open"
    ))) status = "connecting";
    else status = "offline";

    return {
      status,
      prices,
      sources: { ...this.sourceStatus },
      lastUpdateAt: current.length > 0
        ? Math.max(...current.map((quote) => quote.receivedAt))
        : null,
    };
  }

  emit(): void {
    this.ensureSelectedUtcOpens();
    const state = this.getState();
    for (const listener of this.listeners) listener(state);
  }
}

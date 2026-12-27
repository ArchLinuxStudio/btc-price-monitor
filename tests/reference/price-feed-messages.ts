import type { Quote, UtcOpenEvent, ParsedSocketEvent, SymbolMapping } from "./price-feed-types.js";
import { finiteNumber, positivePrice, timestamp, hasOwn } from "./price-feed-values.js";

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

import { getBitgetSymbol, type Product } from "../../src/product-model.js";
import {
  BITGET_TICKERS_ENDPOINT, COINBASE_API_ROOT, BYBIT_API_ROOT, GATE_API_ROOT, OKX_API_ROOT,
} from "./market-endpoints.js";
import type { ExactPriceSource, Quote } from "./price-feed-types.js";
import { finiteNumber, positivePrice, timestamp } from "./price-feed-values.js";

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

/** Single-instrument requests use the official mapping already checked by the caller. */
export function tickerUrl(source: ExactPriceSource, product: Product): string {
  switch (source) {
    case "coinbase": return `${COINBASE_API_ROOT}/${encodeURIComponent(product.id)}/ticker`;
    case "bybit": return `${BYBIT_API_ROOT}/tickers?category=linear&symbol=${encodeURIComponent(product.bybitSymbol!)}`;
    case "gate": return `${GATE_API_ROOT}/tickers?contract=${encodeURIComponent(product.gateSymbol!)}`;
    case "okx": return `${OKX_API_ROOT}/ticker?instId=${encodeURIComponent(product.okxSymbol!)}`;
    case "bitget": return `${BITGET_TICKERS_ENDPOINT}?symbol=${encodeURIComponent(product.bitgetSymbol!)}`;
  }
}

export function parseTickerQuote(
  source: ExactPriceSource, product: Product, payload: unknown, receivedAt: number,
): Quote | null {
  switch (source) {
    case "coinbase": return parseRestTicker(product.id, payload, receivedAt);
    case "bybit": return parseBybitRestTicker(product.id, payload, receivedAt, product.bybitSymbol || null);
    case "gate": return parseGateRestTicker(product.id, payload, receivedAt, product.gateSymbol || null);
    case "okx": return parseOkxRestTicker(product.id, payload, receivedAt, product.okxSymbol || null);
    case "bitget": return parseBitgetTickers([product], payload, receivedAt)[0] ?? null;
  }
}

import { getBitgetSymbol, getOkxSymbol, type Product } from "../../src/product-model.js";
import {
  BITGET_TICKERS_ENDPOINT, COINBASE_API_ROOT, BYBIT_API_ROOT, GATE_API_ROOT,
  OKX_API_ROOT, KRAKEN_TICKER_ROOT, BITSTAMP_API_ROOT,
} from "./market-endpoints.js";
import { REST_MARKETS } from "./price-feed-selection.js";
import { bitgetCandlesUrl } from "./candle-requests.js";
import { parseBitgetCandles } from "./candle-payloads.js";
import type { MarketSource, RestQuoteSource, Quote, FetchImpl } from "./price-feed-types.js";
import { bitgetCooldown, parseTickerQuote, tickerUrl } from "./price-feed-tickers.js";
import {
  parseCoinbaseUtcOpen, parseBybitUtcOpen, parseOkxUtcOpen, parseGateUtcOpen, parseBitstampUtcOpen,
  parseKrakenUtcOpens,
} from "./price-feed-utc.js";

const UTC_OPEN_GRANULARITY_SECONDS = 3_600;
export const REST_CONCURRENCY = 3;

interface RestClient {
  fetchImpl: FetchImpl | null;
  now: () => number;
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

export function bitgetTickersUrl(products: readonly Product[]): string {
  return products.length === 1
    ? BITGET_TICKERS_ENDPOINT + "?symbol=" + encodeURIComponent(getBitgetSymbol(products[0])!)
    : BITGET_TICKERS_ENDPOINT;
}

export function requestFallbackQuotes(
  client: RestClient,
  work: readonly { source: RestQuoteSource; product: Product }[],
  controller: AbortController,
  fetchedAt: number,
): Promise<{ source: RestQuoteSource; quote: Quote | null }[]> {
  return mapWithConcurrency(work, REST_CONCURRENCY, async ({ source, product }) => {
    try {
      const market = REST_MARKETS[source];
      const url = tickerUrl(market, product);
      const response = await client.fetchImpl!(url, {
        signal: controller.signal,
        cache: "no-store",
        headers: { Accept: "application/json" },
      });
      if (!response.ok) throw new Error(`REST ${response.status}`);
      const payload = await response.json();
      const quote = parseTickerQuote(market, product, payload, fetchedAt);
      return { source, quote };
    } catch {
      return { source, quote: null };
    }
  });
}

interface CandleQuery {
  url: string;
  parse(payload: unknown): number | null;
}

// All products in a batch must use the same UTC window. OKX supplies daily UTC candles directly.
function candleQueryFor(
  client: RestClient,
  source: Exclude<MarketSource, "kraken" | "bitget">,
  dayStart: number,
): (product: Product) => CandleQuery | null {
  if (source === "okx") {
    return (product) => {
      const symbol = getOkxSymbol(product);
      if (!symbol) return null;
      return {
        url: `${OKX_API_ROOT}/candles?instId=${encodeURIComponent(symbol)}&bar=1Dutc&limit=2`,
        parse: (payload) => parseOkxUtcOpen(payload, dayStart),
      };
    };
  }

  const endMs = Math.max(dayStart + 1_000, client.now());
  const startSeconds = Math.floor(dayStart / 1_000);
  const endSeconds = Math.floor(endMs / 1_000);
  const windowMs = Math.max(1_000, endMs - dayStart + 1);
  if (source === "bitstamp") {
    return (product) => ({
      url: `${BITSTAMP_API_ROOT}/ohlc/${encodeURIComponent(product.bitstampSymbol as string)}/`
        + `?step=${UTC_OPEN_GRANULARITY_SECONDS}&limit=24`
        + `&start=${startSeconds}&end=${endSeconds}`,
      parse: (payload) => parseBitstampUtcOpen(payload, dayStart, windowMs),
    });
  }
  if (source === "bybit") {
    return (product) => ({
      url: `${BYBIT_API_ROOT}/kline?category=linear&symbol=${encodeURIComponent(product.bybitSymbol as string)}`
        + `&interval=D&start=${dayStart}&end=${endMs}&limit=2`,
      parse: (payload) => parseBybitUtcOpen(payload, dayStart),
    });
  }
  if (source === "gate") {
    return (product) => ({
      url: `${GATE_API_ROOT}/candlesticks?contract=${encodeURIComponent(product.gateSymbol as string)}`
        + `&interval=1d&from=${startSeconds}&to=${endSeconds}`,
      parse: (payload) => parseGateUtcOpen(payload, dayStart),
    });
  }

  const start = encodeURIComponent(new Date(dayStart).toISOString());
  const end = encodeURIComponent(new Date(endMs).toISOString());
  return (product) => ({
    url: `${COINBASE_API_ROOT}/${encodeURIComponent(product.id)}/candles`
      + `?granularity=${UTC_OPEN_GRANULARITY_SECONDS}&start=${start}&end=${end}`,
    parse: (payload) => parseCoinbaseUtcOpen(payload, dayStart, windowMs),
  });
}

export async function requestUtcOpens(
  client: RestClient,
  source: MarketSource,
  dayStart: number,
  products: readonly Product[],
  controller: AbortController,
  onCooldown: (delay: number) => void,
): Promise<Record<string, number | null>> {
  const options: RequestInit = {
    signal: controller.signal,
    cache: "no-store",
    headers: { Accept: "application/json" },
  };

  // Kraken returns all requested pairs in one ticker response.
  if (source === "kraken") {
    const pairs = products.map((product) => product.krakenSymbol).filter(Boolean) as string[];
    if (pairs.length === 0) return {};
    const pair = encodeURIComponent(pairs.join(","));
    const response = await client.fetchImpl!(
      `${KRAKEN_TICKER_ROOT}?pair=${pair}&assetVersion=1`,
      options,
    );
    if (!response.ok) throw new Error(`Kraken UTC open ${response.status}`);
    return parseKrakenUtcOpens(await response.json(), products);
  }

  const queryFor = source === "bitget" ? null : candleQueryFor(client, source, dayStart);
  const results = await mapWithConcurrency<Product, [string, number | null]>(
    products,
    REST_CONCURRENCY,
    async (product) => {
      try {
        if (!queryFor) {
          // Bitget shares rate limits with ticker polling and can return a cooldown in the body.
          const symbol = getBitgetSymbol(product);
          if (!symbol) return [product.id, null];
          const response = await client.fetchImpl!(bitgetCandlesUrl(symbol, "1d", 2), options);
          const payload = response.ok ? await response.json() : null;
          if (controller.signal.aborted) return [product.id, null];
          const cooldown = bitgetCooldown(response.status, payload);
          if (cooldown) onCooldown(cooldown);
          const candle = parseBitgetCandles(payload, "1d").find(row => row.openTime === dayStart);
          return [product.id, candle?.open ?? null];
        }
        const query = queryFor(product);
        if (!query) return [product.id, null];
        const response = await client.fetchImpl!(query.url, options);
        if (!response.ok) return [product.id, null];
        return [product.id, query.parse(await response.json())];
      } catch {
        return [product.id, null];
      }
    },
  );
  return Object.fromEntries(results);
}

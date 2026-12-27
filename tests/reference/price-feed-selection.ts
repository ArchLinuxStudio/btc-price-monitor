import { MARKET_VENUES, productKey, type Product } from "../../src/product-model.js";
import type {
  MarketSource, ExactPriceSource, RestQuoteSource, QuoteSource, SourceConnectionStatus, FeedStatus, Quote,
  DisplayQuote, PriceFeedState, UtcOpenEvent, SourceQuotes, UtcOpenRecord, IncomingQuote,
} from "./price-feed-types.js";
import { utcDayStart, calculateUtcChange } from "./price-feed-utc.js";

export const STALE_AFTER_MS = 12_000;
const PRIMARY_PREFERENCE_MS = 5_000;
export const REST_FALLBACK_SOURCES: RestQuoteSource[] = ["coinbaseRest", "bybitRest", "gateRest", "okxRest"];
export const REST_QUOTE_SOURCE_IDS: RestQuoteSource[] = [...REST_FALLBACK_SOURCES, "bitgetRest"];
export const QUOTE_SOURCE_IDS: QuoteSource[] = [...MARKET_VENUES, ...REST_QUOTE_SOURCE_IDS];
const SOURCE_PRIORITY = new Map(QUOTE_SOURCE_IDS.map((source, index) => [source, index]));

function newestQuoteFirst<T extends { receivedAt: number; source: string }>(left: T, right: T): number {
  const recency = right.receivedAt - left.receivedAt;
  if (recency !== 0) return recency;
  return (SOURCE_PRIORITY.get(left.source as QuoteSource) || 0)
    - (SOURCE_PRIORITY.get(right.source as QuoteSource) || 0);
}

export const REST_MARKETS: Readonly<Record<RestQuoteSource, ExactPriceSource>> = {
  coinbaseRest: "coinbase", bybitRest: "bybit", gateRest: "gate", okxRest: "okx", bitgetRest: "bitget",
};

export function marketSourceForQuoteSource(source: QuoteSource): MarketSource {
  return isRestQuoteSource(source) ? REST_MARKETS[source] : source;
}

export function isRestQuoteSource(source: string): source is RestQuoteSource {
  return (REST_QUOTE_SOURCE_IDS as string[]).includes(source);
}

export function utcOpenSource(
  quoteOrSource: Quote | IncomingQuote | UtcOpenEvent | QuoteSource | MarketSource,
): MarketSource;
export function utcOpenSource(quoteOrSource: unknown): MarketSource | null;
export function utcOpenSource(quoteOrSource: unknown): MarketSource | null {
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

interface FeedSnapshot {
  products: readonly Product[];
  quotesForRow(product: Product): SourceQuotes;
  utcOpens: Record<MarketSource, Record<string, UtcOpenRecord | null>>;
  sourceStatus: Record<QuoteSource, SourceConnectionStatus>;
}

export function displayState(feed: FeedSnapshot, now: number): PriceFeedState {
  const currentDayStart = utcDayStart(now);
  const prices = Object.fromEntries(
    feed.products.map((product) => {
      const selected = selectQuote(feed.quotesForRow(product), now);
      if (!selected) return [productKey(product), null];
      const { confirmedBreak, ...quote } = selected;
      const source = utcOpenSource(quote);
      const dayStart = utcDayStart(quote.exchangeAt);
      const record = feed.utcOpens[source] && feed.utcOpens[source][product.id];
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
  const activeCount = feed.products.length - closed;
  const fresh = current.filter(quote => !quote.marketClosed && !quote.stale);
  const sourceStates = Object.values(feed.sourceStatus);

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
    sources: { ...feed.sourceStatus },
    lastUpdateAt: current.length > 0
      ? Math.max(...current.map((quote) => quote.receivedAt))
      : null,
  };
}

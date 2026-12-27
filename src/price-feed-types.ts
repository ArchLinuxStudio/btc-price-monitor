import type { MarketVenue } from "./product-model.js";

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

import type { MarketVenue } from "./product-model.js";

export type MarketSource = MarketVenue;
export type RestQuoteSource = "coinbaseRest" | "bybitRest" | "gateRest" | "okxRest" | "bitgetRest" | "eastmoneyRest";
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
  marketClosed?: true;
}

export interface DisplayQuote extends Quote {
  stale: boolean;
  changeUtc: number | null;
}

export interface PriceFeedState {
  status: FeedStatus;
  prices: Record<string, DisplayQuote | null>;
  sources: Record<QuoteSource, SourceConnectionStatus>;
  lastUpdateAt: number | null;
}

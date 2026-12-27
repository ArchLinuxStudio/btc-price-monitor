import type { MarketVenue, Product } from "../../src/product-model.js";
import type { ForexBreak } from "./bitget-forex-hours.js";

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

export interface UtcOpenEvent {
  kind: "utcOpen";
  asset: string;
  source: "bitfinex";
  marketSource: "bitfinex";
  candleAt: number;
  openPrice: number;
}

export interface SubscriptionAckEvent {
  kind: "subscriptionAck";
  key: string;
}

export interface SubscriptionErrorEvent {
  kind: "subscriptionError";
  code: number | null;
  message: string;
}

export type ParsedSocketEvent = Quote | UtcOpenEvent | SubscriptionAckEvent | SubscriptionErrorEvent;
export type QuoteOrUtcOpenEvent = Quote | UtcOpenEvent;
export type HandledFeedEvent = IncomingQuote | UtcOpenEvent | SubscriptionAckEvent | SubscriptionErrorEvent;
export type SymbolMapping = Map<string, string> | Readonly<Record<string, unknown>> | null;
export type StoredQuote = Quote & { confirmedBreak?: ForexBreak };
export type SourceQuotes = Partial<Record<QuoteSource, StoredQuote | null>>;
export type TimerHandle = ReturnType<typeof setTimeout>;

export interface SourceConfig {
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

export interface SocketHandlers {
  onQuotes: (quotes: QuoteOrUtcOpenEvent[]) => void;
  onStatus: (id: MarketSource, status: SourceConnectionStatus) => void;
}

export interface UtcOpenRecord {
  dayStart: number;
  price: number;
}

export interface IncomingQuote extends Omit<Quote, "marketSource"> {
  marketSource?: MarketSource;
}

import {
  DEFAULT_PRODUCTS, MARKET_VENUES, isMarketVenue, venueInstrument, type Product,
} from "../../src/product-model.js";
import { bitgetForexBreak } from "./bitget-forex-hours.js";
import type {
  MarketSource, RestQuoteSource, QuoteSource, SourceConnectionStatus, Quote, PriceFeedState,
  WebSocketConstructor, FetchImpl, PriceFeedOptions, UtcOpenEvent, HandledFeedEvent, StoredQuote,
  SourceQuotes, TimerHandle, UtcOpenRecord, IncomingQuote,
} from "./price-feed-types.js";
import { positivePrice, hasOwn } from "./price-feed-values.js";
import {
  byMarket, normalizeProducts, collectSubscriptions, sameSubscriptions, type Subscriptions,
} from "./price-feed-products.js";
import { parseBitgetTickers, bitgetCooldown } from "./price-feed-tickers.js";
import { utcDayStart } from "./price-feed-utc.js";
import { ResilientSocket } from "./price-feed-socket.js";
import { buildSourceConfigs } from "./price-feed-connections.js";
import {
  STALE_AFTER_MS, REST_FALLBACK_SOURCES, REST_QUOTE_SOURCE_IDS, QUOTE_SOURCE_IDS,
  marketSourceForQuoteSource, isRestQuoteSource, utcOpenSource, selectQuote, displayState,
} from "./price-feed-selection.js";
import {
  REST_CONCURRENCY, bitgetTickersUrl, requestFallbackQuotes, requestUtcOpens,
} from "./price-feed-rest.js";

export type {
  MarketSource, RestQuoteSource, QuoteSource, QuoteTransport, SourceConnectionStatus, FeedStatus,
  Quote, DisplayQuote, PriceFeedState, WebSocketLike, WebSocketConstructor, FetchResponseLike,
  FetchImpl, PriceFeedOptions, ExactPriceSource, ExactPriceSocket, ExactPriceSocketOptions,
} from "./price-feed-types.js";
export {
  parseCoinbaseMessage, parseKrakenMessage, parseBitstampMessage, parseBybitMessage,
  parseOkxMessage, parseGateMessage, createBitfinexTradesParser,
} from "./price-feed-messages.js";
export {
  parseRestTicker, parseBybitRestTicker, parseGateRestTicker, parseOkxRestTicker,
  parseBitgetTickers, bitgetCooldown,
} from "./price-feed-tickers.js";
export {
  utcDayStart, calculateUtcChange, parseCoinbaseUtcOpen, parseBybitUtcOpen, parseOkxUtcOpen,
  parseGateUtcOpen, parseBitstampUtcOpen, parseKrakenUtcOpens,
} from "./price-feed-utc.js";
export { reconnectDelay } from "./price-feed-socket.js";
export { createExactPriceSocket } from "./price-feed-connections.js";
export { selectQuote } from "./price-feed-selection.js";

const REST_FALLBACK_INTERVAL_MS = 5_000;

function utcOpenRetryDelay(attempt: number): number {
  return Math.min(2_000 * (2 ** Math.min(Math.max(0, attempt), 5)), 60_000);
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
    this.utcOpenDay = byMarket(() => null);
    this.utcOpenRequests = byMarket(() => null);
    this.utcOpenControllers = byMarket(() => null);
    this.utcOpenPending = byMarket(() => new Set<string>());
    this.utcOpenRetryTimers = byMarket(() => null);
    this.utcOpenRetryTimerAt = byMarket(() => 0);
    this.products = [];
    this.subscriptions = collectSubscriptions([]);
    this.productIdBySymbol = new Map();
    this.quotes = {};
    this.utcOpens = byMarket(() => ({}));
    this.utcOpenRetryAt = byMarket(() => ({}));
    this.utcOpenRetryAttempt = byMarket(() => ({}));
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
    this.utcOpens = byMarket(() => ({}));
    this.utcOpenRetryAt = byMarket(() => ({}));
    this.utcOpenRetryAttempt = byMarket(() => ({}));

    for (const id of new Set(products.map((product) => product.id))) {
      const oldQuotes = preserve ? previousQuotes[id] : null;
      const sameSourcePair = byMarket((source) => (
        previous[source].has(id) && subscriptions[source].has(id)
          && venueInstrument(previous[source].get(id)!, source) === venueInstrument(subscriptions[source].get(id)!, source)
      ));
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
    for (const source of MARKET_VENUES) this.cancelUtcOpen(source);
  }

  private cancelUtcOpen(source: MarketSource): void {
    if (this.utcOpenControllers[source]) this.utcOpenControllers[source].abort();
    clearTimeout(this.utcOpenRetryTimers[source] as TimerHandle);
    this.utcOpenControllers[source] = null;
    this.utcOpenRequests[source] = null;
    this.utcOpenRetryTimers[source] = null;
    this.utcOpenRetryTimerAt[source] = 0;
    this.utcOpenPending[source].clear();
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
      const response = await this.fetchImpl(bitgetTickersUrl(products), {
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
      const results = await requestFallbackQuotes(this, work, controller, fetchedAt);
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
    this.cancelUtcOpen(source);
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

  fetchUtcOpens(
    source: MarketSource,
    dayStart: number,
    products: readonly Product[],
    controller: AbortController,
  ): Promise<Record<string, number | null>> {
    return requestUtcOpens(this, source, dayStart, products, controller, (cooldown) => {
      this.bitgetRetryAt = Math.max(this.bitgetRetryAt, this.now() + cooldown);
    });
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
    return displayState(this, this.now());
  }

  emit(): void {
    this.ensureSelectedUtcOpens();
    const state = this.getState();
    for (const listener of this.listeners) listener(state);
  }
}

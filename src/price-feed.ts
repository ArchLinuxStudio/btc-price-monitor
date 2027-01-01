import { marketApi, MarketSession, type MarketApi } from "./market-client.js";
import type { PriceFeedState } from "./price-feed-types.js";
import { MARKET_VENUES, productKey, type Product } from "./product-model.js";

export type { MarketSource, Quote } from "./price-feed-types.js";

const INITIAL_RETRY_MS = 1_000;
const MAX_RETRY_MS = 30_000;

function initial(products: readonly Product[]): PriceFeedState {
  const sources = [...MARKET_VENUES, "coinbaseRest", "bybitRest", "gateRest", "okxRest", "bitgetRest", "eastmoneyRest"];
  return {
    status: "offline", lastUpdateAt: null,
    prices: Object.fromEntries(products.map(p => [productKey(p), null])),
    sources: Object.fromEntries(sources.map(source => [source, "idle"])) as PriceFeedState["sources"],
  };
}

/** UI adapter only. Rust owns subscriptions, clocks, quote selection and UTC opens. */
export class PriceFeed {
  private readonly listeners = new Set<(state: PriceFeedState) => void>();
  private products: readonly Product[];
  private state: PriceFeedState;
  private session?: MarketSession;
  private running = false;
  private retryTimer?: ReturnType<typeof setTimeout>;
  private retryDelay = INITIAL_RETRY_MS;
  private readonly api: MarketApi;

  constructor({ products }: { products: readonly Product[] }, api: MarketApi = marketApi()) {
    this.api = api;
    this.products = products;
    this.state = initial(products);
  }

  subscribe(listener: (state: PriceFeedState) => void): () => boolean {
    this.listeners.add(listener);
    listener(this.state);
    return () => this.listeners.delete(listener);
  }

  getState(): PriceFeedState { return this.state; }

  start(): void {
    if (this.running) return;
    this.running = true;
    this.connect();
  }

  private connect(): void {
    if (!this.running || this.session || !this.products.length) return;
    this.cancelRetry();
    // Only recover rejected IPC commands here. A snapshot without prices still
    // means the channel works and Rust is handling the exchange retries.
    this.session = new MarketSession(this.api, this.products, state => {
      this.retryDelay = INITIAL_RETRY_MS;
      this.publish(state);
    }, () => {
      this.session?.stop();
      this.session = undefined;
      if (this.products.length) {
        this.retryTimer = setTimeout(() => this.connect(), this.retryDelay);
        this.retryDelay = Math.min(MAX_RETRY_MS, this.retryDelay * 2);
      }
      this.publish(initial(this.products));
    });
  }

  private cancelRetry(): void {
    if (this.retryTimer !== undefined) clearTimeout(this.retryTimer);
    this.retryTimer = undefined;
  }

  stop(): void {
    this.running = false;
    this.cancelRetry();
    this.retryDelay = INITIAL_RETRY_MS;
    this.session?.stop();
    this.session = undefined;
  }

  setProducts(products: readonly Product[]): void {
    this.products = products;
    if (this.session) this.session.replace(products);
    else {
      if (!products.length) this.cancelRetry();
      else if (this.retryTimer === undefined) this.connect();
      this.publish(initial(products));
    }
  }

  reconnectAll(): void {
    if (!this.products.length) return;
    if (this.session) this.session.reconnect();
    else this.connect();
  }

  private publish(state: PriceFeedState): void {
    this.state = state;
    for (const listener of this.listeners) listener(state);
  }
}

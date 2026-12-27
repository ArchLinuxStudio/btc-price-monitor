import { marketApi, MarketSession, type MarketApi } from "./market-client.js";
import type { PriceFeedState } from "./price-feed-types.js";
import { MARKET_VENUES, productKey, type Product } from "./product-model.js";

export type { MarketSource, Quote } from "./price-feed-types.js";

function initial(products: readonly Product[]): PriceFeedState {
  const sources = [...MARKET_VENUES, "coinbaseRest", "bybitRest", "gateRest", "okxRest", "bitgetRest"];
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
    if (this.session) return;
    this.session = new MarketSession(this.api, this.products, state => this.publish(state), () => {
      this.stop();
      this.publish(initial(this.products));
    });
  }

  stop(): void {
    this.session?.stop();
    this.session = undefined;
  }

  setProducts(products: readonly Product[]): void {
    this.products = products;
    if (this.session) this.session.replace(products);
    else this.publish(initial(products));
  }

  reconnectAll(): void {
    if (this.session) this.session.reconnect();
    else this.start();
  }

  private publish(state: PriceFeedState): void {
    this.state = state;
    for (const listener of this.listeners) listener(state);
  }
}

import { marketApi, MarketSession, type MarketApi } from "./market-client.js";
import type { MarketSource, Quote } from "./price-feed-types.js";
import { productKey, venueInstrument, type Product } from "./product-model.js";
import { isCandleSource } from "./candle-intervals.js";

export interface ChartCurrentPriceState {
  quote: Quote | null;
  stale: boolean;
}

interface ChartOptions {
  product: Product;
  marketSource: MarketSource | null | undefined;
  onChange: (state: ChartCurrentPriceState) => void;
}

/** The visible chart owns one pinned feed, independent of the monitor. */
export class ChartCurrentPrice {
  private readonly product: Product;
  private session?: MarketSession;
  private last: ChartCurrentPriceState = { quote: null, stale: true };
  private readonly options: ChartOptions;
  private readonly api: MarketApi;

  constructor(options: ChartOptions, api: MarketApi = marketApi()) {
    this.api = api;
    this.options = options;
    const { product, marketSource } = options;
    if (!isCandleSource(marketSource) || !venueInstrument(product, marketSource)) {
      throw new TypeError("An exact chart instrument is required");
    }
    this.product = { ...product, venue: marketSource };
  }

  start(): void {
    if (this.session) return;
    const key = productKey(this.product);
    this.session = new MarketSession(this.api, [this.product], ({ prices }) => {
      const quote = prices[key];
      if (quote && (quote.marketSource !== this.product.venue || quote.asset !== this.product.id)) return;
      this.publish(quote ?? null, quote?.stale ?? true);
    }, () => this.stop());
  }

  stop(): void {
    this.session?.stop();
    this.session = undefined;
    this.publish(null, true);
  }

  private publish(quote: Quote | null, stale: boolean): void {
    const previous = this.last;
    if (stale === previous.stale && quote?.source === previous.quote?.source
      && quote?.price === previous.quote?.price && quote?.receivedAt === previous.quote?.receivedAt
      && quote?.exchangeAt === previous.quote?.exchangeAt && quote?.marketClosed === previous.quote?.marketClosed) return;
    this.last = { quote, stale };
    this.options.onChange(this.last);
  }
}

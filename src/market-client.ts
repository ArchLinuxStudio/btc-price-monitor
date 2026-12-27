import type { PriceFeedState } from "./price-feed-types.js";
import type { Product } from "./product-model.js";

interface Snapshot extends PriceFeedState { revision: number }
interface FeedChannel { onmessage: (snapshot: Snapshot) => void }
export interface MarketApi {
  Channel: new () => FeedChannel;
  invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
}

export function marketApi(): MarketApi {
  const api = (globalThis as typeof globalThis & { __TAURI__?: { core?: MarketApi } }).__TAURI__?.core;
  if (!api?.invoke || !api.Channel) throw new Error("Native market service unavailable");
  return api;
}

// Keep control commands ordered across rapid chart switches, including when
// the previous native start has not returned its channel ID yet.
let pending = Promise.resolve();
function enqueue(task: () => Promise<void>, onFailure: () => void): void {
  pending = pending.then(task).catch(onFailure);
}

export class MarketSession {
  private readonly api: MarketApi;
  private readonly failed: () => void;
  private id: number | undefined;
  private revision = 0;
  private stopped = false;

  constructor(
    api: MarketApi,
    products: readonly Product[],
    deliver: (state: PriceFeedState) => void,
    failed: () => void,
  ) {
    this.api = api;
    this.failed = failed;
    enqueue(async () => {
      if (this.stopped) return;
      const onEvent = new this.api.Channel();
      onEvent.onmessage = (snapshot) => {
        if (!this.stopped && this.revision === snapshot.revision) deliver(snapshot);
      };
      this.id = await this.api.invoke<number>("start_market_feed", { products, onEvent });
    }, () => { if (!this.stopped) this.failed(); });
  }

  replace(products: readonly Product[]): void {
    this.update({ action: "replace", products, revision: ++this.revision });
  }

  reconnect(): void {
    this.update({ action: "reconnect" });
  }

  stop(): void {
    if (this.stopped) return;
    this.stopped = true;
    this.update({ action: "stop" });
  }

  private update(control: Record<string, unknown>): void {
    enqueue(async () => {
      if (this.id === undefined || (this.stopped && control.action !== "stop")) return;
      await this.api.invoke("update_market_feed", { id: this.id, control });
    }, () => { if (!this.stopped) this.failed(); });
  }
}

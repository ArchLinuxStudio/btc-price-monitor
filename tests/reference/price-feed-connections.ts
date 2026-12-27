import { getOkxSymbol, type Product } from "../../src/product-model.js";
import type {
  Quote, WebSocketConstructor, ExactPriceSocket, ExactPriceSocketOptions, SourceConfig,
} from "./price-feed-types.js";
import { collectSubscriptions, type Subscriptions } from "./price-feed-products.js";
import {
  parseCoinbaseMessage, parseKrakenMessage, parseBitstampMessage, parseBybitMessage,
  parseOkxMessage, parseGateMessage, createBitfinexTradesParser,
} from "./price-feed-messages.js";
import { ResilientSocket } from "./price-feed-socket.js";

export function buildSourceConfigs(subscriptions: Subscriptions): SourceConfig[] {
  const coinbaseProducts = Array.from(subscriptions.coinbase.values());
  const coinbaseMapping = new Map(coinbaseProducts.map((product) => [product.id, product.id]));
  const krakenProducts = Array.from(subscriptions.kraken.values()) as Array<
    Product & { krakenSymbol: string }
  >;
  const krakenMapping = new Map(
    krakenProducts.map((product) => [product.krakenSymbol, product.id]),
  );
  const sentinelIds = ["BTC-USD", "ETH-USD"];
  const bitstampProducts = Array.from(subscriptions.bitstamp.values()) as Array<
    Product & { bitstampSymbol: string }
  >;
  const bitstampMapping = new Map(
    bitstampProducts.map((product) => [product.bitstampSymbol, product.id]),
  );
  const bitfinexProducts = Array.from(subscriptions.bitfinex.values()) as Array<
    Product & { bitfinexSymbol: string }
  >;
  const bitfinexMapping = new Map(
    bitfinexProducts.map((product) => [product.bitfinexSymbol, product.id]),
  );
  const bybitProducts = Array.from(subscriptions.bybit.values()) as Array<
    Product & { bybitSymbol: string }
  >;
  const bybitMapping = new Map(
    bybitProducts.map((product) => [product.bybitSymbol, product.id]),
  );
  const gateProducts = Array.from(subscriptions.gate.values()) as Array<
    Product & { gateSymbol: string }
  >;
  const gateMapping = new Map(
    gateProducts.map((product) => [product.gateSymbol, product.id]),
  );
  const bitfinexSubscriptions: Array<{
    event: "subscribe";
    channel: "trades";
    symbol: string;
  } | {
    event: "subscribe";
    channel: "candles";
    key: string;
  }> = [];
  for (const product of bitfinexProducts) {
    bitfinexSubscriptions.push(
      {
        event: "subscribe",
        channel: "trades",
        symbol: product.bitfinexSymbol,
      },
      {
        event: "subscribe",
        channel: "candles",
        key: `trade:1D:${product.bitfinexSymbol}`,
      },
    );
  }

  const configs: SourceConfig[] = [];

  const okxProducts = Array.from(subscriptions.okx.values());
  // Batch arguments within one connection: do not burst past OKX's per-IP
  // connection limit when restoring a long watchlist.
  if (okxProducts.length > 0) {
    const group = okxProducts;
    const mapping = new Map(group.map((product) => [getOkxSymbol(product)!, product.id]));
    const subscriptions = [];
    const symbols = [...mapping.keys()];
    for (let offset = 0; offset < symbols.length; offset += 100) {
      subscriptions.push({ op: "subscribe", args: symbols.slice(offset, offset + 100).map((instId) => ({ channel: "tickers", instId })) });
    }
    configs.push({
      id: "okx", label: "OKX", url: "wss://ws.okx.com/ws/v5/public",
      subscriptions,
      parser: (raw, receivedAt) => parseOkxMessage(raw, receivedAt, mapping),
      subscriptionAckKeys: [...mapping.keys()].map((symbol) => `okx:tickers:${symbol}`),
      subscriptionAckTimeoutMs: 10_000,
      idleTimeoutMs: 25_000, quoteTimeoutMs: 30_000,
      assets: group.map((product) => product.id), sentinelAssets: [],
      pingMessage: () => "ping",
    });
  }

  if (coinbaseProducts.length > 0) {
    configs.push({
      id: "coinbase",
      label: "Coinbase",
      url: "wss://advanced-trade-ws.coinbase.com",
      subscriptions: [
        {
          type: "subscribe",
          product_ids: coinbaseProducts.map((product) => product.id),
          channel: "ticker",
        },
        { type: "subscribe", channel: "heartbeats" },
      ],
      parser: (raw, receivedAt) => parseCoinbaseMessage(raw, receivedAt, coinbaseMapping),
      idleTimeoutMs: 10_000,
      quoteTimeoutMs: 20_000,
      assets: coinbaseProducts.map((product) => product.id),
      sentinelAssets: sentinelIds.filter((id) => coinbaseProducts.some((product) => product.id === id)),
    });
  }

  if (krakenProducts.length > 0) {
    configs.push({
      id: "kraken",
      label: "Kraken",
      url: "wss://ws.kraken.com/v2",
      subscriptions: [{
        method: "subscribe",
        params: {
          channel: "ticker",
          symbol: krakenProducts.map((product) => product.krakenSymbol),
          event_trigger: "trades",
          snapshot: true,
        },
        req_id: 1,
      }],
      parser: (raw, receivedAt) => parseKrakenMessage(raw, receivedAt, krakenMapping),
      idleTimeoutMs: 10_000,
      quoteTimeoutMs: 20_000,
      assets: krakenProducts.map((product) => product.id),
      sentinelAssets: sentinelIds.filter((id) => krakenProducts.some((product) => product.id === id)),
      pingMessage: () => ({ method: "ping", req_id: Date.now() % 2_147_483_647 }),
    });
  }

  if (bybitProducts.length > 0) {
    configs.push({
      id: "bybit",
      label: "Bybit Perp",
      url: "wss://stream.bybit.com/v5/public/linear",
      subscriptions: [{
        op: "subscribe",
        args: bybitProducts.map((product) => `tickers.${product.bybitSymbol}`),
      }],
      parser: (raw, receivedAt) => parseBybitMessage(raw, receivedAt, bybitMapping),
      subscriptionAckKeys: ["bybit:tickers"],
      subscriptionAckTimeoutMs: 10_000,
      idleTimeoutMs: 35_000,
      quoteTimeoutMs: 30_000,
      assets: bybitProducts.map((product) => product.id),
      sentinelAssets: [],
      pingMessage: () => ({ op: "ping" }),
    });
  }

  if (gateProducts.length > 0) {
    configs.push({
      id: "gate",
      label: "Gate Perp",
      url: "wss://fx-ws.gateio.ws/v4/ws/usdt",
      subscriptions: [() => ({
        time: Math.floor(Date.now() / 1_000),
        channel: "futures.tickers",
        event: "subscribe",
        payload: gateProducts.map((product) => product.gateSymbol),
      })],
      parser: (raw, receivedAt) => parseGateMessage(raw, receivedAt, gateMapping),
      subscriptionAckKeys: ["gate:tickers"],
      subscriptionAckTimeoutMs: 10_000,
      idleTimeoutMs: 35_000,
      quoteTimeoutMs: 30_000,
      assets: gateProducts.map((product) => product.id),
      sentinelAssets: [],
    });
  }

  if (bitstampProducts.length > 0) {
    configs.push({
      id: "bitstamp",
      label: "Bitstamp",
      url: "wss://ws.bitstamp.net",
      subscriptions: bitstampProducts.map((product) => ({
        event: "bts:subscribe",
        data: { channel: `live_trades_${product.bitstampSymbol}` },
      })),
      parser: (raw, receivedAt) => parseBitstampMessage(raw, receivedAt, bitstampMapping),
      idleTimeoutMs: 30_000,
      quoteTimeoutMs: 30_000,
      assets: bitstampProducts.map((product) => product.id),
      sentinelAssets: sentinelIds.filter((id) => (
        bitstampProducts.some((product) => product.id === id)
      )),
    });
  }

  if (bitfinexProducts.length > 0) {
    configs.push({
      id: "bitfinex",
      label: "Bitfinex",
      url: "wss://api-pub.bitfinex.com/ws/2",
      subscriptions: bitfinexSubscriptions,
      parser: createBitfinexTradesParser(bitfinexMapping),
      subscriptionAckKeys: bitfinexSubscriptions.map((subscription) => (
        subscription.channel === "trades"
          ? `trades:${subscription.symbol}`
          : `candles:${subscription.key}`
      )),
      subscriptionAckTimeoutMs: 10_000,
      idleTimeoutMs: 30_000,
      quoteTimeoutMs: 30_000,
      assets: bitfinexProducts.map((product) => product.id),
      sentinelAssets: sentinelIds.filter((id) => (
        bitfinexProducts.some((product) => product.id === id)
      )),
    });
  }

  return configs;
}

/** Opens only the frozen chart market, reusing the monitor's socket recovery. */
export function createExactPriceSocket({
  product,
  marketSource,
  onQuotes,
  WebSocketImpl = globalThis.WebSocket as unknown as WebSocketConstructor,
  now = () => Date.now(),
}: ExactPriceSocketOptions): ExactPriceSocket {
  if (marketSource !== "coinbase" && marketSource !== "bybit" && marketSource !== "gate" && marketSource !== "okx") {
    throw new TypeError("Unsupported exact price source");
  }
  const frozen = { ...product };
  if (marketSource === "coinbase") {
    if (frozen.marketType === "perpetual" || frozen.quoteCurrency === "USDT"
      || frozen.assetClass === "equity" || !/^[A-Z0-9][A-Z0-9._-]{0,63}-USD$/.test(frozen.id)) {
      throw new TypeError("Coinbase requires a real USD spot product");
    }
  } else if (marketSource === "okx") {
    if (!getOkxSymbol(frozen)) throw new TypeError("Missing exact OKX USDT symbol");
  } else {
    const match = /^([A-Z0-9][A-Z0-9.]{0,39})-USDT-PERP$/.exec(frozen.id);
    if (!match || frozen.marketType !== "perpetual" || frozen.quoteCurrency !== "USDT"
      || frozen.assetClass !== "equity") {
      throw new TypeError("An exact stock-related USDT perpetual is required");
    }
    if (marketSource === "bybit"
      && (typeof frozen.bybitSymbol !== "string" || !/^[A-Z0-9]{2,80}USDT$/.test(frozen.bybitSymbol))) {
      throw new TypeError("Missing exact Bybit symbol");
    }
    if (marketSource === "gate"
      && (typeof frozen.gateSymbol !== "string" || !/^[A-Z0-9]{1,80}_USDT$/.test(frozen.gateSymbol)
        || frozen.gateSymbol !== `${match[1]}_USDT`)) {
      throw new TypeError("Missing exact Gate symbol");
    }
  }
  if (!WebSocketImpl) throw new Error("WebSocket is not available in this runtime");
  // Building configurations is side-effect free; only this source gets a socket.
  const config = buildSourceConfigs(collectSubscriptions([frozen])).find((entry) => entry.id === marketSource);
  if (!config) throw new TypeError("Product is unavailable on this exchange");
  const connection = new ResilientSocket(config, WebSocketImpl, {
    onQuotes: (quotes) => onQuotes(quotes.filter((quote): quote is Quote => (
      quote.kind !== "utcOpen" && quote.asset === frozen.id && quote.marketSource === marketSource
    ))),
    onStatus: () => {},
  }, now);
  return {
    start: () => connection.start(),
    stop: () => connection.stop(),
    reconnectNow: () => connection.reconnectNow(),
  };
}

import test from "node:test";
import assert from "node:assert/strict";
import {
  CANDLE_HISTORY_LIMIT,
  CANDLE_INTERVALS,
  CandleHistoryError,
  bitgetCandlesUrl,
  candleIntervalLabel,
  candleSourceLabel,
  supportedCandleIntervals,
  createCandleHistoryLoader,
  fetchCandleHistory,
  fetchCandleHistoryPage,
  fetchRecentCandleHistory,
  parseBitgetCandles,
  type CandleInterval,
} from "./reference/candle-history.ts";
import {
  createCandleHistoryLoader as nativeLoader, fetchRecentCandleHistory as nativeRecent, supportsOkxReference,
} from "../src/candle-history.ts";
import { nativeHistory } from "../src/candle-native-history.ts";
import { inferProduct, MARKET_VENUES, type Product } from "../src/watchlist.ts";
import type { HistoryStore, StoredHistoryRange } from "../src/candle-history-store.ts";
import type { MarketSource } from "../src/price-feed.ts";

const BTC_PRODUCT: Product = {
  id: "BTC-USD",
  symbol: "BTC",
  name: "Bitcoin",
  krakenSymbol: "BTC/USD",
  bitstampSymbol: "btcusd",
  bitfinexSymbol: "tBTCUSD",
  fixed: true,
};

const MU_PRODUCT: Product = {
  id: "MU-USDT-PERP",
  symbol: "MU.P",
  name: "Micron Technology · USDT永续",
  krakenSymbol: null,
  bitstampSymbol: null,
  bitfinexSymbol: null,
  bybitSymbol: "MUUSDT",
  gateSymbol: "MU_USDT",
  quoteCurrency: "USDT",
  marketType: "perpetual",
  assetClass: "equity",
  fixed: false,
};

const EURUSD_PRODUCT: Product = {
  id: "EUR-USD-CFD", symbol: "EUR/USD", name: "欧元兑美元 外汇 CFD",
  venue: "bitget", marketType: "cfd", assetClass: "forex", quoteCurrency: "USD",
  krakenSymbol: null, bitstampSymbol: null, bitfinexSymbol: null, bitgetSymbol: "EURUSD", fixed: false,
};

function response(payload: unknown, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => payload,
  };
}

async function rejectsWithCode(
  promise: Promise<unknown>,
  code: CandleHistoryError["code"],
): Promise<void> {
  await assert.rejects(promise, (error: unknown) => (
    error instanceof CandleHistoryError && error.code === code
  ));
}

test("exposes only intervals supported for the selected source", () => {
  const intervals = (source: MarketSource | null) => supportedCandleIntervals(source).map(({ value }) => value);
  assert.deepEqual(CANDLE_INTERVALS.map(({ value }) => value),
    ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "8h", "12h", "1d", "1w"]);
  assert.deepEqual(intervals("coinbase"), ["1m", "5m", "15m", "30m", "1h", "4h", "6h", "1d", "1w"]);
  assert.deepEqual(intervals("gate"), ["1m", "5m", "15m", "30m", "1h", "4h", "8h", "1d", "1w"]);
  assert.deepEqual(intervals("bybit"), ["1m", "3m", "5m", "15m", "30m", "1h", "2h", "4h", "6h", "12h", "1d", "1w"]);
  assert.deepEqual(intervals("okx"), intervals("bybit"));
  assert.deepEqual(intervals("bitget"), ["1m", "15m", "1h", "4h", "1d"]);
  assert.deepEqual(intervals("eastmoney"), ["1m", "5m", "15m", "30m", "1d", "1w"]);
  assert.deepEqual(intervals(null), []);
  assert.deepEqual(intervals("bitfinex"), []);
  assert.equal(candleIntervalLabel("15m"), "15分");
  assert.equal(candleSourceLabel("coinbase"), "Coinbase");
  assert.equal(candleSourceLabel("bybit"), "Bybit");
  assert.equal(candleSourceLabel("gate"), "Gate");
  assert.equal(candleSourceLabel("bitget"), "Bitget");
  assert.equal(candleSourceLabel("kraken"), null);
  assert.equal(candleSourceLabel(null), null);
  assert.throws(
    () => candleIntervalLabel("11m" as CandleInterval),
    (error: unknown) => error instanceof CandleHistoryError && error.code === "invalid-interval",
  );
});

test("Eastmoney uses distinct cache keys and rejects mismatched cash symbols before native IPC", async () => {
  for (const [id, symbol] of [["DJIA-INDEX", "100.DJIA"], ["DIA-ETF", "107.DIA"]]) {
    const product = inferProduct(id)!;
    const requests: string[] = [];
    const transport = nativeHistory(async (_cmd, { request }) => {
      const { series, kind } = request as { series: string; kind: string };
      assert.deepEqual(JSON.parse(series), ["eastmoney", symbol, id, "1d"]);
      requests.push(kind);
      return { candles: [], nextBefore: 0 };
    });
    const options = { product, marketSource: "eastmoney", interval: "1d" } as const;
    await nativeLoader(options, undefined, transport)();
    await nativeRecent(options, transport);
    await rejectsWithCode(nativeRecent({ ...options, interval: "1h" }, transport), "invalid-interval");
    await rejectsWithCode(nativeRecent({ ...options, product: { ...product, eastmoneySymbol: "100.SPX" } }, transport), "missing-symbol");
    await rejectsWithCode(nativeRecent({ ...options, marketSource: "coinbase" }, transport), "invalid-product");
    assert.deepEqual(requests, ["history", "recent"]);
  }
});

test("Bitget CFD uses the same bid-side endpoint for all chart intervals and UTC daily opens", async () => {
  const midnight = Date.UTC(2026, 11, 16);
  const row = [String(midnight), "1.075940000000", "1.07625", "1.07582", "1.07603"];
  const payload = { code: "00000", data: [row] };
  const expected = { openTime: midnight, open: 1.07594, high: 1.07625, low: 1.07582, close: 1.07603 };
  const daily = new URL(bitgetCandlesUrl("EURUSD", "1d", 2));
  assert.equal(daily.origin, "https://api.bitget.com");
  assert.equal(daily.pathname, "/api/v3/cfd/market/history-candlestick");
  assert.deepEqual(Object.fromEntries(daily.searchParams), { symbol: "EURUSD", interval: "1d", side: "buy", limit: "2" });
  assert.deepEqual(parseBitgetCandles(payload, "1d"), [expected]);
  for (const { value: interval } of supportedCandleIntervals("bitget")) {
    const calls: URL[] = [];
    const options = {
      product: EURUSD_PRODUCT, marketSource: "bitget" as const, interval, now: () => midnight + 40_000,
      fetchImpl: async (url: string, init: RequestInit) => {
        calls.push(new URL(url));
        assert.deepEqual(init.headers, { Accept: "application/json" });
        assert.equal(init.cache, "no-store");
        return response(payload);
      },
    };
    const page = await createCandleHistoryLoader(options)();
    assert.deepEqual(page.candles, [expected]);
    assert.equal(page.capacity, interval === "1d" ? 90 : 100);
    assert.equal(page.nextBefore, midnight);
    assert.equal(page.historyComplete, undefined);
    assert.deepEqual((await fetchRecentCandleHistory(options)).candles, [expected]);
    assert.equal(calls.length, 2);
    for (const url of calls) {
      assert.equal(url.origin + url.pathname, daily.origin + daily.pathname);
      assert.equal(url.searchParams.get("symbol"), "EURUSD");
      assert.equal(url.searchParams.get("side"), "buy");
      assert.equal(url.searchParams.get("interval"), interval);
      assert.equal(url.searchParams.get("limit"), String(page.capacity));
      assert.equal(url.searchParams.has("startTime"), false);
    }
  }
});

test("Bitget pages skip closed weekends, filter overlaps and only stop on a successful empty older page", async () => {
  const friday = Date.UTC(2026, 11, 11, 21, 56);
  const sunday = Date.UTC(2026, 11, 13);
  const row = (time: number) => [String(time), "1.07828", "1.07838", "1.07827", "1.07831"];
  const calls: URL[] = [];
  let data = [row(friday), row(friday - 60_000), row(friday)];
  const options = {
    product: EURUSD_PRODUCT, marketSource: "bitget" as const, interval: "1m" as const, now: () => sunday,
    fetchImpl: async (url: string) => { calls.push(new URL(url)); return response({ code: "00000", data }); },
  };
  const load = createCandleHistoryLoader(options);
  const first = await load();
  assert.deepEqual(first.candles.map(c => c.openTime), [friday - 60_000, friday]);
  assert.equal(first.nextBefore, friday - 60_000);
  data = [row(friday - 60_000), row(friday - 120_000)];
  const older = await load(first.nextBefore);
  assert.equal(calls[1].searchParams.get("endTime"), String(first.nextBefore));
  assert.equal(calls[1].searchParams.has("startTime"), false);
  assert.deepEqual(older.candles.map(c => c.openTime), [friday - 120_000]);
  await rejectsWithCode(load(older.nextBefore), "malformed-response");
  data = [];
  const end = await load(older.nextBefore);
  assert.equal(end.historyComplete, true);
  assert.equal(end.nextBefore, 0);
  assert.equal((await fetchRecentCandleHistory(options)).historyComplete, false);
  assert.equal(calls.length, 5);
});

test("Bitget rejects invalid symbols, cross-market fallbacks and unsupported intervals before requesting", async () => {
  let requests = 0;
  const options = {
    product: EURUSD_PRODUCT, marketSource: "bitget" as const, interval: "1h" as const,
    fetchImpl: async () => { requests++; return response({ code: "00000", data: [] }); },
  };
  for (const product of [
    BTC_PRODUCT, MU_PRODUCT, { ...EURUSD_PRODUCT, bitgetSymbol: null },
    { ...EURUSD_PRODUCT, bitgetSymbol: "EURUSDUSDT" }, { ...EURUSD_PRODUCT, bitgetSymbol: "USDJPY" },
    { ...EURUSD_PRODUCT, venueUnavailable: true, bitgetSymbol: null },
  ]) {
    await rejectsWithCode(fetchCandleHistory({ ...options, product }), "missing-symbol");
  }
  await rejectsWithCode(fetchCandleHistory({ ...options, marketSource: "coinbase" }), "invalid-product");
  await rejectsWithCode(fetchCandleHistory({ ...options, interval: "5m" }), "invalid-interval");
  assert.equal(requests, 0);
});

test("Bitget rejects malformed or misaligned bid OHLC, provider errors and rate limits", async () => {
  const midnight = Date.UTC(2026, 11, 16);
  const valid = [String(midnight), "1.1", "1.3", "1.0", "1.2"];
  const request = (payload: unknown) => createCandleHistoryLoader({
    product: EURUSD_PRODUCT, marketSource: "bitget", interval: "1d", now: () => midnight + 10_000,
    fetchImpl: async () => response(payload),
  })();
  for (const row of [
    null, valid.slice(0, 4), [...valid, "12"], [String(midnight + 60_000), ...valid.slice(1)],
    [valid[0], "1.4", ...valid.slice(2)], [valid[0], true, ...valid.slice(2)], [valid[0], "0", ...valid.slice(2)],
  ]) {
    await rejectsWithCode(request({ code: "00000", data: [valid, row] }), "malformed-response");
  }
  await rejectsWithCode(request({ code: "00000", data: null }), "malformed-response");
  await rejectsWithCode(request({ code: "40020", data: [] }), "provider");
  for (const code of ["429", "25004"]) {
    await assert.rejects(request({ code, data: null }),
      (e: unknown) => e instanceof CandleHistoryError && e.status === 429);
  }
});

test("uses exact native durations and UTC weekly mappings for new source intervals", async () => {
  const monday = Date.UTC(2026, 10, 23);
  const now = () => monday + 180_000;
  const swaps = { ...MU_PRODUCT, okxSymbol: "MU-USDT-SWAP" };
  for (const [source, product, mapping] of [
    ["bybit", MU_PRODUCT, { "3m": "3", "30m": "30", "2h": "120", "4h": "240", "6h": "360", "12h": "720", "1w": "W" }],
    ["gate", MU_PRODUCT, { "30m": "30m", "4h": "4h", "8h": "8h", "1w": "1w" }],
    ["okx", swaps, { "3m": "3m", "30m": "30m", "2h": "2H", "4h": "4H", "6h": "6Hutc", "12h": "12Hutc", "1w": "1Wutc" }],
    ["coinbase", BTC_PRODUCT, { "6h": "21600" }],
  ] as const) {
    for (const [interval, expected] of Object.entries(mapping)) {
      let called = false;
      await fetchCandleHistoryPage({ product, marketSource: source, interval: interval as CandleInterval, now,
        fetchImpl: async (url) => {
          called = true;
          const query = new URL(url).searchParams;
          assert.equal(query.get(source === "okx" ? "bar" : source === "coinbase" ? "granularity" : "interval"), expected);
          if (source === "okx") return response({ code: "0", data: [] });
          if (source === "bybit") return response({ retCode: 0, result: { symbol: "MUUSDT", list: [] } });
          return response([]);
        },
      });
      assert.ok(called);
    }
  }
  await rejectsWithCode(fetchRecentCandleHistory({
    product: BTC_PRODUCT, marketSource: "coinbase", interval: "8h", now,
    fetchImpl: async () => { throw new Error("unexpected request"); },
  }), "invalid-interval");
  await rejectsWithCode(fetchRecentCandleHistory({
    product: MU_PRODUCT, marketSource: "gate", interval: "1w", now,
    fetchImpl: async () => response([{ t: monday / 1000 - 86_400, o: 10, h: 11, l: 9, c: 10 }]),
  }), "malformed-response");
});

test("backward paging uses venue-specific request sizes and retains the whole ordered page", async () => {
  const hour = 3_600_000;
  const before = Date.UTC(2026, 10, 1);
  for (const [source, product, size] of [
    ["coinbase", BTC_PRODUCT, 300],
    ["bybit", MU_PRODUCT, 1_000],
    ["gate", MU_PRODUCT, 1_000],
    ["okx", { ...MU_PRODUCT, okxSymbol: "MU-USDT-SWAP" }, 300],
    ["bitget", EURUSD_PRODUCT, 100],
  ] as const) {
    const times = Array.from({ length: size }, (_, i) => before - (i + 1) * hour);
    const loader = createCandleHistoryLoader({
      product, marketSource: source, interval: "1h",
      fetchImpl: async url => {
        const params = new URL(url).searchParams;
        if (source === "coinbase") {
          assert.equal(Date.parse(params.get("start")!), before - size * hour);
          return response(times.map(t => [t / 1_000, 95, 110, 100, 105, 5]));
        }
        if (source === "gate") {
          assert.equal(Number(params.get("from")), (before - size * hour) / 1_000);
          return response(times.map(t => ({ t: t / 1_000, o: 100, h: 110, l: 95, c: 105, v: 5 })));
        }
        assert.equal(Number(params.get("limit")), size);
        const rows = times.map(t => [String(t), "100", "110", "95", "105"]);
        if (source === "bybit") return response({ retCode: 0, result: { symbol: "MUUSDT", list: rows } });
        if (source === "okx") return response({ code: "0", data: rows.map(row => [...row, "1", "2", "3", "1"]) });
        return response({ code: "00000", data: rows });
      },
    });
    const page = await loader(before);
    assert.equal(page.capacity, size);
    assert.equal(page.nextBefore, before - size * hour);
    assert.deepEqual(page.candles.map(candle => candle.openTime), times.reverse());
  }
});

for (const [interval, componentMinutes, count] of [
  ["30m", 15, 2], ["4h", 60, 4], ["1w", 1440, 7],
] as const) {
  test(`Coinbase ${interval} combines sorted real components, preserves gaps and pages at full bucket boundaries`, async () => {
    const start = Date.UTC(2026, 10, 23);
    const component = componentMinutes * 60_000;
    const duration = count * component;
    const capacity = Math.floor(240 / count);
    const expectedStart = start - (capacity - 1) * duration;
    const until = start + component - 1;
    const row = (t: number, o: number, h: number, l: number, c: number) => [t / 1000, l, h, o, c, 1];
    const queries: URL[] = [];
    // Empty intervening bucket; oldest row of the older group has the opening price.
    const data = [
      row(start, 100, 111, 99, 110),
      row(start - duration - component, 100, 120, 97, 108),
      row(start - 2 * duration, 104, 106, 90, 100),
      row(start, 1, 999, 1, 999),
      row(expectedStart - component, 201, 210, 200, 205),
    ];
    const opts = {
      marketSource: "coinbase" as const, product: BTC_PRODUCT, interval, now: () => until,
      fetchImpl: async (url: string) => { queries.push(new URL(url)); return response(data); },
    };
    const loader = createCandleHistoryLoader(opts);
    const page = await loader();
    const expected = [
      { openTime: start - 2 * duration, open: 104, high: 120, low: 90, close: 108, volume: 2 },
      { openTime: start, open: 100, high: 111, low: 99, close: 110, volume: 1 },
    ];
    assert.deepEqual(page.candles, expected);
    assert.equal(page.nextBefore, expectedStart);
    assert.equal(page.capacity, capacity);
    data.push(row(start + component, 110, 115, 102, 114));
    const recent = await fetchRecentCandleHistory({ ...opts, now: () => start + component });
    assert.deepEqual(recent.candles, [expected[0], { ...expected[1], high: 115, close: 114, volume: 2 }]);
    const older = await loader(page.nextBefore);
    assert.deepEqual(older.candles, [{ openTime: expectedStart - duration, open: 201, high: 210, low: 200, close: 205, volume: 1 }]);
    for (const url of queries) assert.equal(url.searchParams.get("granularity"), String(component / 1000));
    assert.equal(queries[0].searchParams.get("start"), new Date(expectedStart).toISOString());
    assert.equal(queries[2].searchParams.get("end"), new Date(expectedStart - 1).toISOString());
    const olderCapacity = Math.floor(300 / count);
    assert.equal(older.capacity, olderCapacity);
    assert.equal(older.nextBefore, expectedStart - olderCapacity * duration);
  });
}

test("fetches, validates, de-duplicates, and sorts Coinbase USD spot candles", async () => {
  const now = Date.parse("2026-09-01T12:34:56.789Z");
  const bucket = Math.floor(now / 60_000) * 60_000;
  const calls: Array<{ url: string; init: RequestInit }> = [];
  const candles = await fetchCandleHistory({
    product: BTC_PRODUCT,
    marketSource: "coinbase",
    interval: "1m",
    now: () => now,
    fetchImpl: async (url, init) => {
      calls.push({ url, init });
      return response([
        [(bucket - 60_000) / 1_000, "101", "110", "102", "109", "2"],
        [(bucket - 60_000) / 1_000, "1", "999", "1", "999", "2"],
        [(bucket - 120_000) / 1_000, "99", "105", "100", "104", "3"],
        [(bucket - 180_000) / 1_000, "100", "102", "101", "103", "1"],
        [(bucket - (CANDLE_HISTORY_LIMIT + 10) * 60_000) / 1_000, "1", "2", "1", "2", "1"],
      ]);
    },
  });

  assert.deepEqual(candles, [
    { openTime: bucket - 120_000, open: 100, high: 105, low: 99, close: 104, volume: 3 },
    { openTime: bucket - 60_000, open: 102, high: 110, low: 101, close: 109, volume: 2 },
  ]);
  assert.equal(calls.length, 1);
  const url = new URL(calls[0].url);
  assert.equal(url.origin, "https://api.exchange.coinbase.com");
  assert.equal(url.pathname, "/products/BTC-USD/candles");
  assert.equal(url.searchParams.get("granularity"), "60");
  assert.equal(Date.parse(url.searchParams.get("end")!), now);
  assert.equal(
    Date.parse(url.searchParams.get("start")!),
    bucket - ((CANDLE_HISTORY_LIMIT - 1) * 60_000),
  );
  assert.equal(calls[0].init.cache, "no-store");
  assert.deepEqual(calls[0].init.headers, { Accept: "application/json" });
  assert.equal(Object.prototype.hasOwnProperty.call(calls[0].init.headers!, "Authorization"), false);
  assert.ok(calls[0].init.signal instanceof AbortSignal);
});

test("fetches Bybit candles with the exact catalog symbol and provider interval", async () => {
  const now = Date.parse("2026-09-01T12:34:56.000Z");
  const bucket = Math.floor(now / 3_600_000) * 3_600_000;
  let requestedUrl = "";
  const candles = await fetchCandleHistory({
    product: MU_PRODUCT,
    marketSource: "bybit",
    interval: "1h",
    now: () => now,
    fetchImpl: async (url) => {
      requestedUrl = url;
      return response({
        retCode: 0,
        result: {
          symbol: "MUUSDT",
          list: [
            [String(bucket), "102", "110", "101", "109", "4", "400"],
            [String(bucket - 3_600_000), "100", "105", "99", "104", "3", "300"],
          ],
        },
      });
    },
  });

  assert.deepEqual(candles.map((candle) => candle.openTime), [bucket - 3_600_000, bucket]);
  assert.deepEqual(candles.map(candle => candle.volume), [3, 4]);
  const url = new URL(requestedUrl);
  assert.equal(url.origin, "https://api.bybit.com");
  assert.equal(url.pathname, "/v5/market/kline");
  assert.equal(url.searchParams.get("category"), "linear");
  assert.equal(url.searchParams.get("symbol"), "MUUSDT");
  assert.equal(url.searchParams.get("interval"), "60");
  assert.equal(url.searchParams.get("limit"), String(CANDLE_HISTORY_LIMIT));
  assert.equal(url.searchParams.has("start"), false);
  assert.equal(url.searchParams.get("end"), String(now));
});

test("fetches Gate candles with the exact catalog contract and second timestamps", async () => {
  const now = Date.parse("2026-09-01T12:34:56.000Z");
  const bucket = Math.floor(now / 86_400_000) * 86_400_000;
  let requestedUrl = "";
  const candles = await fetchCandleHistory({
    product: MU_PRODUCT,
    marketSource: "gate",
    interval: "1d",
    now: () => now,
    fetchImpl: async (url) => {
      requestedUrl = url;
      return response([
        { t: String(bucket / 1_000), o: "100", h: "110", l: "99", c: "109", v: "0" },
        { t: String((bucket - 86_400_000) / 1_000), o: "98", h: "105", l: "95", c: "101" },
      ]);
    },
  });

  assert.deepEqual(candles.map((candle) => candle.openTime), [bucket - 86_400_000, bucket]);
  assert.deepEqual(candles.map(candle => candle.volume), [undefined, 0]);
  const url = new URL(requestedUrl);
  assert.equal(url.origin, "https://api.gateio.ws");
  assert.equal(url.pathname, "/api/v4/futures/usdt/candlesticks");
  assert.equal(url.searchParams.get("contract"), "MU_USDT");
  assert.equal(url.searchParams.get("interval"), "1d");
  assert.equal(
    url.searchParams.get("from"),
    String((bucket - ((CANDLE_HISTORY_LIMIT - 1) * 86_400_000)) / 1_000),
  );
  assert.equal(url.searchParams.get("to"), String(Math.floor(now / 1_000)));
});

test("caps normalized history at the latest 240 candles", async () => {
  const now = Date.parse("2026-09-01T12:00:00.000Z");
  const payload = Array.from({ length: CANDLE_HISTORY_LIMIT + 20 }, (_, index) => {
    const time = (now - (index * 60_000)) / 1_000;
    return [time, "99", "105", "100", "104", "1"];
  });
  const candles = await fetchCandleHistory({
    product: BTC_PRODUCT,
    marketSource: "coinbase",
    interval: "1m",
    now: () => now,
    fetchImpl: async () => response(payload),
  });

  assert.equal(candles.length, CANDLE_HISTORY_LIMIT);
  assert.equal(candles[0].openTime, now - ((CANDLE_HISTORY_LIMIT - 1) * 60_000));
  assert.equal(candles.at(-1)!.openTime, now);
});

test("rejects unavailable display sources without making a fallback request", async () => {
  let fetchCalls = 0;
  const fetchImpl = async () => {
    fetchCalls += 1;
    return response([]);
  };
  for (const marketSource of ["kraken", "bitstamp", "bitfinex", null] as const) {
    await rejectsWithCode(fetchCandleHistory({
      product: BTC_PRODUCT,
      marketSource,
      interval: "1m",
      fetchImpl,
    }), "unsupported-source");
  }
  assert.equal(fetchCalls, 0);
});

test("rejects cross-class products and missing exact perpetual mappings", async () => {
  const unusedFetch = async () => response([]);
  await rejectsWithCode(fetchCandleHistory({
    product: MU_PRODUCT,
    marketSource: "coinbase",
    interval: "5m",
    fetchImpl: unusedFetch,
  }), "invalid-product");
  await rejectsWithCode(fetchCandleHistory({
    product: BTC_PRODUCT,
    marketSource: "bybit",
    interval: "5m",
    fetchImpl: unusedFetch,
  }), "invalid-product");
  await rejectsWithCode(fetchCandleHistory({
    product: { ...MU_PRODUCT, bybitSymbol: null },
    marketSource: "bybit",
    interval: "5m",
    fetchImpl: unusedFetch,
  }), "missing-symbol");
  await rejectsWithCode(fetchCandleHistory({
    product: { ...MU_PRODUCT, gateSymbol: "AAPL_USDT" },
    marketSource: "gate",
    interval: "5m",
    fetchImpl: unusedFetch,
  }), "missing-symbol");
});

test("distinguishes empty history from provider, HTTP, and malformed responses", async () => {
  const now = Date.parse("2026-09-01T12:00:00.000Z");
  assert.deepEqual(await fetchCandleHistory({
    product: BTC_PRODUCT,
    marketSource: "coinbase",
    interval: "5m",
    now: () => now,
    fetchImpl: async () => response([]),
  }), []);
  assert.deepEqual(await fetchCandleHistory({
    product: MU_PRODUCT,
    marketSource: "bybit",
    interval: "5m",
    now: () => now,
    fetchImpl: async () => response({ retCode: 0, result: { symbol: "MUUSDT", list: [] } }),
  }), []);

  await rejectsWithCode(fetchCandleHistory({
    product: BTC_PRODUCT,
    marketSource: "coinbase",
    interval: "5m",
    now: () => now,
    fetchImpl: async () => response([], 429),
  }), "http");
  await rejectsWithCode(fetchCandleHistory({
    product: MU_PRODUCT,
    marketSource: "bybit",
    interval: "5m",
    now: () => now,
    fetchImpl: async () => response({ retCode: 10001, retMsg: "bad request" }),
  }), "provider");
  await rejectsWithCode(fetchCandleHistory({
    product: MU_PRODUCT,
    marketSource: "bybit",
    interval: "5m",
    now: () => now,
    fetchImpl: async () => response({
      retCode: 0,
      result: { symbol: "AAPLUSDT", list: [] },
    }),
  }), "malformed-response");
  await rejectsWithCode(fetchCandleHistory({
    product: MU_PRODUCT,
    marketSource: "gate",
    interval: "5m",
    now: () => now,
    fetchImpl: async () => response([{ t: "bad", o: "1", h: "2", l: "1", c: "2" }]),
  }), "malformed-response");
  await rejectsWithCode(fetchCandleHistory({
    product: BTC_PRODUCT,
    marketSource: "coinbase",
    interval: "5m",
    now: () => now,
    fetchImpl: async () => ({
      ok: true,
      status: 200,
      json: async () => {
        throw new SyntaxError("bad json");
      },
    }),
  }), "malformed-response");
});

test("preserves AbortError for already-aborted and in-flight requests", async () => {
  const now = Date.parse("2026-09-01T12:00:00.000Z");
  const alreadyAborted = new AbortController();
  alreadyAborted.abort();
  let fetchCalls = 0;
  await assert.rejects(fetchCandleHistory({
    product: BTC_PRODUCT,
    marketSource: "coinbase",
    interval: "1m",
    now: () => now,
    signal: alreadyAborted.signal,
    fetchImpl: async () => {
      fetchCalls += 1;
      return response([]);
    },
  }), (error: unknown) => error instanceof Error && error.name === "AbortError");
  assert.equal(fetchCalls, 0);

  const controller = new AbortController();
  let markStarted!: () => void;
  const started = new Promise<void>((resolve) => {
    markStarted = resolve;
  });
  const pending = fetchCandleHistory({
    product: BTC_PRODUCT,
    marketSource: "coinbase",
    interval: "1m",
    now: () => now,
    signal: controller.signal,
    fetchImpl: async (_url, init) => new Promise((_resolve, reject) => {
      markStarted();
      init.signal!.addEventListener("abort", () => {
        reject(new DOMException("aborted", "AbortError"));
      }, { once: true });
    }),
  });
  await started;
  controller.abort();
  await assert.rejects(pending, (error: unknown) => error instanceof Error && error.name === "AbortError");

  const parsingController = new AbortController();
  let finishJson!: () => void;
  let markJsonStarted!: () => void;
  const jsonStarted = new Promise<void>((resolve) => {
    markJsonStarted = resolve;
  });
  const parsing = fetchCandleHistory({
    product: BTC_PRODUCT,
    marketSource: "coinbase",
    interval: "1m",
    now: () => now,
    signal: parsingController.signal,
    fetchImpl: async () => response(new Promise<void>((resolve) => {
      finishJson = resolve;
      markJsonStarted();
    })),
  });
  await jsonStarted;
  parsingController.abort();
  finishJson();
  await assert.rejects(parsing, (error: unknown) => (
    error instanceof Error && error.name === "AbortError"
  ));
});

test("the chart never uses WebView fetch when the native history command is unavailable", async () => {
  const originalFetch = globalThis.fetch;
  let called = false;
  globalThis.fetch = () => { called = true; throw Error("unexpected external request"); };
  try {
    const options = { product: BTC_PRODUCT, marketSource: "coinbase", interval: "1d" } as const;
    await rejectsWithCode(nativeLoader(options)(), "fetch-unavailable");
    await rejectsWithCode(nativeRecent(options), "fetch-unavailable");
    assert.equal(called, false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("native chart history sends exact series, independent recent repairs and one lazy origin probe", async () => {
  const calls: { kind: string; id: number; series: string; before?: number }[] = [];
  const time = Date.UTC(2026, 10, 1);
  const transport = nativeHistory(async (command, args) => {
    assert.equal(command, "fetch_market_history");
    const request = args.request as typeof calls[number];
    calls.push(request);
    if (request.kind === "origin") return time - 86_400_000;
    if (request.before) return { candles: [], nextBefore: 0 };
    return { candles: [{ openTime: time, open: 99, high: 101, low: 95, close: 100 }], nextBefore: time };
  });
  const options = { product: BTC_PRODUCT, marketSource: "coinbase", interval: "1d", now: () => time } as const;
  const load = nativeLoader(options, undefined, transport);
  assert.equal((await load()).nextBefore, time);
  assert.equal((await nativeRecent(options, transport)).candles[0].close, 100);
  assert.equal((await load(time)).historyComplete, true);
  assert.equal((await load(time - 86_400_000)).historyComplete, true);
  assert.deepEqual(calls.map(c => c.kind), ["history", "recent", "history", "origin", "history"]);
  assert.equal(new Set(calls.map(c => c.id)).size, calls.length);
  for (const call of calls) {
    assert.ok(Number.isSafeInteger(call.id));
    assert.equal(call.series, JSON.stringify(["coinbase", "BTC-USD", "BTC-USD", "1d"]));
    assert.deepEqual(Object.keys(call).sort(), ["before", "id", "kind", "series"]);
  }
});

test("native errors retain retry status and abort cancels only the active request", async () => {
  const options = { product: BTC_PRODUCT, marketSource: "coinbase", interval: "1d" } as const;
  const unavailable = nativeHistory(async () => { throw { code: "http", message: "受限", status: 429 }; });
  await assert.rejects(nativeRecent(options, unavailable),
    (error: unknown) => error instanceof CandleHistoryError && error.status === 429);
  const limitedOrigin = nativeHistory(async (_command, { request }) => {
    if ((request as { kind: string }).kind === "origin") throw { code: "http", message: "受限", status: 403 };
    return { candles: [], nextBefore: 1 };
  });
  const load = nativeLoader(options, undefined, limitedOrigin);
  assert.equal((await load()).olderRetryAfterMs, 600_000);
  assert.equal((await load()).olderRetryAfterMs, undefined);

  const controller = new AbortController();
  const calls: string[] = [];
  let requestId: number | undefined;
  const pending = nativeHistory(async (command, args) => {
    calls.push(command);
    if (command === "cancel_market_history") {
      assert.equal(args.id, requestId);
      return;
    }
    requestId = (args.request as { id: number }).id;
    return new Promise(() => {});
  });
  const request = nativeRecent({ ...options, signal: controller.signal }, pending);
  controller.abort();
  await assert.rejects(request, { name: "AbortError" });
  await assert.rejects(nativeRecent({ ...options, signal: controller.signal }, pending), { name: "AbortError" });
  assert.deepEqual(calls, ["fetch_market_history", "cancel_market_history"]);
});

test("wraps ordinary transport failures without changing abort failures", async () => {
  await rejectsWithCode(fetchCandleHistory({
    product: BTC_PRODUCT,
    marketSource: "coinbase",
    interval: "1d",
    now: () => Date.parse("2026-09-01T12:00:00.000Z"),
    fetchImpl: async () => {
      throw new TypeError("offline");
    },
  }), "network");
  await rejectsWithCode(fetchCandleHistory({
    product: BTC_PRODUCT,
    marketSource: "coinbase",
    interval: "1d",
    fetchImpl: null,
  }), "fetch-unavailable");
});

test("all declared market sources remain covered by the strict source boundary", () => {
  assert.deepEqual(MARKET_VENUES.map(candleSourceLabel), ["Coinbase", null, null, null, "Bybit", "Gate", "OKX", "Bitget", "东财·延时"]);
});

test("history pages use exclusive older windows for every provider and interval", async () => {
  const before = Date.parse("2026-09-01T00:00:00.000Z");
  const intervals = [
    { interval: "1m", duration: 60_000, coinbase: "60", bybit: "1" },
    { interval: "5m", duration: 300_000, coinbase: "300", bybit: "5" },
    { interval: "15m", duration: 900_000, coinbase: "900", bybit: "15" },
    { interval: "1h", duration: 3_600_000, coinbase: "3600", bybit: "60" },
    { interval: "1d", duration: 86_400_000, coinbase: "86400", bybit: "D" },
  ] as const;

  for (const source of ["coinbase", "bybit", "gate"] as const) {
    for (const entry of intervals) {
      let requestedUrl = "";
      const page = await fetchCandleHistoryPage({
        product: source === "coinbase" ? BTC_PRODUCT : MU_PRODUCT,
        marketSource: source,
        interval: entry.interval,
        before,
        now: () => { throw new Error("Older pages must use their frozen cursor"); },
        fetchImpl: async (url) => {
          requestedUrl = url;
          return response(source === "bybit"
            ? { retCode: 0, result: { symbol: "MUUSDT", list: [] } }
            : []);
        },
      });
      const start = before - CANDLE_HISTORY_LIMIT * entry.duration;
      assert.deepEqual(page, source === "bybit"
        ? { candles: [], nextBefore: 0, historyComplete: true }
        : { candles: [], nextBefore: start });
      const url = new URL(requestedUrl);
      if (source === "coinbase") {
        assert.equal(url.origin, "https://api.exchange.coinbase.com");
        assert.equal(url.pathname, "/products/BTC-USD/candles");
        assert.equal(url.searchParams.get("granularity"), entry.coinbase);
        assert.equal(Date.parse(url.searchParams.get("start")!), start);
        assert.equal(Date.parse(url.searchParams.get("end")!), before - 1);
      } else if (source === "bybit") {
        assert.equal(url.origin, "https://api.bybit.com");
        assert.equal(url.pathname, "/v5/market/kline");
        assert.equal(url.searchParams.get("symbol"), "MUUSDT");
        assert.equal(url.searchParams.get("category"), "linear");
        assert.equal(url.searchParams.get("interval"), entry.bybit);
        assert.equal(url.searchParams.has("start"), false);
        assert.equal(Number(url.searchParams.get("end")), before - 1);
        assert.equal(Number(url.searchParams.get("limit")), CANDLE_HISTORY_LIMIT);
      } else {
        assert.equal(url.origin, "https://api.gateio.ws");
        assert.equal(url.pathname, "/api/v4/futures/usdt/candlesticks");
        assert.equal(url.searchParams.get("contract"), "MU_USDT");
        assert.equal(url.searchParams.get("interval"), entry.interval);
        assert.equal(Number(url.searchParams.get("from")), start / 1_000);
        assert.equal(Number(url.searchParams.get("to")), before / 1_000 - 1);
        assert.equal(url.searchParams.has("limit"), false);
      }
    }
  }
});

test("adjacent pages exclude repeated provider boundaries and retain the complete page", async () => {
  const now = Date.parse("2026-09-01T12:34:56.789Z");
  const bucket = Math.floor(now / 60_000) * 60_000;
  const oldestRecent = bucket - (CANDLE_HISTORY_LIMIT - 1) * 60_000;
  const first = await fetchCandleHistoryPage({
    product: BTC_PRODUCT,
    marketSource: "coinbase",
    interval: "1m",
    now: () => now,
    fetchImpl: async () => response([[oldestRecent / 1_000, 99, 105, 100, 104]]),
  });
  assert.equal(first.nextBefore, oldestRecent);

  for (const source of ["coinbase", "bybit", "gate"] as const) {
    const times = Array.from({ length: CANDLE_HISTORY_LIMIT + 2 }, (_, i) => oldestRecent - i * 60_000);
    times.splice(2, 0, times[1]);
    const payload = source === "coinbase"
      ? times.map((time) => [time / 1_000, 99, 105, 100, 104])
      : source === "bybit"
        ? { retCode: 0, result: {
          symbol: "MUUSDT",
          list: times.map((time) => [String(time), "100", "105", "99", "104"]),
        } }
        : times.map((time) => ({ t: time / 1_000, o: 100, h: 105, l: 99, c: 104 }));
    const older = await fetchCandleHistoryPage({
      product: source === "coinbase" ? BTC_PRODUCT : MU_PRODUCT,
      marketSource: source,
      interval: "1m",
      before: first.nextBefore,
      fetchImpl: async () => response(payload),
    });
    assert.equal(older.candles.length, CANDLE_HISTORY_LIMIT);
    assert.equal(older.nextBefore, oldestRecent - CANDLE_HISTORY_LIMIT * 60_000);
    assert.equal(older.candles[0].openTime, older.nextBefore);
    assert.equal(older.candles.at(-1)!.openTime, oldestRecent - 60_000);
    assert.equal(new Set(older.candles.map((candle) => candle.openTime)).size, CANDLE_HISTORY_LIMIT);
    assert.ok(older.candles.every((candle) => candle.openTime < first.candles[0].openTime));
  }
});

test("sparse and empty windows advance by the scanned range instead of the returned candles", async () => {
  const before = Date.parse("2026-09-01T12:00:00.000Z");
  const sparse = await fetchCandleHistoryPage({
    product: BTC_PRODUCT,
    marketSource: "coinbase",
    interval: "1m",
    before,
    fetchImpl: async () => response([
      [(before - 5 * 60_000) / 1_000, 99, 105, 100, 104],
      [(before - 100 * 60_000) / 1_000, 99, 105, 100, 104],
    ]),
  });
  assert.equal(sparse.nextBefore, before - CANDLE_HISTORY_LIMIT * 60_000);
  assert.deepEqual(sparse.candles.map((candle) => candle.openTime), [
    before - 100 * 60_000,
    before - 5 * 60_000,
  ]);
  const empty = await fetchCandleHistoryPage({
    product: BTC_PRODUCT,
    marketSource: "coinbase",
    interval: "1m",
    before: sparse.nextBefore,
    fetchImpl: async () => response([]),
  });
  assert.deepEqual(empty, {
    candles: [],
    nextBefore: before - 2 * CANDLE_HISTORY_LIMIT * 60_000,
  });
});

test("history pagination validates time and ends at the epoch without a negative cursor", async () => {
  let fetchCalls = 0;
  const options = {
    product: BTC_PRODUCT,
    marketSource: "coinbase" as const,
    interval: "1m" as const,
    fetchImpl: async () => { fetchCalls += 1; return response([]); },
  };
  for (const before of [0, -1, NaN, Infinity, 1.5, Number.MAX_SAFE_INTEGER, "1", null]) {
    await rejectsWithCode(fetchCandleHistoryPage({
      ...options,
      before: before as number,
    }), "invalid-time");
  }
  for (const now of [0, -1, NaN, Infinity, Number.MAX_SAFE_INTEGER, 1]) {
    await rejectsWithCode(fetchCandleHistory({ ...options, now: () => now }), "invalid-time");
  }
  await rejectsWithCode(fetchCandleHistory({
    ...options,
    now: () => { throw new Error("clock unavailable"); },
  }), "invalid-time");
  assert.equal(fetchCalls, 0);

  let requestedUrl = "";
  const last = await fetchCandleHistoryPage({
    ...options,
    before: 60_000,
    fetchImpl: async (url) => { requestedUrl = url; return response([]); },
  });
  assert.deepEqual(last, { candles: [], nextBefore: 0 });
  const url = new URL(requestedUrl);
  assert.equal(Date.parse(url.searchParams.get("start")!), 0);
  assert.equal(Date.parse(url.searchParams.get("end")!), 59_999);
});

test("older pages reject unsupported sources before making any request", async () => {
  let fetchCalls = 0;
  for (const marketSource of [null, undefined, "kraken", "bitstamp", "bitfinex"] as const) {
    await rejectsWithCode(fetchCandleHistoryPage({
      product: BTC_PRODUCT,
      marketSource,
      interval: "1m",
      before: Date.parse("2026-09-01T12:00:00.000Z"),
      fetchImpl: async () => { fetchCalls += 1; return response([]); },
    }), "unsupported-source");
  }
  assert.equal(fetchCalls, 0);
});

test("older pages remain cancellable before fetch, in transport, and while parsing", async () => {
  const options = {
    product: BTC_PRODUCT,
    marketSource: "coinbase" as const,
    interval: "1m" as const,
    before: Date.parse("2026-09-01T12:00:00.000Z"),
  };
  const isAbort = (error: unknown): boolean => error instanceof Error && error.name === "AbortError";
  const alreadyAborted = new AbortController();
  alreadyAborted.abort();
  await assert.rejects(fetchCandleHistoryPage({
    ...options,
    signal: alreadyAborted.signal,
    fetchImpl: async () => { assert.fail("Aborted page must not fetch"); },
  }), isAbort);

  for (const phase of ["transport", "json"] as const) {
    const controller = new AbortController();
    let markStarted!: () => void;
    const started = new Promise<void>((resolve) => { markStarted = resolve; });
    let finishJson!: () => void;
    const pending = fetchCandleHistoryPage({
      ...options,
      signal: controller.signal,
      fetchImpl: async (_url, init) => {
        if (phase === "transport") {
          return new Promise((_resolve, reject) => {
            init.signal!.addEventListener("abort", () => reject(new DOMException("aborted", "AbortError")));
            markStarted();
          });
        }
        return {
          ok: true,
          status: 200,
          json: async () => new Promise<unknown>((resolve) => {
            finishJson = () => resolve([]);
            markStarted();
          }),
        };
      },
    });
    await started;
    controller.abort();
    if (phase === "json") finishJson();
    await assert.rejects(pending, isAbort);
  }
});

test("Bybit end-only history crosses sparse time gaps and requires an empty page to confirm origin", async () => {
  const before = Date.parse("2026-09-01T00:00:00Z");
  const oldest = before - 500 * 86_400_000;
  const calls: string[] = [];
  const load = createCandleHistoryLoader({
    product: MU_PRODUCT, marketSource: "bybit", interval: "1d",
    fetchImpl: async (url) => {
      calls.push(url);
      return response({ retCode: 0, result: { symbol: "MUUSDT", list: calls.length === 1
        ? [[String(oldest), "100", "105", "99", "104"]] : [] } });
    },
  });
  const sparse = await load(before);
  assert.equal(sparse.candles[0].openTime, oldest);
  assert.equal(sparse.nextBefore, oldest);
  assert.equal(sparse.historyComplete, undefined);
  const last = await load(sparse.nextBefore);
  assert.deepEqual(last, { candles: [], nextBefore: 0, historyComplete: true });
  assert.equal(calls.length, 2);
  assert.ok(calls.every((url) => !new URL(url).searchParams.has("start")));
});

test("Bybit rejects an ignored end cursor instead of declaring an empty normalized page complete", async () => {
  const before = Date.parse("2026-09-01T00:00:00Z");
  await rejectsWithCode(fetchCandleHistoryPage({
    product: MU_PRODUCT, marketSource: "bybit", interval: "1h", before,
    fetchImpl: async () => response({ retCode: 0, result: { symbol: "MUUSDT", list: [
      [String(before), "100", "105", "99", "104"],
    ] } }),
  }), "malformed-response");
});

test("Coinbase confirms origin only after scanning through verified trade 1's interval bucket", async () => {
  const now = Date.parse("2026-09-01T12:00:00Z");
  const firstTrade = now - 600 * 60_000 + 17_000;
  const firstBucket = Math.floor(firstTrade / 60_000) * 60_000;
  const calls: string[] = [];
  const load = createCandleHistoryLoader({
    product: BTC_PRODUCT, marketSource: "coinbase", interval: "1m", now: () => now,
    fetchImpl: async (url) => {
      calls.push(url);
      const query = new URL(url);
      if (query.pathname.endsWith("/trades")) {
        assert.equal(query.pathname, "/products/BTC-USD/trades");
        assert.equal(query.searchParams.get("limit"), "1");
        return response(query.searchParams.get("after") === "2"
          ? [{ trade_id: 1, time: new Date(firstTrade).toISOString() }] : []);
      }
      const start = Date.parse(query.searchParams.get("start")!);
      const end = Date.parse(query.searchParams.get("end")!);
      return response(firstBucket >= start && firstBucket <= end
        ? [[firstBucket / 1_000, 99, 105, 100, 104]] : []);
    },
  });
  const first = await load();
  assert.equal(first.historyComplete, undefined);
  const second = await load(first.nextBefore);
  assert.equal(second.historyComplete, undefined);
  const last = await load(second.nextBefore);
  assert.equal(last.historyComplete, true);
  assert.equal(last.candles[0].openTime, firstBucket);
  assert.equal(calls.filter((url) => new URL(url).pathname.endsWith("/trades")).length, 2);
  assert.ok(calls.every((url) => !new URL(url).searchParams.has("before")));
});

for (const source of ["coinbase", "gate"] as const) {
  test(`${source} delivers nonempty short history without waiting for origin metadata`, async () => {
    const now = Date.parse("2026-09-01T12:00:00Z");
    let metadataCalls = 0;
    const load = createCandleHistoryLoader({
      product: source === "coinbase" ? BTC_PRODUCT : MU_PRODUCT,
      marketSource: source, interval: "1m", now: () => now,
      fetchImpl: async (url) => {
        const query = new URL(url);
        if (query.pathname.endsWith("/trades") || query.pathname.includes("/contracts/")) {
          metadataCalls += 1;
          throw new Error("Origin metadata must not delay a page containing usable candles");
        }
        const end = source === "coinbase"
          ? Date.parse(query.searchParams.get("end")!)
          : Number(query.searchParams.get("to")) * 1_000;
        const time = Math.floor(end / 60_000) * 60_000;
        return response(source === "coinbase"
          ? [[time / 1_000, 99, 105, 100, 104]]
          : [{ t: time / 1_000, o: 100, h: 105, l: 99, c: 104 }]);
      },
    });
    const first = await load();
    const second = await load(first.nextBefore);
    assert.equal(first.candles.length, 1);
    assert.equal(second.candles.length, 1);
    assert.equal(second.historyComplete, undefined);
    assert.equal(metadataCalls, 0);
  });
}

test("regular complete pages defer origin metadata and a later probe cannot contradict cached candles", async () => {
  const now = Date.parse("2026-09-01T12:00:00Z");
  const oldest = now - 239 * 60_000;
  let metadataCalls = 0;
  let candleCalls = 0;
  const load = createCandleHistoryLoader({
    product: BTC_PRODUCT, marketSource: "coinbase", interval: "1m", now: () => now,
    fetchImpl: async (url) => {
      const query = new URL(url);
      if (query.pathname.endsWith("/trades")) {
        metadataCalls += 1;
        return response(query.searchParams.get("after") === "2"
          ? [{ trade_id: 1, time: new Date(now - 60_000).toISOString() }] : []);
      }
      candleCalls += 1;
      return response(candleCalls === 1 ? Array.from({ length: 240 }, (_, index) => [
        (oldest + index * 60_000) / 1_000, 99, 105, 100, 104,
      ]) : []);
    },
  });
  const first = await load();
  assert.equal(metadataCalls, 0);
  const second = await load(first.nextBefore);
  assert.equal(metadataCalls, 2);
  assert.equal(second.historyComplete, undefined);
  const third = await load(second.nextBefore);
  assert.equal(third.historyComplete, undefined);
  assert.equal(metadataCalls, 2);
});

test("Coinbase does not trust missing trade 1, invalid/future time, or a nonempty earlier trade response", async () => {
  const now = Date.parse("2026-09-01T12:00:00Z");
  const valid = { trade_id: 1, time: new Date(now - 60_000).toISOString() };
  const cases = [
    { first: [], earlier: [] },
    { first: [{ ...valid, trade_id: 500 }], earlier: [] },
    { first: [{ ...valid, time: "invalid" }], earlier: [] },
    { first: [{ ...valid, time: new Date(now + 86_400_000).toISOString() }], earlier: [] },
    { first: [valid], earlier: [valid] },
    { first: [valid], earlier: {} },
  ];
  for (const entry of cases) {
    let metadataCalls = 0;
    const load = createCandleHistoryLoader({
      product: BTC_PRODUCT, marketSource: "coinbase", interval: "1m", now: () => now,
      fetchImpl: async (url) => {
        const query = new URL(url);
        if (query.pathname.endsWith("/trades")) metadataCalls += 1;
        return response(query.pathname.endsWith("/trades")
          ? query.searchParams.get("after") === "2" ? entry.first : entry.earlier
          : [[(now - 60_000) / 1_000, 99, 105, 100, 104]]);
      },
    });
    const first = await load();
    assert.equal(first.historyComplete, undefined);
    assert.equal(metadataCalls, 0);
    const second = await load(first.nextBefore);
    assert.equal(second.historyComplete, undefined);
    assert.ok(metadataCalls > 0);
  }
});

test("Gate uses exact contract creation bucket, including candles before the creation time within that bucket", async () => {
  const now = Date.parse("2026-09-01T12:00:00Z");
  const firstBucket = Date.parse("2026-08-01T00:00:00Z");
  const calls: string[] = [];
  const load = createCandleHistoryLoader({
    product: MU_PRODUCT, marketSource: "gate", interval: "1d", now: () => now,
    fetchImpl: async (url) => {
      calls.push(url);
      return response(new URL(url).pathname.includes("/contracts/")
        ? { name: "MU_USDT", create_time: firstBucket / 1_000 + 35_000, launch_time: now / 1_000 }
        : [{ t: firstBucket / 1_000, o: 100, h: 105, l: 99, c: 104 }]);
    },
  });
  const first = await load();
  assert.equal(first.historyComplete, undefined);
  assert.equal(first.candles[0].openTime, firstBucket);
  assert.equal(calls.length, 1);
  const second = await load(first.nextBefore);
  assert.equal(second.candles.length, 0);
  assert.equal(second.historyComplete, true);
  assert.equal(new URL(calls[2]).pathname, "/api/v4/futures/usdt/contracts/MU_USDT");
  assert.equal(calls.length, 3);
});

test("Gate refuses wrong-contract, missing, invalid, future, or contradicted creation timestamps", async () => {
  const now = Date.parse("2026-09-01T12:00:00Z");
  const oldest = now - 30 * 60_000;
  const cases = [
    { name: "OTHER_USDT", create_time: oldest / 1_000 },
    { name: "MU_USDT", launch_time: oldest / 1_000 },
    { name: "MU_USDT", create_time: -1 },
    { name: "MU_USDT", create_time: "invalid" },
    { name: "MU_USDT", create_time: (now + 60_000) / 1_000 },
    { name: "MU_USDT", create_time: (oldest + 60_000) / 1_000 },
  ];
  for (const metadata of cases) {
    let metadataCalls = 0;
    const load = createCandleHistoryLoader({
      product: MU_PRODUCT, marketSource: "gate", interval: "1m", now: () => now,
      fetchImpl: async (url) => {
        if (new URL(url).pathname.includes("/contracts/")) {
          metadataCalls += 1;
          return response(metadata);
        }
        return response([{ t: oldest / 1_000, o: 100, h: 105, l: 99, c: 104 }]);
      },
    });
    const page = await load();
    assert.equal(page.candles.length, 1);
    assert.equal(page.historyComplete, undefined);
    assert.equal(metadataCalls, 0);
    const second = await load(page.nextBefore);
    assert.equal(second.historyComplete, undefined);
    assert.equal(metadataCalls, 1);
  }
});

test("origin metadata failures retain candles and do not retry on later empty pages", async () => {
  const now = Date.parse("2026-09-01T12:00:00Z");
  for (const status of [403, 429, 503]) {
    let metadataCalls = 0;
    let candleCalls = 0;
    const load = createCandleHistoryLoader({
      product: MU_PRODUCT, marketSource: "gate", interval: "1m", now: () => now,
      fetchImpl: async (url) => {
        if (new URL(url).pathname.includes("/contracts/")) {
          metadataCalls += 1;
          return response({}, status);
        }
        candleCalls += 1;
        return response(candleCalls === 1 ? [{ t: now / 1_000, o: 100, h: 105, l: 99, c: 104 }] : []);
      },
    });
    const first = await load();
    assert.equal(first.candles.length, 1);
    assert.equal(first.olderRetryAfterMs, undefined);
    assert.equal(metadataCalls, 0);
    const second = await load(first.nextBefore);
    assert.equal(second.historyComplete, undefined);
    assert.equal(second.olderRetryAfterMs, status === 429 ? 60_000 : status === 403 ? 600_000 : undefined);
    const third = await load(second.nextBefore);
    assert.equal(third.olderRetryAfterMs, undefined);
    assert.equal(metadataCalls, 1);
  }
});

test("partially malformed history is retryable without skipping a potentially oldest candle", async () => {
  const now = Date.parse("2026-09-01T12:00:00Z");
  let calls = 0;
  const load = createCandleHistoryLoader({
    product: MU_PRODUCT, marketSource: "gate", interval: "1m", now: () => now,
    fetchImpl: async () => {
      calls += 1;
      return response([{ t: now / 1_000, o: 100, h: 105, l: 99, c: 104 }, { t: "bad" }]);
    },
  });
  await rejectsWithCode(load(), "malformed-response");
  assert.equal(calls, 1);
});

const monday = Date.UTC(2020, 2, 9);
const dayMs = 86_400_000;
const okxBar = (day: number, volume?: number) => ({
  openTime: monday + day * dayMs, open: 110, high: 120, low: 100, close: 115, volume,
});
const swapHistory = {
  marketSource: "okx", interval: "1w", now: () => monday + 16 * dayMs + 2000,
  product: { ...inferProduct("BTC-USDT-CRYPTO-PERP")!, okxSymbol: "BTC-USDT-SWAP" },
} as const;
type SwapRequest = { kind: string; series: string; before?: number };

const tradfi = {
  ...swapHistory, interval: "1d", referenceHistory: true,
  product: { ...MU_PRODUCT, okxSymbol: "MU-USDT-SWAP" },
} as const;
const listingBoundary = { candles: [], nextBefore: 0, historyComplete: true };

test("reference history requires an exact OKX TradFi perpetual and explicit opt-in", async () => {
  for (const [ticker, suffix] of [["MU", ""], ["XAU", "COMMODITY-"], ["EURUSD", "FOREX-"], ["US10Y", "BOND-"]]) {
    const product = { ...inferProduct(ticker + "-USDT-" + suffix + "PERP")!, okxSymbol: ticker + "-USDT-SWAP" };
    assert.equal(supportsOkxReference(product, "okx"), true);
    assert.equal(supportsOkxReference(product, "bybit"), false);
    assert.equal(supportsOkxReference({ ...product, okxSymbol: "OTHER-USDT-SWAP" }, "okx"), false);
    assert.equal(supportsOkxReference({ ...product, venueUnavailable: true }, "okx"), false);
  }
  assert.equal(supportsOkxReference(swapHistory.product, "okx"), false);
  assert.equal(supportsOkxReference({ ...inferProduct("BTC-USDT")!, okxSymbol: "BTC-USDT" }, "okx"), false);
  for (const options of [{ ...tradfi, referenceHistory: false }, { ...tradfi, referenceHistory: undefined },
    { ...tradfi, product: swapHistory.product }, { ...tradfi, marketSource: "bybit" as const }]) {
    const calls: string[] = [];
    const load = nativeLoader(options, undefined, nativeHistory(async (_, args) => {
      const req = args.request as SwapRequest;
      calls.push(req.kind);
      return req.before === undefined ? { candles: [okxBar(0)], nextBefore: monday } : listingBoundary;
    }));
    await load();
    assert.deepEqual(await load(monday), listingBoundary);
    assert.deepEqual(calls, ["history", "history"]);
  }
});

test("only a confirmed empty page at an observed contract boundary opens reference history", async () => {
  const requests: SwapRequest[] = [];
  const load = nativeLoader(tradfi, undefined, nativeHistory(async (_, args) => {
    const req = args.request as SwapRequest;
    requests.push(req);
    if (requests.length === 2) return { candles: [okxBar(0, 12)], nextBefore: monday };
    if (requests.length === 4) return { ...listingBoundary, historyComplete: false };
    return listingBoundary;
  }));
  assert.deepEqual(await load(), listingBoundary);
  await load();
  await load(monday - dayMs);
  await load(monday);
  assert.deepEqual(requests.map(r => r.kind), ["history", "history", "history", "history"]);
  assert.deepEqual(await load(monday), listingBoundary);
  assert.deepEqual(requests.slice(-2).map(r => r.kind), ["history", "reference"]);
});

test("cached OKX contracts extend into uncached reference OHLC without changing recent quotes or volume", async () => {
  const requests: SwapRequest[] = [];
  const reads: number[] = [];
  const writes: StoredHistoryRange[] = [];
  const cursor = monday + dayMs;
  const store: HistoryStore = {
    async read(series, before) {
      reads.push(before);
      if (before === cursor) return { series, candles: [okxBar(0, 9)], before, nextBefore: monday, savedAt: Date.now() };
    },
    async write(range) { writes.push(range); },
  };
  const transport = nativeHistory(async (_, args) => {
    const req = args.request as SwapRequest;
    requests.push(req);
    assert.deepEqual(JSON.parse(req.series), ["okx", "MU-USDT-SWAP", "MU-USDT-PERP", "1d"]);
    if (req.before === undefined) return { candles: [okxBar(1, 7)], nextBefore: cursor };
    if (req.kind === "reference" && req.before === monday) {
      return { candles: [okxBar(-4, 123), okxBar(-1)], nextBefore: monday - 4 * dayMs, capacity: 300 };
    }
    return listingBoundary;
  });
  const load = nativeLoader(tradfi, store, transport);
  await load();
  assert.deepEqual(await load(cursor), { candles: [okxBar(0, 9)], nextBefore: monday, fromCache: true });
  const reference = await load(monday);
  assert.deepEqual(reference.candles.map(c => [c.openTime, c.reference, c.volume]), [
    [monday - 4 * dayMs, true, undefined], [monday - dayMs, true, undefined],
  ]);
  assert.equal(reference.capacity, 300);
  assert.deepEqual(await load(reference.nextBefore), listingBoundary);
  assert.deepEqual((await nativeRecent(tradfi, transport)).candles, [okxBar(1, 7)]);
  assert.deepEqual(reads, [cursor, monday]);
  assert.equal(writes.length, 0);
  assert.deepEqual(requests.map(r => [r.kind, r.before]), [
    ["history", undefined], ["history", monday], ["reference", monday], ["reference", monday - 4 * dayMs],
    ["recent", undefined],
  ]);
});

test("pre-listing weekly prices leave the listing week's daily volume proof untouched", async () => {
  const calls: [string, string, number | undefined][] = [];
  const load = nativeLoader({ ...tradfi, interval: "1w" }, undefined, nativeHistory(async (_, args) => {
    const { series, kind, before } = args.request as SwapRequest;
    const interval = JSON.parse(series)[3];
    calls.push([kind, interval, before]);
    if (kind === "reference") return { candles: [okxBar(-7)], nextBefore: monday - 7 * dayMs };
    if (before !== undefined && before <= monday + 2 * dayMs) return listingBoundary;
    if (interval === "1w") return { candles: [okxBar(0)], nextBefore: monday };
    return { candles: [2, 3, 4, 5, 6].map(i => okxBar(i, 2)), nextBefore: monday + 2 * dayMs };
  }));
  assert.deepEqual((await load()).candles, [okxBar(0, 10)]);
  assert.equal((await load(monday)).candles[0].reference, true);
  assert.deepEqual(calls, [
    ["history", "1w", undefined], ["history", "1d", monday + 7 * dayMs],
    ["history", "1d", monday + 2 * dayMs], ["history", "1w", monday], ["reference", "1w", monday],
  ]);
});

test("OKX reference failures do not advance the cursor and retries accept actual session opens", async () => {
  const malformed = [
    { candles: [okxBar(0)], nextBefore: monday },
    { candles: [okxBar(-1), okxBar(-2)], nextBefore: monday - dayMs },
    { candles: [okxBar(-1)], nextBefore: monday - 2 * dayMs },
    { candles: [{ ...okxBar(-1), high: 1 }], nextBefore: monday - dayMs },
    { candles: [], nextBefore: 0, historyComplete: false },
  ];
  let attempt = 0;
  const sessionOpen = monday - 15 * 3_600_000;
  const load = nativeLoader({ ...tradfi, interval: "12h" }, undefined, nativeHistory(async (_, args) => {
    const req = args.request as SwapRequest;
    if (req.kind === "history") return req.before ? listingBoundary : { candles: [okxBar(0)], nextBefore: monday };
    assert.equal(req.before, monday);
    if (attempt++ === 0) throw { code: "http", message: "rate limited", status: 429 };
    return malformed.shift() ?? { candles: [{ ...okxBar(-1), openTime: sessionOpen }], nextBefore: sessionOpen };
  }));
  await load();
  await assert.rejects(load(monday), { code: "http", status: 429 });
  const count = malformed.length;
  for (let i = 0; i < count; i++) await rejectsWithCode(load(monday), "malformed-response");
  const result = await load(monday);
  assert.equal(result.candles[0].openTime, sessionOpen);
  assert.equal(result.candles[0].reference, true);
});

test("aborting reference history cancels the active native request and preserves the boundary for retry", async () => {
  const controller = new AbortController();
  let start!: () => void;
  const ready = new Promise<void>(resolve => { start = resolve; });
  let cancelled: unknown;
  let requestId: number | undefined;
  const load = nativeLoader(tradfi, undefined, nativeHistory(async (command, args) => {
    if (command === "cancel_market_history") { cancelled = args.id; return; }
    const req = args.request as SwapRequest & { id: number };
    if (req.kind === "history") return req.before ? listingBoundary : { candles: [okxBar(0)], nextBefore: monday };
    if (requestId !== undefined) return listingBoundary;
    requestId = req.id;
    start();
    return new Promise(() => {});
  }));
  await load();
  const pending = load(monday, controller.signal);
  await ready;
  controller.abort();
  await assert.rejects(pending, { name: "AbortError" });
  assert.ok(requestId);
  assert.equal(cancelled, requestId);
  assert.deepEqual(await load(monday), listingBoundary);
});

test("all OKX swap weeks retain original prices and aggregate UTC daily units across pages, including today", async () => {
  for (const [ticker, suffix] of [["BTC", "CRYPTO-"], ["ETH", "CRYPTO-"], ["AAPL", ""], ["XAU", "COMMODITY-"],
    ["EURUSD", "FOREX-"], ["US10Y", "BOND-"]]) {
    const product = { ...inferProduct(ticker + "-USDT-" + suffix + "PERP")!, okxSymbol: ticker + "-USDT-SWAP" };
    const options = { ...swapHistory, product };
    const weeks = [okxBar(0, 99999), okxBar(7), okxBar(14)];
    const days = Array.from({ length: 17 }, (_, i) => ({ ...okxBar(i, i / 4), high: 900 }));
    const calls: SwapRequest[] = [];
    const transport = nativeHistory(async (_command, args) => {
      const req = args.request as SwapRequest;
      calls.push(req);
      if (JSON.parse(req.series)[3] === "1w") return { candles: weeks, nextBefore: monday, capacity: 300 };
      const candles = req.before === undefined ? days.slice(5) : days.slice(0, 5);
      return { candles, nextBefore: candles[0].openTime };
    });
    const result = await nativeLoader(options, undefined, transport)();
    assert.deepEqual(result, {
      candles: [okxBar(0, 5.25), okxBar(7, 17.5), okxBar(14, 11.25)], nextBefore: monday, capacity: 300,
    });
    assert.deepEqual(calls.map(r => [JSON.parse(r.series), r.kind, r.before]), [
      [["okx", product.okxSymbol, product.id, "1w"], "history", undefined],
      [["okx", product.okxSymbol, product.id, "1d"], "history", undefined],
      [["okx", product.okxSymbol, product.id, "1d"], "history", monday + 5 * dayMs],
    ]);
    assert.equal(weeks[0].volume, 99999);
  }
});

test("weekly OKX volume shortens only a confirmed listing week and leaves internal gaps blank", async () => {
  for (const historyComplete of [true, false]) {
    const candles = Array.from({ length: 15 }, (_, i) => okxBar(i + 2, i >= 12 ? 0 : 1));
    candles.splice(8, 1);
    const transport = nativeHistory(async (_cmd, args) => {
      const req = args.request as SwapRequest;
      if (JSON.parse(req.series)[3] === "1w") return { candles: [okxBar(0), okxBar(7), okxBar(14)], nextBefore: monday };
      return req.before === undefined ? { candles, nextBefore: candles[0].openTime }
        : { candles: [], nextBefore: 0, historyComplete };
    });
    const result = await nativeLoader(swapHistory, undefined, transport)();
    assert.deepEqual(result.candles, [okxBar(0, historyComplete ? 5 : undefined), okxBar(7), okxBar(14, 0)]);
    assert.equal(result.historyComplete, undefined);
  }
});

test("OKX daily cache feeds weekly volumes, verified closed weeks are reusable without another request", async () => {
  const cursor = monday + 7 * dayMs;
  const ranges = new Map<string, StoredHistoryRange>();
  const store: HistoryStore = {
    async read(series) { return ranges.get(series); },
    async write(range) { ranges.set(range.series, range); },
  };
  const key = (interval: string) => JSON.stringify(["okx", swapHistory.product.okxSymbol, swapHistory.product.id, interval]);
  const days = Array.from({ length: 7 }, (_, i) => okxBar(i, 2.5));
  ranges.set(key("1d"), { series: key("1d"), candles: days, before: cursor, nextBefore: monday, savedAt: Date.now() });
  const calls: string[] = [];
  const transport = nativeHistory(async (_cmd, args) => {
    calls.push((args.request as SwapRequest).series);
    return { candles: [okxBar(0)], nextBefore: monday };
  });
  const load = nativeLoader(swapHistory, store, transport);
  assert.equal((await load(cursor)).candles[0].volume, 17.5);
  assert.equal(ranges.get(key("1w"))?.candles[0].volume, 17.5);
  const cached = await nativeLoader(swapHistory, store, transport)(cursor);
  assert.deepEqual(cached, { fromCache: true, candles: [okxBar(0, 17.5)], nextBefore: monday });
  assert.deepEqual(calls, [key("1w")]);
});

test("weekly refresh requests same-venue daily amounts and never caches the open week", async () => {
  const calls: string[] = [];
  const writes: StoredHistoryRange[] = [];
  let latest = 3;
  const transport = nativeHistory(async (_cmd, args) => {
    const req = args.request as SwapRequest;
    const interval = JSON.parse(req.series)[3];
    calls.push(req.kind + "/" + interval);
    const candles = interval === "1w" ? [okxBar(7), okxBar(14)]
      : Array.from({ length: 10 }, (_, i) => okxBar(i + 7, i === 9 ? latest : 1));
    return { candles, nextBefore: candles[0].openTime };
  });
  const initial = await nativeLoader(swapHistory, {
    async read() { return undefined; }, async write(range) { writes.push(range); },
  }, transport)();
  assert.deepEqual(initial.candles, [okxBar(7, 7), okxBar(14, 5)]);
  assert.deepEqual(writes.map(r => [JSON.parse(r.series)[3], r.candles.length]), [["1d", 9], ["1w", 1]]);
  latest = 4;
  const refreshed = await nativeRecent(swapHistory, transport);
  assert.deepEqual(refreshed.candles, [okxBar(7, 7), okxBar(14, 6)]);
  assert.deepEqual(calls, ["history/1w", "history/1d", "recent/1w", "recent/1d"]);
});

test("daily rate limits and missing volumes preserve weekly OHLC without poisoning the cache, abort stops all work", async () => {
  for (const status of [429, 403, null]) {
    const writes: StoredHistoryRange[] = [];
    const transport = nativeHistory(async (_cmd, args) => {
      const req = args.request as SwapRequest;
      if (JSON.parse(req.series)[3] === "1w") return { candles: [okxBar(0, 999)], nextBefore: monday };
      if (status) throw { code: "http", message: "受限", status };
      const candles = Array.from({ length: 7 }, (_, i) => okxBar(i, i === 3 ? undefined : 10));
      return { candles, nextBefore: monday };
    });
    const result = await nativeLoader(swapHistory, {
      async read() { return undefined; }, async write(range) { writes.push(range); },
    }, transport)(monday + 7 * dayMs);
    assert.deepEqual(result.candles, [okxBar(0)]);
    assert.equal(result.nextBefore, monday);
    assert.equal(result.olderRetryAfterMs, status === 429 ? 60000 : status === 403 ? 600000 : undefined);
    assert.equal(writes.some(r => JSON.parse(r.series)[3] === "1w"), false);
    if (status) await assert.rejects(nativeRecent(swapHistory, transport), { status });
  }
  const controller = new AbortController();
  const transport = nativeHistory(async (command, args) => {
    if (command !== "fetch_market_history") return;
    if (JSON.parse((args.request as SwapRequest).series)[3] === "1d") controller.abort();
    return { candles: [okxBar(0)], nextBefore: monday };
  });
  await assert.rejects(nativeLoader(swapHistory, undefined, transport)(undefined, controller.signal), { name: "AbortError" });
});

test("OKX spot weeks, other venues and nonweekly swap quantities pass through unscaled", async () => {
  const calls: string[] = [];
  const raw = { candles: [okxBar(0, 112.792)], nextBefore: monday };
  const transport = nativeHistory(async (_cmd, args) => {
    calls.push((args.request as SwapRequest).series);
    return raw;
  });
  for (const options of [
    { ...swapHistory, product: { ...inferProduct("ETH-USDT")!, okxSymbol: "ETH-USDT" } },
    { ...swapHistory, marketSource: "gate" as const, product: MU_PRODUCT },
    { ...swapHistory, interval: "1d" as const },
    { ...swapHistory, interval: "1m" as const, product: { ...inferProduct("ETH-USDT-CRYPTO-PERP")!, okxSymbol: "ETH-USDT-SWAP" } },
  ]) {
    assert.equal(await nativeLoader(options, undefined, transport)(), raw);
    assert.equal(await nativeRecent(options, transport), raw);
  }
  assert.equal(calls.length, 8);
});

test("aborting an origin probe prevents a late metadata response from completing the page", async () => {
  const now = Date.parse("2026-09-01T12:00:00Z");
  const controller = new AbortController();
  let started!: () => void;
  let finish!: (payload: unknown) => void;
  const ready = new Promise<void>((resolve) => { started = resolve; });
  const load = createCandleHistoryLoader({
    product: MU_PRODUCT, marketSource: "gate", interval: "1m", now: () => now,
    fetchImpl: async (url) => {
      if (!new URL(url).pathname.includes("/contracts/")) return response([]);
      return { ok: true, status: 200, json: async () => new Promise((resolve) => {
        finish = resolve;
        started();
      }) };
    },
  });
  const pending = load(undefined, controller.signal);
  await ready;
  controller.abort();
  finish({ name: "MU_USDT", create_time: now / 1_000 - 60 });
  await assert.rejects(pending, (error: unknown) => error instanceof Error && error.name === "AbortError");
});

test("recent refresh is exact-source and strict without repeating origin metadata", async () => {
  const now = Date.parse("2026-09-09T12:00:30Z");
  const urls: string[] = [];
  let malformed = false;
  const options = {
    product: BTC_PRODUCT, marketSource: "coinbase" as const, interval: "1m" as const, now: () => now,
    fetchImpl: async (url: string) => {
      urls.push(url);
      return response(malformed ? [[now / 1000 - 30, 99, 105, 100, 104], ["bad"]]
        : [[now / 1000 - 30, 99, 105, 100, 104]]);
    },
  };
  const recent = await fetchRecentCandleHistory(options);
  assert.equal(recent.candles.at(-1)?.close, 104);
  assert.equal(recent.historyComplete, undefined);
  assert.equal(urls.length, 1);
  const url = new URL(urls[0]);
  assert.equal(url.pathname, "/products/BTC-USD/candles");
  assert.equal(url.searchParams.get("granularity"), "60");
  malformed = true;
  await rejectsWithCode(fetchRecentCandleHistory(options), "malformed-response");
  assert.equal(urls.length, 2);
});

import test from "node:test";
import assert from "node:assert/strict";
import { setImmediate } from "node:timers/promises";

import {
  BITGET_TICKERS_ENDPOINT,
  DEFAULT_PRODUCTS,
  EASTMONEY_PRODUCTS,
  applyBackupSourceMappings,
  applyGateStockMappings,
  bitgetPriceDigits,
  fetchBackupSourceMappings,
  fetchProductCatalog,
  fetchProductCatalogSnapshot,
  getBitgetSymbol,
  getEastmoneySymbol,
  getOkxSymbol,
  inferProduct,
  isForexSearch,
  loadWatchlist,
  marketListings,
  searchableMarketListings,
  mergeStockCatalogs,
  mergeOkxCatalog,
  parseBitfinexPairs,
  parseBitgetForexCatalog,
  parseBitstampMarkets,
  parseBybitStockCatalog,
  parseGateStockCatalog,
  parseGateStockMappings,
  parseProductCatalog,
  parseOkxSpotCatalog,
  parseOkxSwapCatalog,
  productKey,
  refreshProductsFromCatalog,
  reorderWatchlist,
  saveWatchlist,
  searchProducts,
  venueInstrument,
  type Product,
} from "./reference/watchlist.ts";

test("an unavailable Coinbase directory leaves independent USD venues searchable and respects Bitstamp delistings", () => {
  const backups = { bitstamp: new Map([["BTC", "btcusd"]]), bitfinex: null };
  const venues = (catalog: Product[], query: string) =>
    searchProducts(searchableMarketListings(applyBackupSourceMappings(catalog, backups), backups), query)
      .map((product) => product.venue);
  assert.deepEqual(venues([], "ETHUSD"), ["kraken", "bitfinex"]);
  assert.deepEqual(venues([], "bitstamp:BTCUSD"), ["bitstamp"]);
  assert.deepEqual(venues([], "coinbase:BTCUSD"), []);
  assert.deepEqual(venues([DEFAULT_PRODUCTS[1]], "ETHUSD"), ["coinbase", "kraken", "bitfinex"]);
});

interface MemoryStorage {
  values: Map<string, string>;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

interface CoinbaseProductPayload extends Record<string, unknown> {
  id: string;
  base_currency: string;
  quote_currency: string;
  status: string;
  trading_disabled: boolean;
  cancel_only: boolean;
  post_only: boolean;
}

function memoryStorage(initial: Record<string, string> = {}): MemoryStorage {
  const values = new Map<string, string>(Object.entries(initial));
  return {
    values,
    getItem(key: string) {
      return values.has(key) ? values.get(key)! : null;
    },
    setItem(key: string, value: string) {
      values.set(key, value);
    },
  };
}

function product(
  id: string,
  overrides: Record<string, unknown> = {},
): CoinbaseProductPayload {
  const symbol = id.replace(/-USD$/, "");
  return {
    id,
    base_currency: symbol,
    quote_currency: "USD",
    status: "online",
    trading_disabled: false,
    cancel_only: false,
    post_only: false,
    ...overrides,
  };
}

test("the Dow and DIA have distinct local listings even while exchange directories are unavailable", () => {
  const backups = { bitstamp: null, bitfinex: null };
  const listings = searchableMarketListings([], backups);
  const keys = (query: string) => searchProducts(listings, query).map(productKey);
  const index = "eastmoney:DJIA-INDEX";
  const fund = "eastmoney:DIA-ETF";
  for (const term of ["道指", "道琼斯", "Dow Jones", "eastmoney:", "东财", "东方财富"]) {
    assert.deepEqual(keys(term).sort(), [fund, index], term);
  }
  assert.deepEqual(keys("道指"), [index, fund]);
  for (const term of ["DJIA", "DJI", "^DJI", "东财：道琼斯指数", "100.DJIA", "Eastmoney:DJIA"]) {
    assert.deepEqual(keys(term), [index], term);
  }
  for (const term of ["DIA", "DIA ETF", "道指ETF", "道琼斯ETF", "道琼斯指数 ETF", "SPDR", "107.DIA", "东方财富 DIA"]) {
    assert.deepEqual(keys(term), [fund], term);
  }
  for (const term of ["coinbase:DIA", "bitget:DJIA", "100.DIA", "107.DJIA", "DIAUSDT.P", "DJIAUSD"]) {
    assert.deepEqual(keys(term), [], term);
  }
  assert.equal(searchProducts(searchableMarketListings(EASTMONEY_PRODUCTS, backups), "eastmoney").length, 2);
  assert.deepEqual(marketListings(EASTMONEY_PRODUCTS), EASTMONEY_PRODUCTS);
  assert.deepEqual(marketListings(EASTMONEY_PRODUCTS).map(p => venueInstrument(p, "eastmoney")), ["100.DJIA", "107.DIA"]);
  assert.equal(inferProduct("AAPL-ETF"), null);
  assert.equal(inferProduct("NASDAQ-INDEX"), null);
});

test("Eastmoney requires the exact pinned ID, market code, instrument type and units", () => {
  const storage = memoryStorage();
  const [index, fund] = EASTMONEY_PRODUCTS;
  for (const invalid of [
    { eastmoneySymbol: "107.DIA" }, { eastmoneySymbol: "DJIA" }, { eastmoneySymbol: null },
    { eastmoneySymbol: undefined }, { eastmoneySymbol: "100.DJIA,107.DIA" }, { id: fund.id },
    { venue: undefined }, { venue: "okx" }, { venueUnavailable: true }, { symbol: "DIA" },
    { marketType: "spot" }, { quoteCurrency: "USD" }, { assetClass: "equity" },
    { krakenSymbol: "DJIA/USD" }, { okxSymbol: "DJIA-USDT" }, { bitgetSymbol: "EURUSD" },
  ]) {
    const altered = { ...index, ...invalid };
    assert.equal(getEastmoneySymbol(altered as Product), null);
    assert.deepEqual(saveWatchlist([altered, fund], storage), [fund]);
  }
  assert.equal(venueInstrument(fund, "coinbase"), null);
  assert.equal(venueInstrument(index, "bitget"), null);
  assert.equal(venueInstrument(DEFAULT_PRODUCTS[0], "eastmoney"), null);
  assert.deepEqual(saveWatchlist([{ ...DEFAULT_PRODUCTS[0], eastmoneySymbol: "107.DIA" }, index], storage), [index]);
});

test("Dow listings preserve order, deduplicate and stay pinned through exchange directory refresh", () => {
  const storage = memoryStorage();
  const [index, fund] = EASTMONEY_PRODUCTS;
  const rows = saveWatchlist([fund, index, { ...fund, name: "fake" }], storage);
  assert.deepEqual(rows, [fund, index]);
  assert.deepEqual(loadWatchlist(storage), rows);
  assert.deepEqual(reorderWatchlist(rows, productKey(index), productKey(fund), false), [index, fund]);
  const refreshed = refreshProductsFromCatalog(rows, {
    products: [], availability: { coinbase: true, bybit: true, gate: true, okxSpot: true, okxSwap: true, bitget: true },
  });
  assert.deepEqual(refreshed, rows);
  assert.deepEqual(applyBackupSourceMappings(rows, { bitstamp: new Map([["DIA", "diausd"]]) }), rows);
  saveWatchlist([], storage);
  assert.deepEqual(loadWatchlist(storage), []);
});

test("defines immutable starter products with removable rows", () => {
  assert.deepEqual(DEFAULT_PRODUCTS, [
    {
      id: "BTC-USD",
      symbol: "BTC",
      name: "Bitcoin",
      krakenSymbol: "BTC/USD",
      bitstampSymbol: "btcusd",
      bitfinexSymbol: "tBTCUSD",
      fixed: false,
    },
    {
      id: "ETH-USD",
      symbol: "ETH",
      name: "Ethereum",
      krakenSymbol: "ETH/USD",
      bitstampSymbol: "ethusd",
      bitfinexSymbol: "tETHUSD",
      fixed: false,
    },
  ]);
  assert.equal(Object.isFrozen(DEFAULT_PRODUCTS), true);
  assert.equal(Object.isFrozen(DEFAULT_PRODUCTS[0]), true);
});

test("infers distinct USD and approved USDT identities without a guessed provider mapping", () => {
  assert.deepEqual(inferProduct(" sol-usd "), {
    id: "SOL-USD",
    symbol: "SOL",
    name: "SOL",
    krakenSymbol: null,
    bitstampSymbol: null,
    bitfinexSymbol: null,
    fixed: false,
  });
  assert.deepEqual(inferProduct("btc-usd"), DEFAULT_PRODUCTS[0]);
  assert.equal(inferProduct("SOL-USDT")?.symbol, "SOL/USDT");
  assert.equal(inferProduct("SOL-USDT")?.okxSymbol, null);
  assert.equal(inferProduct("SOL-USDC"), null);
  assert.equal(inferProduct("SOL/USD"), null);
  assert.equal(inferProduct("-USD"), null);
  assert.equal(inferProduct(null), null);
});

test("save and load preserve explicit order, canonicalize USD starter mappings, and deduplicate", () => {
  const storage = memoryStorage();
  const input = [
    { id: "SOL-USD", name: "Solana" },
    { id: "BTC-USD", name: "Altered Bitcoin", fixed: false },
    { id: "DOGE-USD", name: "Dogecoin" },
    { id: "ETH-USD", name: "Altered Ethereum", fixed: false },
    { id: "SOL-USD", name: "Duplicate Solana" },
    { id: "ADA-USD", name: "Cardano" },
    { id: "XRP-USD", name: "XRP" },
    { id: "LINK-USD", name: "Chainlink" },
    { id: "AVAX-USD", name: "Avalanche" },
    { id: "DOT-USD", name: "Polkadot" },
  ];

  const saved = saveWatchlist(input, storage);
  assert.deepEqual(saved.map((entry) => entry.id), [
    "SOL-USD", "BTC-USD", "DOGE-USD", "ETH-USD", "ADA-USD", "XRP-USD", "LINK-USD", "AVAX-USD",
    "DOT-USD",
  ]);
  assert.deepEqual([saved[1], saved[3]], DEFAULT_PRODUCTS);
  assert.ok(saved.every((entry) => !entry.fixed));

  const key = [...storage.values.keys()][0]!;
  assert.match(key, /watchlist\.v1$/);
  const persisted = JSON.parse(storage.values.get(key)!) as { version: unknown };
  assert.equal(persisted.version, 1);
  assert.deepEqual(loadWatchlist(storage), saved);

  assert.deepEqual(
    saveWatchlist([
      { id: "SOL-USD", name: "Solana" },
      DEFAULT_PRODUCTS[0],
      { id: "DOGE-USD", name: "Dogecoin" },
    ]).map((entry) => entry.id),
    ["SOL-USD", "BTC-USD", "DOGE-USD"],
  );
});

test("reorders starter and custom products without mutation and persists the new order", () => {
  const storage = memoryStorage();
  const original = saveWatchlist([
    ...DEFAULT_PRODUCTS,
    { id: "SOL-USD", name: "Solana" },
    { id: "DOGE-USD", name: "Dogecoin" },
  ]);
  const originalIds = original.map((entry) => entry.id);

  const btcMovedToEnd = reorderWatchlist(original, "BTC-USD", "DOGE-USD", true);
  assert.deepEqual(btcMovedToEnd.map((entry) => entry.id), [
    "ETH-USD", "SOL-USD", "DOGE-USD", "BTC-USD",
  ]);
  assert.deepEqual(original.map((entry) => entry.id), originalIds);

  const customMovedToStart = reorderWatchlist(btcMovedToEnd, "DOGE-USD", "ETH-USD", false);
  assert.deepEqual(customMovedToStart.map((entry) => entry.id), [
    "DOGE-USD", "ETH-USD", "SOL-USD", "BTC-USD",
  ]);
  assert.deepEqual(
    reorderWatchlist(customMovedToStart, "SOL-USD", "ETH-USD", true)
      .map((entry) => entry.id),
    customMovedToStart.map((entry) => entry.id),
  );
  assert.deepEqual(
    reorderWatchlist(customMovedToStart, "UNKNOWN-USD", "ETH-USD", false)
      .map((entry) => entry.id),
    customMovedToStart.map((entry) => entry.id),
  );

  const saved = saveWatchlist(customMovedToStart, storage);
  assert.deepEqual(loadWatchlist(storage), saved);
  assert.deepEqual(saved.map((entry) => entry.id), [
    "DOGE-USD", "ETH-USD", "SOL-USD", "BTC-USD",
  ]);
  assert.ok(saved.every((entry) => !entry.fixed));
});

test("watchlist persistence keeps every valid custom product without an item cap", () => {
  const storage = memoryStorage();
  const customProducts = Array.from({ length: 64 }, (_, index) => ({
    id: `ASSET${index}-USD`,
    name: `Asset ${index}`,
  }));

  const saved = saveWatchlist(customProducts, storage);
  assert.equal(saved.length, customProducts.length);
  assert.deepEqual(
    saved.map((entry) => entry.id),
    customProducts.map((entry) => entry.id),
  );
  assert.deepEqual(loadWatchlist(storage), saved);
});

test("deleting legacy starter rows survives reload and catalog refresh, including an empty watchlist", () => {
  const storage = memoryStorage();
  assert.deepEqual(loadWatchlist(storage), DEFAULT_PRODUCTS);
  const legacy = DEFAULT_PRODUCTS.map((entry) => ({ ...entry, fixed: true }));
  storage.setItem("crypto-top.watchlist.v1", JSON.stringify({ version: 1, products: legacy }));
  const restored = loadWatchlist(storage);
  assert.deepEqual(restored, DEFAULT_PRODUCTS);
  const snapshot = { products: legacy, availability: { coinbase: true, bybit: false, gate: false } };
  for (const product of restored) {
    saveWatchlist([product], storage);
    assert.deepEqual(loadWatchlist(storage), [product]);
    assert.deepEqual(refreshProductsFromCatalog(loadWatchlist(storage), snapshot), [product]);
  }
  assert.deepEqual(saveWatchlist([], storage), []);
  assert.deepEqual(loadWatchlist(storage), []);
  assert.deepEqual(refreshProductsFromCatalog(loadWatchlist(storage), snapshot), []);
  const added = searchProducts(marketListings(restored), "kraken:BTCUSD");
  assert.deepEqual(added.map(productKey), ["kraken:BTC-USD"]);
  saveWatchlist(added, storage);
  assert.deepEqual(loadWatchlist(storage), added);
  saveWatchlist(added.filter((row) => row.venue !== "kraken"), storage);
  assert.deepEqual(loadWatchlist(storage), []);
});

test("stored text is cleaned while exchange mappings are validated", () => {
  const storage = memoryStorage();
  const saved = saveWatchlist([{
    id: "sol-usd",
    symbol: "BAD",
    name: "  Solana\u0000  Network  ",
    krakenSymbol: "BAD/PAIR",
    bitstampSymbol: "SOLUSD",
    bitfinexSymbol: "tSOL:USD",
    fixed: true,
  }], storage);
  assert.deepEqual(saved[0], {
    id: "SOL-USD",
    symbol: "SOL",
    name: "Solana Network",
    krakenSymbol: null,
    bitstampSymbol: "solusd",
    bitfinexSymbol: "tSOL:USD",
    fixed: false,
  });

  const rejected = saveWatchlist([{
    id: "SOL-USD",
    name: "Solana",
    bitstampSymbol: "solusdt",
    bitfinexSymbol: "tDOGEUSD",
  }]);
  assert.equal(rejected[0].bitstampSymbol, null);
  assert.equal(rejected[0].bitfinexSymbol, null);
});

test("damaged, obsolete, unavailable, and throwing storage safely fall back", () => {
  for (const raw of ["not json", "null", "[]", JSON.stringify({ version: 2, products: [] })]) {
    const storage = memoryStorage({ "crypto-top.watchlist.v1": raw });
    assert.deepEqual(loadWatchlist(storage), DEFAULT_PRODUCTS);
  }

  assert.deepEqual(loadWatchlist(null), DEFAULT_PRODUCTS);
  assert.deepEqual(loadWatchlist({ getItem() { throw new Error("blocked"); } }), DEFAULT_PRODUCTS);
  const result = saveWatchlist([{ id: "SOL-USD", name: "Solana" }], {
    setItem() { throw new Error("quota"); },
  });
  assert.deepEqual(result.map((entry) => entry.id), ["SOL-USD"]);
});

test("partially damaged stored product arrays retain only safe valid products", () => {
  const storage = memoryStorage({
    "crypto-top.watchlist.v1": JSON.stringify({
      version: 1,
      products: [null, { id: "SOL-USDT" }, { id: "SOL-USD", name: "Solana" }, { id: 42 }],
    }),
  });
  assert.deepEqual(loadWatchlist(storage).map((entry) => entry.id), ["SOL-USD"]);
});

test("catalog parsing accepts only active real-USD Coinbase products", () => {
  const products = [
    product("SOL-USD", { display_name: "Wrong product name" }),
    product("BTC-USD"),
    product("LINK-USD", { limit_only: true }),
    product("OFF-USD", { status: "offline" }),
    product("EUR-EUR", { base_currency: "EUR", quote_currency: "EUR" }),
    product("BAD-USDT", { base_currency: "BAD", quote_currency: "USDT" }),
    product("DISABLED-USD", { trading_disabled: true }),
    product("CANCEL-USD", { cancel_only: true }),
    product("POST-USD", { post_only: true }),
    product("MISMATCH-USD", { base_currency: "OTHER" }),
    product("sol-usd", { base_currency: "SOL" }),
    product("SOL-USD"),
    null,
  ];
  const currencies = [
    { id: "BTC", name: "Bitcoin from currencies" },
    { id: "LINK", name: "Chainlink" },
    { id: "SOL", name: "  Solana\nNetwork  " },
  ];

  const catalog = parseProductCatalog(products, currencies);
  assert.deepEqual(catalog, [
    {
      id: "BTC-USD",
      symbol: "BTC",
      name: "Bitcoin from currencies",
      krakenSymbol: "BTC/USD",
      bitstampSymbol: "btcusd",
      bitfinexSymbol: "tBTCUSD",
      fixed: false,
    },
    {
      id: "LINK-USD",
      symbol: "LINK",
      name: "Chainlink",
      krakenSymbol: null,
      bitstampSymbol: null,
      bitfinexSymbol: null,
      fixed: false,
    },
    {
      id: "SOL-USD",
      symbol: "SOL",
      name: "Solana Network",
      krakenSymbol: null,
      bitstampSymbol: null,
      bitfinexSymbol: null,
      fixed: false,
    },
  ]);
});

test("catalog parsing tolerates malformed payloads and missing currency names", () => {
  assert.deepEqual(parseProductCatalog(null, []), []);
  assert.deepEqual(parseProductCatalog({}, {}), []);
  assert.deepEqual(parseProductCatalog([product("AAVE-USD")], null), [{
    id: "AAVE-USD",
    symbol: "AAVE",
    name: "AAVE",
    krakenSymbol: null,
    bitstampSymbol: null,
    bitfinexSymbol: null,
    fixed: false,
  }]);
});

test("US-stock perpetual directories require exact official metadata and mappings", () => {
  const bybit = parseBybitStockCatalog({
    retCode: 0,
    result: { list: [
      {
        symbol: "MUUSDT",
        symbolType: "stock",
        marketRegion: "US",
        contractType: "LinearPerpetual",
        status: "Trading",
        quoteCoin: "USDT",
        settleCoin: "USDT",
        underlyingTicker: "MU",
        fullName: "Micron Technology",
      },
      {
        symbol: "AMDSTOCKUSDT",
        symbolType: "stock",
        marketRegion: "US",
        contractType: "LinearPerpetual",
        status: "Trading",
        quoteCoin: "USDT",
        settleCoin: "USDT",
        underlyingTicker: "AMD",
        fullName: "Advanced Micro Devices",
      },
      {
        symbol: "AAPLUSDT",
        symbolType: "stock",
        marketRegion: "EU",
        contractType: "LinearPerpetual",
        status: "Trading",
        quoteCoin: "USDT",
        settleCoin: "USDT",
        underlyingTicker: "AAPL",
        fullName: "Wrong region",
      },
      {
        symbol: "NVDAUSDT",
        symbolType: "stock",
        marketRegion: "US",
        contractType: "LinearPerpetual",
        status: "Settled",
        quoteCoin: "USDT",
        settleCoin: "USDT",
        underlyingTicker: "NVDA",
        fullName: "Inactive",
      },
    ] },
  });
  assert.deepEqual(bybit.map((entry) => [entry.id, entry.bybitSymbol]), [
    ["AMD-USDT-PERP", "AMDSTOCKUSDT"],
    ["MU-USDT-PERP", "MUUSDT"],
  ]);

  const gate = parseGateStockMappings([
    { name: "MU_USDT", contract_type: "stocks", status: "trading", in_delisting: false },
    { name: "AMD_USDT", contract_type: "stocks", status: "trading", in_delisting: false },
    { name: "AAPLX_USDT", contract_type: "stocks", status: "trading", in_delisting: false },
    { name: "BTC_USDT", contract_type: "crypto", status: "trading", in_delisting: false },
    { name: "OLD_USDT", contract_type: "stocks", status: "trading", in_delisting: true },
  ]);
  assert.deepEqual([...gate!], [
    ["AAPLX", "AAPLX_USDT"],
    ["AMD", "AMD_USDT"],
    ["MU", "MU_USDT"],
  ]);
  const merged = applyGateStockMappings(bybit, gate);
  assert.deepEqual(merged.map((entry) => [entry.id, entry.gateSymbol]), [
    ["AMD-USDT-PERP", "AMD_USDT"],
    ["MU-USDT-PERP", "MU_USDT"],
  ]);

  const gateCatalog = parseGateStockCatalog([
    { name: "MU_USDT", contract_type: "stocks", status: "trading", in_delisting: false },
    { name: "BA_USDT", contract_type: "stocks", status: "trading", in_delisting: false },
  ]);
  assert.deepEqual(gateCatalog.map((entry) => [entry.id, entry.gateSymbol]), [
    ["BA-USDT-PERP", "BA_USDT"],
    ["MU-USDT-PERP", "MU_USDT"],
  ]);
  assert.deepEqual(mergeStockCatalogs(bybit, gateCatalog).map((entry) => [
    entry.id,
    entry.bybitSymbol,
    entry.gateSymbol,
  ]), [
    ["AMD-USDT-PERP", "AMDSTOCKUSDT", null],
    ["BA-USDT-PERP", null, "BA_USDT"],
    ["MU-USDT-PERP", "MUUSDT", "MU_USDT"],
  ]);
});

test("stock perpetual watchlist entries persist exact exchange symbols", () => {
  const storage = memoryStorage();
  const saved = saveWatchlist(DEFAULT_PRODUCTS.concat([{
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
  }]), storage);
  assert.deepEqual(loadWatchlist(storage), saved);
  assert.equal(saved[2].bybitSymbol, "MUUSDT");
  assert.equal(saved[2].gateSymbol, "MU_USDT");
  assert.equal(saved[2].name, "Micron Technology · USDT永续");

  const rejected = saveWatchlist(DEFAULT_PRODUCTS.concat([{
    id: "MU-USDT-PERP",
    symbol: "MU.P",
    name: "Missing exact source",
    krakenSymbol: null,
    bitstampSymbol: null,
    bitfinexSymbol: null,
    fixed: false,
  }]), memoryStorage());
  assert.equal(rejected.length, 2);
});

test("fetchProductCatalog merges keyless Coinbase and US-stock perpetual directories", async () => {
  const calls: Array<{ url: string; options: RequestInit }> = [];
  const fetchImpl = async (url: string, options: RequestInit) => {
    calls.push({ url, options });
    return {
      ok: true,
      status: 200,
      json: async () => {
        if (url.endsWith("/products")) return [product("SOL-USD")];
        if (url.endsWith("/currencies")) return [{ id: "SOL", name: "Solana" }];
        if (url.includes("api.bybit.com")) return {
          retCode: 0,
          result: { list: [{
            symbol: "MUUSDT",
            symbolType: "stock",
            marketRegion: "US",
            contractType: "LinearPerpetual",
            status: "Trading",
            quoteCoin: "USDT",
            settleCoin: "USDT",
            underlyingTicker: "MU",
            fullName: "Micron Technology",
          }] },
        };
        return [{
          name: "MU_USDT",
          contract_type: "stocks",
          status: "trading",
          in_delisting: false,
        }, {
          name: "BA_USDT",
          contract_type: "stocks",
          status: "trading",
          in_delisting: false,
        }];
      },
    };
  };

  const catalog = await fetchProductCatalog(fetchImpl);
  assert.deepEqual(catalog.map((entry) => entry.id), ["BA-USDT-PERP", "MU-USDT-PERP", "SOL-USD"]);
  assert.deepEqual(catalog.find((entry) => entry.id === "MU-USDT-PERP"), {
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
  });
  assert.deepEqual(catalog.find((entry) => entry.id === "BA-USDT-PERP"), {
    id: "BA-USDT-PERP",
    symbol: "BA.P",
    name: "BA · Gate USDT永续",
    krakenSymbol: null,
    bitstampSymbol: null,
    bitfinexSymbol: null,
    bybitSymbol: null,
    gateSymbol: "BA_USDT",
    quoteCurrency: "USDT",
    marketType: "perpetual",
    assetClass: "equity",
    fixed: false,
  });
  assert.deepEqual(calls.map((call) => call.url), [
    "https://api.exchange.coinbase.com/products",
    "https://api.exchange.coinbase.com/currencies",
    "https://api.bybit.com/v5/market/instruments-info?category=linear&symbolType=stock&status=Trading&limit=1000",
    "https://api.gateio.ws/api/v4/futures/usdt/contracts",
    "https://www.okx.com/api/v5/public/instruments?instType=SPOT",
    "https://www.okx.com/api/v5/public/instruments?instType=SWAP",
    "https://api.bitget.com/api/v3/cfd/market/tickers",
  ]);
  for (const call of calls) {
    assert.deepEqual(call.options, { cache: "no-store", headers: { Accept: "application/json" } });
    assert.equal(Object.prototype.hasOwnProperty.call(call.options.headers, "Authorization"), false);
  }
});

test("product catalogs fail independently and only reject when every directory is empty", async () => {
  await assert.rejects(() => fetchProductCatalog(null), /fetchImpl/);
  await assert.rejects(() => fetchProductCatalog(async () => ({
    ok: false,
    status: 503,
    json: async () => [],
  })), /catalogs are unavailable or empty/);

  const snapshot = await fetchProductCatalogSnapshot(async (url: string) => ({
    ok: !url.includes("coinbase.com") && !url.includes("api.bybit.com"),
    status: 503,
    json: async () => url.includes("api.gateio.ws") ? [{
      name: "BA_USDT",
      contract_type: "stocks",
      status: "trading",
      in_delisting: false,
    }] : [],
  }));
  assert.deepEqual(snapshot.availability, { coinbase: false, bybit: false, gate: true, okxSpot: false, okxSwap: false, bitget: false });
  assert.deepEqual(snapshot.products.map((entry) => entry.id), ["BA-USDT-PERP"]);
});

const bitgetRow = (symbol: string) => ({ symbol, bid1: "1.08024", ask1: "1.08026", quoteTime: "1797401200298" });
const bitgetTickers = (...symbols: string[]) => ({ code: "00000", data: symbols.map(bitgetRow) });

test("Bitget discovers only exact forex CFD tickers with known, distinct fiat currencies", () => {
  const payload = bitgetTickers(
    "EURUSD", "USDJPY", "USDCNH", "EURUSD", "EURUSD.s", "eurusd", "USDJPY ", "EUR/USD", "USDUSD",
    "XAUUSD", "XAGUSD", "UKOUSD", "HSTECH", "GASOIL", "US500", "BTCUSD", "USDXYZ", "EURUSDT",
  );
  const rows = parseBitgetForexCatalog(payload);
  assert.deepEqual(rows.map(productKey), ["bitget:EUR-USD-CFD", "bitget:USD-CNH-CFD", "bitget:USD-JPY-CFD"]);
  assert.deepEqual(rows[0], {
    id: "EUR-USD-CFD", symbol: "EUR/USD", name: "欧元兑美元 外汇 CFD", marketType: "cfd",
    venue: "bitget", assetClass: "forex", quoteCurrency: "USD", bitgetSymbol: "EURUSD",
    krakenSymbol: null, bitstampSymbol: null, bitfinexSymbol: null, fixed: false,
  });
  assert.equal(rows[1].quoteCurrency, "CNH");
  assert.equal(rows[2].quoteCurrency, "JPY");
  assert.deepEqual(marketListings(rows), rows);
  assert.equal(inferProduct("EUR-USD-CFD")?.bitgetSymbol, null);
  assert.equal(inferProduct("XAU-USD-CFD"), null);
  assert.equal(inferProduct("USD-USD-CFD"), null);
  for (const invalid of [null, [], {}, { ...payload, code: "40006" }, { ...payload, data: {} }]) {
    assert.deepEqual(parseBitgetForexCatalog(invalid), []);
  }
  const row = bitgetRow("USDJPY");
  for (const bad of [
    { bid1: "0" }, { bid1: "9abc" }, { bid1: undefined }, { quoteTime: "1730000000" }, { quoteTime: "bad" },
  ]) {
    assert.deepEqual(parseBitgetForexCatalog({ ...payload, data: [{ ...row, ...bad }] }), []);
  }
});

test("forex searches support Chinese names, pair forms, asset category and Bitget prefix", () => {
  const forex = parseBitgetForexCatalog(bitgetTickers("EURUSD", "USDJPY", "USDCNH"));
  const rows = marketListings([...forex, DEFAULT_PRODUCTS[0]]);
  for (const query of ["外汇", "FX", "forex", "cfd", "Bitget", "bitget:", "Bitget 外汇"]) {
    assert.ok(isForexSearch(query));
    assert.deepEqual(searchProducts(rows, query), forex);
  }
  for (const query of ["EURUSD", "eur/usd", "欧元", "EUR-USD-CFD", "Bitget:EURUSD", "bitget eurus"]) {
    assert.deepEqual(searchProducts(rows, query), [forex[0]]);
  }
  assert.deepEqual(searchProducts(rows, "离岸人民币"), [forex[1]]);
  assert.deepEqual(searchProducts(rows, "USDJPY"), [forex[2]]);
  assert.deepEqual(searchProducts(rows, "okx:USDJPY"), []);
  assert.deepEqual(searchProducts(rows, "Bitget:BTCUSD"), []);
  assert.equal(isForexSearch("BTCUSD"), false);
});

test("Bitget forex display precision follows the quote currency", () => {
  for (const [code, digits] of Object.entries({
    EURUSD: 5, USDCNH: 5, GBPJPY: 3, USDHUF: 3, USDTHB: 3, USDINR: 3, USDTWD: 3,
    USDCZK: 4, USDCLP: 2, USDCOP: 2, USDKRW: 2, USDIDR: 1,
  })) assert.equal(bitgetPriceDigits(code), digits, code);
});

test("Bitget ticker failures and omissions preserve verified mappings and saved order", async () => {
  const initial = bitgetTickers("EURUSD", "USDJPY");
  const directory = (data: unknown) => fetchProductCatalogSnapshot(async url => {
    if (url === BITGET_TICKERS_ENDPOINT) {
      if (data instanceof Error) throw data;
      return { ok: true, json: async () => data };
    }
    // An independent directory keeps search usable even when Bitget is down.
    if (url.endsWith("/products") && data !== initial) return { ok: true, json: async () => [product("SOL-USD")] };
    throw new Error("Unavailable");
  });
  const live = await directory(initial);
  assert.equal(live.availability.bitget, true);
  assert.deepEqual(live.products.map(getBitgetSymbol), ["EURUSD", "USDJPY"]);
  const storage = memoryStorage();
  const [eur, yen] = live.products;
  const saved = saveWatchlist([yen, DEFAULT_PRODUCTS[0], eur, yen], storage);
  assert.deepEqual(loadWatchlist(storage), [yen, DEFAULT_PRODUCTS[0], eur]);
  assert.deepEqual(reorderWatchlist(saved, productKey(eur), productKey(yen), false), [eur, yen, DEFAULT_PRODUCTS[0]]);
  for (const failure of [
    new Error("offline"), bitgetTickers(), { code: "429", data: [] }, bitgetTickers("XAUUSD"),
    { code: "00000", data: [bitgetRow("EURUSD"), { ...bitgetRow("USDJPY"), bid1: "bad" }] },
  ]) {
    const down = await directory(failure);
    assert.equal(down.availability.bitget, false);
    assert.deepEqual(refreshProductsFromCatalog(saved, down), saved);
  }
  const partial = await directory(bitgetTickers("EURUSD"));
  assert.equal(partial.availability.bitget, true);
  saveWatchlist(refreshProductsFromCatalog(saved, partial), storage);
  assert.deepEqual(loadWatchlist(storage), saved);
  assert.equal(venueInstrument(loadWatchlist(storage)[0], "bitget"), "USDJPY");
});

test("a legacy unavailable USD/CNH row reactivates only after the exact Bitget ticker returns", async () => {
  const directory = (...symbols: string[]) => fetchProductCatalogSnapshot(async url => {
    if (url !== BITGET_TICKERS_ENDPOINT) throw new Error("Unavailable");
    return { ok: true, json: async () => bitgetTickers(...symbols) };
  });
  const [cnh] = parseBitgetForexCatalog(bitgetTickers("USDCNH"));
  const storage = memoryStorage();
  const inactive = { ...cnh, venueUnavailable: true, bitgetSymbol: null };
  saveWatchlist([inactive], storage);
  const unrelated = await directory("EURUSD", "USDCNH.s", "CNHUSD", "USDCNY");
  const unchanged = refreshProductsFromCatalog(loadWatchlist(storage), unrelated);
  assert.deepEqual(unchanged, [inactive]);
  assert.equal(venueInstrument(unchanged[0], "bitget"), null);
  const confirmed = await directory("EURUSD", "USDCNH");
  saveWatchlist(refreshProductsFromCatalog(unchanged, confirmed), storage);
  assert.deepEqual(loadWatchlist(storage), [cnh]);
  assert.equal(venueInstrument(loadWatchlist(storage)[0], "bitget"), "USDCNH");
});

test("a stalled Bitget catalog times out independently without clearing a saved forex mapping", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const selected = parseBitgetForexCatalog(bitgetTickers("USDCNH"));
  const pending = fetchProductCatalogSnapshot(async url => {
    if (url === BITGET_TICKERS_ENDPOINT) return new Promise(() => {});
    return { ok: true, json: async () => url.endsWith("/products") ? [product("SOL-USD")] : [] };
  });
  await setImmediate();
  t.mock.timers.tick(5000);
  const snapshot = await pending;
  assert.equal(snapshot.availability.bitget, false);
  assert.deepEqual(snapshot.products.map(productKey), ["SOL-USD"]);
  assert.deepEqual(refreshProductsFromCatalog(selected, snapshot), selected);
});

test("forex persistence rejects guessed mappings, other venues and incorrect currency or market metadata", () => {
  const [eur] = parseBitgetForexCatalog(bitgetTickers("EURUSD"));
  const storage = memoryStorage();
  for (const invalid of [
    { bitgetSymbol: null }, { bitgetSymbol: undefined }, { bitgetSymbol: "USDJPY" }, { bitgetSymbol: "EURUSD.s" },
    { id: "USD-JPY-CFD" }, { symbol: "EURUSD" }, { venue: "okx" }, { venue: undefined }, { venueUnavailable: true },
    { assetClass: "equity" }, { quoteCurrency: "USDT" }, { marketType: "spot" }, { krakenSymbol: "EUR/USD" },
    { okxSymbol: "EURUSD-USDT-SWAP" }, { gateSymbol: "EURUSD_USDT" }, { bybitSymbol: "EURUSDUSDT" },
  ]) {
    const altered = { ...eur, ...invalid };
    assert.equal(getBitgetSymbol(altered as Product), null);
    assert.deepEqual(saveWatchlist([altered, DEFAULT_PRODUCTS[0]], storage), [DEFAULT_PRODUCTS[0]]);
  }
  assert.equal(venueInstrument(eur, "coinbase"), null);
  assert.equal(venueInstrument(eur, "okx"), null);
  assert.equal(venueInstrument(DEFAULT_PRODUCTS[0], "bitget"), null);
  assert.deepEqual(applyBackupSourceMappings([eur], { bitstamp: new Map([["EUR/USD", "eurusd"]]) }), [eur]);
  assert.deepEqual(saveWatchlist([{ ...DEFAULT_PRODUCTS[0], bitgetSymbol: "EURUSD" }, eur], storage), [eur]);
});

test("a transient stock-directory failure preserves the last exact persisted mapping", () => {
  const selected = DEFAULT_PRODUCTS.concat([{
    id: "MU-USDT-PERP",
    symbol: "MU.P",
    name: "Micron Technology · USDT永续",
    krakenSymbol: null,
    bitstampSymbol: null,
    bitfinexSymbol: null,
    bybitSymbol: "MUUSDT",
    gateSymbol: "MU_USDT",
    quoteCurrency: "USDT" as const,
    marketType: "perpetual" as const,
    assetClass: "equity" as const,
    fixed: false,
  }]);
  const bybitOnly = [{ ...selected[2], gateSymbol: null }];
  const refreshed = refreshProductsFromCatalog(selected, {
    products: bybitOnly,
    availability: { coinbase: true, bybit: true, gate: false },
  });
  assert.equal(refreshed[2].bybitSymbol, "MUUSDT");
  assert.equal(refreshed[2].gateSymbol, "MU_USDT");

  const authoritative = refreshProductsFromCatalog(selected, {
    products: bybitOnly,
    availability: { coinbase: true, bybit: true, gate: true },
  });
  assert.equal(authoritative[2].gateSymbol, null);
});

test("Bitstamp directory accepts only enabled spot markets quoted in real USD", () => {
  const mappings = parseBitstampMarkets([
    {
      base_currency: "SOL",
      counter_currency: "USD",
      market_symbol: "solusd",
      market_type: "SPOT",
      trading: "Enabled",
    },
    {
      base_currency: "BTC",
      counter_currency: "USD",
      market_symbol: "BTCUSD",
      market_type: "SPOT",
      trading: "Enabled",
    },
    {
      base_currency: "DOGE",
      counter_currency: "USDT",
      market_symbol: "dogeusdt",
      market_type: "SPOT",
      trading: "Enabled",
    },
    {
      base_currency: "ADA",
      counter_currency: "USD",
      market_symbol: "adausd",
      market_type: "SPOT",
      trading: "Disabled",
    },
    {
      base_currency: "XRP",
      counter_currency: "USD",
      market_symbol: "xrpusd",
      market_type: "FUTURES",
      trading: "Enabled",
    },
    {
      base_currency: "AVAX",
      counter_currency: "USD",
      market_symbol: "linkusd",
      market_type: "SPOT",
      trading: "Enabled",
    },
    {
      base_currency: "bad symbol",
      counter_currency: "USD",
      market_symbol: "bad-symbolusd",
      market_type: "SPOT",
      trading: "Enabled",
    },
    null,
  ]);

  assert.deepEqual([...mappings!], [
    ["SOL", "solusd"],
    ["BTC", "btcusd"],
  ]);
  assert.equal(parseBitstampMarkets(null), null);
  assert.equal(parseBitstampMarkets({ data: [] }), null);
});

test("Bitfinex pair parsing keeps exact USD pairs and rejects USDT, test, and malformed pairs", () => {
  const mappings = parseBitfinexPairs([[
    "BTCUSD",
    "SOL:USD",
    "DOGE:USDT",
    "XRPUSDT",
    "TESTBTCUSD",
    "ETH:EUR",
    "BAD::USD",
    "",
    42,
    "SOL:USD",
  ]]);

  assert.deepEqual([...mappings!], [
    ["BTC", "tBTCUSD"],
    ["SOL", "tSOL:USD"],
  ]);
  assert.equal(parseBitfinexPairs(null), null);
  assert.equal(parseBitfinexPairs([]), null);
  assert.equal(parseBitfinexPairs([{}]), null);
});

test("backup mappings enrich only precise exchange pairs and survive persistence", () => {
  const enriched = applyBackupSourceMappings([
    { id: "SOL-USD", name: "Solana" },
    { id: "DOGE-USD", name: "Dogecoin" },
    { id: "BTC-USD", bitstampSymbol: "wrongusd", bitfinexSymbol: "tWRONGUSD" },
  ], {
    bitstamp: new Map([["BTC", "btcusd"], ["SOL", "solusd"]]),
    bitfinex: new Map([
      ["BTC", "tBTCUSD"],
      ["SOL", "tSOL:USD"],
      ["DOGE", "tDOGEUSD"],
    ]),
  });

  assert.deepEqual(enriched, [
    {
      id: "SOL-USD",
      symbol: "SOL",
      name: "Solana",
      krakenSymbol: null,
      bitstampSymbol: "solusd",
      bitfinexSymbol: "tSOL:USD",
      fixed: false,
    },
    {
      id: "DOGE-USD",
      symbol: "DOGE",
      name: "Dogecoin",
      krakenSymbol: null,
      bitstampSymbol: null,
      bitfinexSymbol: "tDOGEUSD",
      fixed: false,
    },
    DEFAULT_PRODUCTS[0],
  ]);

  const storage = memoryStorage();
  const saved = saveWatchlist(enriched, storage);
  assert.deepEqual(loadWatchlist(storage), saved);
  assert.deepEqual(saved, enriched);

  const delisted = applyBackupSourceMappings(DEFAULT_PRODUCTS, {
    bitstamp: new Map([["ETH", "ethusd"]]),
    bitfinex: null,
  });
  assert.equal(delisted[0].bitstampSymbol, null);
  assert.equal(delisted[0].bitfinexSymbol, "tBTCUSD");
  assert.equal(delisted[1].bitstampSymbol, "ethusd");
});

test("the optional backup directory is keyless and fails without breaking the watchlist", async () => {
  const calls: Array<{ url: string; options: RequestInit }> = [];
  const success = await fetchBackupSourceMappings(async (url: string, options: RequestInit) => {
    calls.push({ url, options });
    return {
      ok: true,
      status: 200,
      json: async () => [{
        base_currency: "SOL",
        counter_currency: "USD",
        market_symbol: "solusd",
        market_type: "SPOT",
        trading: "Enabled",
      }],
    };
  });

  assert.deepEqual([...success.bitstamp!], [["SOL", "solusd"]]);
  assert.equal(success.bitfinex, null);
  assert.deepEqual(calls.map((call) => call.url), [
    "https://www.bitstamp.net/api/v2/markets/",
  ]);
  assert.deepEqual(calls[0].options, {
    cache: "no-store",
    headers: { Accept: "application/json" },
  });
  assert.equal(Object.prototype.hasOwnProperty.call(calls[0].options.headers, "Authorization"), false);

  assert.deepEqual(await fetchBackupSourceMappings(async () => ({
    ok: false,
    status: 503,
    json: async () => [],
  })), { bitstamp: null, bitfinex: null });
  assert.deepEqual(await fetchBackupSourceMappings(async () => {
    throw new Error("offline");
  }), { bitstamp: null, bitfinex: null });
  await assert.rejects(() => fetchBackupSourceMappings(null), /fetchImpl/);
});

test("search ranks exact symbols, prefixes, and currency names case-insensitively", () => {
  const catalog = parseProductCatalog([
    product("BTC-USD"),
    product("BCH-USD"),
    product("SOL-USD"),
    product("WELL-USD"),
  ], [
    { id: "BTC", name: "Bitcoin" },
    { id: "BCH", name: "Bitcoin Cash" },
    { id: "SOL", name: "Solana" },
    { id: "WELL", name: "Moonwell" },
  ]).concat([{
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
  }]);

  assert.deepEqual(searchProducts(catalog, "btc", 5).map((entry) => entry.id), ["BTC-USD"]);
  assert.deepEqual(searchProducts(catalog, "bit", 5).map((entry) => entry.id), ["BCH-USD", "BTC-USD"]);
  assert.deepEqual(searchProducts(catalog, "well", 5).map((entry) => entry.id), ["WELL-USD"]);
  assert.deepEqual(searchProducts(catalog, "  SOL-usd ", 5).map((entry) => entry.id), ["SOL-USD"]);
  assert.deepEqual(searchProducts(catalog, "usd", 2).map((entry) => entry.id), ["BCH-USD", "BTC-USD"]);
  assert.deepEqual(searchProducts(catalog, "mu", 5).map((entry) => entry.id), ["MU-USDT-PERP"]);
  assert.deepEqual(searchProducts(catalog, "micron", 5).map((entry) => entry.id), ["MU-USDT-PERP"]);
  assert.deepEqual(searchProducts(catalog, "missing", 5), []);
});

test("search obeys limits, handles empty input, and does not mutate the catalog", () => {
  const catalog = [
    { id: "SOL-USD", symbol: "SOL", name: "Solana", krakenSymbol: null, fixed: false },
    { id: "BTC-USD", symbol: "BTC", name: "Bitcoin", krakenSymbol: "BTC/USD", fixed: true },
  ];
  const snapshot = JSON.stringify(catalog);
  assert.deepEqual(searchProducts(catalog, "", 1).map((entry) => entry.id), ["BTC-USD"]);
  assert.deepEqual(searchProducts(catalog, "", 0), []);
  assert.deepEqual(searchProducts(catalog, "", -1), []);
  assert.deepEqual(searchProducts(null, "btc", 5), []);
  assert.equal(JSON.stringify(catalog), snapshot);
});

test("independent exchange listings coexist with automatic rows through reload, reorder and removal", () => {
  const listings = marketListings([DEFAULT_PRODUCTS[1]]);
  assert.deepEqual(listings.map(productKey), ["coinbase:ETH-USD", "kraken:ETH-USD", "bitstamp:ETH-USD", "bitfinex:ETH-USD"]);
  assert.ok(listings.every((product) => !product.fixed));
  const [coinbase, kraken] = listings;
  assert.equal(venueInstrument(coinbase, "kraken"), null);
  assert.equal(venueInstrument(kraken, "kraken"), "ETH/USD");
  const storage = memoryStorage();
  const saved = saveWatchlist([kraken, ...DEFAULT_PRODUCTS, coinbase, kraken], storage);
  assert.deepEqual(saved.map(productKey), ["kraken:ETH-USD", "BTC-USD", "ETH-USD", "coinbase:ETH-USD"]);
  assert.deepEqual(loadWatchlist(storage), saved);
  const reordered = reorderWatchlist(saved, "coinbase:ETH-USD", "kraken:ETH-USD", false);
  assert.deepEqual(reordered.map(productKey), ["coinbase:ETH-USD", "kraken:ETH-USD", "BTC-USD", "ETH-USD"]);
  saveWatchlist(reordered.filter((product) => product.venue !== "kraken"), storage);
  assert.deepEqual(loadWatchlist(storage).map(productKey), ["coinbase:ETH-USD", "BTC-USD", "ETH-USD"]);
  assert.deepEqual(saveWatchlist([{...kraken, venue:"binance"}, {...kraken, venue:"okx"}], storage), DEFAULT_PRODUCTS);
});

test("venue-qualified symbol searches distinguish USDT spot, perpetual and official instrument aliases", () => {
  const spot = { ...inferProduct("ETH-USDT")!, okxSymbol: "ETH-USDT" };
  const swap = { ...inferProduct("ETH-USDT-CRYPTO-PERP")!, okxSymbol: "ETH-USDT-SWAP" };
  const alias = { ...inferProduct("USDE-USDT-PERP")!, bybitSymbol: "USDEXUSDT", gateSymbol: "USDE_USDT" };
  const rows = marketListings([DEFAULT_PRODUCTS[1], swap, spot, alias]);
  assert.deepEqual(searchProducts(rows, "OKX:ethusdt").map(productKey), ["okx:ETH-USDT", "okx:ETH-USDT-CRYPTO-PERP"]);
  assert.deepEqual(searchProducts(rows, "OKX ETHUSDT.P").map(productKey), ["okx:ETH-USDT-CRYPTO-PERP"]);
  assert.deepEqual(searchProducts(rows, "kraken:ETHUSD").map(productKey), ["kraken:ETH-USD"]);
  assert.deepEqual(searchProducts(rows, "bybit:USDEXUSDT.P").map(productKey), ["bybit:USDE-USDT-PERP"]);
  assert.deepEqual(searchProducts(rows, "gate:USDEXUSDT.P"), []);
  assert.deepEqual(searchProducts(rows, "binance:ETHUSDT"), []);
  assert.equal(searchProducts(rows, "okx").length, 2);
});

test("searches exchange-confirmed names even when the live instrument directory only supplies a code", () => {
  const micron = { ...inferProduct("MU-USDT-PERP")!, gateSymbol: "MU_USDT", okxSymbol: "MU-USDT-SWAP" };
  const ether = { ...inferProduct("ETH-USDT")!, okxSymbol: "ETH-USDT" };
  const listings = marketListings([micron, ether]);
  assert.deepEqual(searchProducts(listings, "Gate:Micron").map(productKey), ["gate:MU-USDT-PERP"]);
  assert.deepEqual(searchProducts(listings, "OKX:Micron").map(productKey), ["okx:MU-USDT-PERP"]);
  assert.deepEqual(searchProducts(listings, "OKX:Ethereum").map(productKey), ["okx:ETH-USDT"]);
});

test("locked rows retain identity on failed directory, delisting, persistence and relisting", () => {
  const equity = { ...inferProduct("MU-USDT-PERP")!, bybitSymbol: "MUUSDT", gateSymbol: "MU_USDT" };
  const usd = { ...inferProduct("SOL-USD")!, bitstampSymbol: "solusd" };
  const rows = marketListings([usd, equity]);
  const down = { coinbase:false, bybit:false, gate:false };
  assert.deepEqual(refreshProductsFromCatalog(rows, {products:[], availability:down}), rows);
  const missing = refreshProductsFromCatalog(rows, {
    products: [{...equity, bybitSymbol:null}], availability: {coinbase:true, bybit:true, gate:true},
  });
  const absent = applyBackupSourceMappings(missing, {bitstamp:new Map()});
  const storage = memoryStorage();
  saveWatchlist(absent, storage);
  const restored = loadWatchlist(storage).filter(p => p.venue);
  assert.deepEqual(restored.map(productKey), rows.map(productKey));
  for (const p of restored) {
    assert.equal(venueInstrument(p, p.venue!), p.venue === "gate" ? "MU_USDT" : null);
  }
  const relisted = refreshProductsFromCatalog(restored, {
    products:[usd, equity], availability:{coinbase:true, bybit:true, gate:true},
  });
  assert.deepEqual(applyBackupSourceMappings(relisted, {bitstamp:new Map([["SOL","solusd"]])}), rows);
});

test("ANTA legacy rows migrate to their prior venue, and Gate and Bybit listings retain their own issuer", () => {
  const equity = { ...inferProduct("ANTA-USDT-PERP")!, name: "Antalpha Platform Holding Co · USDT永续", bybitSymbol: "ANTAUSDT", gateSymbol: "ANTA_USDT" };
  const [bybit, gate] = marketListings([equity]);
  assert.equal(bybit.name, "Antalpha Platform Holding Co");
  assert.match(gate.name, /ANTA Sports/);
  assert.equal(gate.bybitSymbol, null);
  const legacy = saveWatchlist([equity, gate], memoryStorage());
  assert.deepEqual(legacy, [bybit, gate]);
  assert.equal(saveWatchlist([{...equity, bybitSymbol:null}], memoryStorage())[0].venue, "gate");
});

import {
  bitgetForexDirectory, isBybitCatalogPayload, isOkxCatalogPayload, mergeOkxCatalog, mergeStockCatalogs,
  parseBitstampMarkets, parseBybitStockCatalog, parseGateStockCatalog, parseOkxSpotCatalog,
  parseOkxSwapCatalog, parseProductCatalog,
} from "./catalog-parsers.js";
import { cloneProduct, type BackupSourceMappings, type Product, type ProductCatalogSnapshot } from "../../src/product-model.js";
import {
  COINBASE_API_ROOT, CURRENCIES_ENDPOINT, BITSTAMP_MARKETS_ENDPOINT, BYBIT_STOCKS_ENDPOINT,
  GATE_CONTRACTS_ENDPOINT, OKX_INSTRUMENTS_ENDPOINT, BITGET_TICKERS_ENDPOINT,
} from "./market-endpoints.js";

export type FetchImplementation = (url: string, options: RequestInit) => Promise<unknown>;

export interface ResponseLike {
  ok: unknown;
  status?: unknown;
  json(): unknown;
}

export async function responseJson(response: unknown, label: string): Promise<unknown> {
  const candidate = response as ResponseLike | null | undefined;
  if (!candidate || candidate.ok !== true) {
    const status = candidate && Number.isFinite(candidate.status as number)
      ? ` ${candidate.status}`
      : "";
    throw new Error(`${label} request failed${status}`);
  }
  return candidate.json();
}

export async function optionalResponseJson(response: unknown, label: string): Promise<unknown> {
  try {
    return await responseJson(response, label);
  } catch {
    return null;
  }
}

export async function fetchOptionalCatalogPayload(
  fetchImpl: FetchImplementation,
  url: string,
  label: string,
  options: RequestInit,
  timeoutMs = 5_000,
): Promise<unknown> {
  let timeout: ReturnType<typeof setTimeout> | null = null;
  try {
    return await Promise.race([
      Promise.resolve()
        .then(() => fetchImpl(url, options))
        .then((response) => optionalResponseJson(response, label))
        .catch(() => null),
      new Promise<null>((resolve) => {
        timeout = setTimeout(() => resolve(null), timeoutMs);
      }),
    ]);
  } finally {
    clearTimeout(timeout!);
  }
}

export async function fetchProductCatalogSnapshot(
  fetchImpl?: FetchImplementation | null,
): Promise<ProductCatalogSnapshot> {
  if (typeof fetchImpl !== "function") throw new TypeError("fetchImpl must be a function");
  const options: RequestInit = {
    cache: "no-store",
    headers: { Accept: "application/json" },
  };
  const [productsPayload, currenciesPayload, bybitPayload, gatePayload, okxSpotPayload, okxSwapPayload, bitgetPayload] = await Promise.all([
    fetchOptionalCatalogPayload(fetchImpl, COINBASE_API_ROOT, "Coinbase products", options),
    fetchOptionalCatalogPayload(fetchImpl, CURRENCIES_ENDPOINT, "Coinbase currencies", options),
    fetchOptionalCatalogPayload(fetchImpl, BYBIT_STOCKS_ENDPOINT, "Bybit stock instruments", options),
    fetchOptionalCatalogPayload(fetchImpl, GATE_CONTRACTS_ENDPOINT, "Gate stock contracts", options),
    fetchOptionalCatalogPayload(fetchImpl, `${OKX_INSTRUMENTS_ENDPOINT}?instType=SPOT`, "OKX spot instruments", options),
    fetchOptionalCatalogPayload(fetchImpl, `${OKX_INSTRUMENTS_ENDPOINT}?instType=SWAP`, "OKX perpetual instruments", options),
    fetchOptionalCatalogPayload(fetchImpl, BITGET_TICKERS_ENDPOINT, "Bitget forex CFDs", options),
  ]);

  const catalog = parseProductCatalog(productsPayload, currenciesPayload);
  const bitget = bitgetForexDirectory(bitgetPayload);
  catalog.push(...bitget.products);
  const seen = new Set(catalog.map((product) => product.id));
  const stockCatalog = mergeStockCatalogs(
    parseBybitStockCatalog(bybitPayload),
    parseGateStockCatalog(gatePayload),
  );
  for (const product of stockCatalog) {
    if (!seen.has(product.id)) catalog.push(cloneProduct(product));
  }
  const completeCatalog = mergeOkxCatalog(catalog, [
    ...parseOkxSpotCatalog(okxSpotPayload), ...parseOkxSwapCatalog(okxSwapPayload),
  ]);
  if (completeCatalog.length === 0) throw new Error("product catalogs are unavailable or empty");
  return {
    products: completeCatalog,
    availability: {
      coinbase: Array.isArray(productsPayload),
      bybit: isBybitCatalogPayload(bybitPayload),
      gate: Array.isArray(gatePayload),
      okxSpot: isOkxCatalogPayload(okxSpotPayload),
      okxSwap: isOkxCatalogPayload(okxSwapPayload),
      bitget: bitget.available,
    },
  };
}

export async function fetchProductCatalog(
  fetchImpl?: FetchImplementation | null,
): Promise<Product[]> {
  return (await fetchProductCatalogSnapshot(fetchImpl)).products;
}

export async function fetchOptionalDirectory(
  fetchImpl: FetchImplementation,
  url: string,
  label: string,
  parser: (payload: unknown) => Map<string, string> | null,
  options: RequestInit,
): Promise<Map<string, string> | null> {
  try {
    const payload = await responseJson(await fetchImpl(url, options), label);
    const parsed = parser(payload);
    return parsed instanceof Map && parsed.size > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export async function fetchBackupSourceMappings(
  fetchImpl?: FetchImplementation | null,
): Promise<BackupSourceMappings> {
  if (typeof fetchImpl !== "function") throw new TypeError("fetchImpl must be a function");
  const options: RequestInit = {
    cache: "no-store",
    headers: { Accept: "application/json" },
  };
  const bitstamp = await fetchOptionalDirectory(
    fetchImpl,
    BITSTAMP_MARKETS_ENDPOINT,
    "Bitstamp markets",
    parseBitstampMarkets,
    options,
  );
  // Bitfinex's public REST configuration endpoint does not allow browser CORS.
  // BTC/ETH therefore use verified built-in symbols, while custom-product
  // mappings remain disabled unless a future browser-safe official directory
  // becomes available.
  return { bitstamp, bitfinex: null };
}

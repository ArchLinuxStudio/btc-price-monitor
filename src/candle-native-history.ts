import type { MarketSource } from "./price-feed-types.js";
import { getBitgetSymbol, getEastmoneySymbol, getOkxSymbol, type Product } from "./product-model.js";
import { CandleHistoryError, isCandleSource, type CandleSource } from "./candle-intervals.js";
import type { CandleHistoryPage, HistoryTransport } from "./candle-history.js";
import { tauriApi } from "./chart-window.js";

interface CandleTarget {
  source: CandleSource;
  symbol: string;
}

export function resolveTarget(product: Product, marketSource: MarketSource | null | undefined): CandleTarget {
  if (!isCandleSource(marketSource)) {
    throw new CandleHistoryError(
      "unsupported-source",
      marketSource
        ? `当前数据源 ${marketSource} 暂不支持 K 线`
        : "当前报价数据源尚不可用",
    );
  }

  if (marketSource === "eastmoney") {
    const symbol = getEastmoneySymbol(product);
    if (!symbol) throw new CandleHistoryError("missing-symbol", "缺少已验证的东方财富指数或 ETF 映射");
    return { source: "eastmoney", symbol };
  }

  if (marketSource === "bitget") {
    const symbol = getBitgetSymbol(product);
    if (!symbol) throw new CandleHistoryError("missing-symbol", "缺少已验证的 Bitget 外汇 CFD 映射");
    return { source: "bitget", symbol };
  }

  if (marketSource === "okx") {
    const symbol = getOkxSymbol(product);
    if (!symbol) {
      throw new CandleHistoryError("missing-symbol", "缺少与产品类别一致的 OKX USDT 产品映射");
    }
    return { source: "okx", symbol };
  }

  if (marketSource === "coinbase") {
    const validSpot = (product.marketType === undefined || product.marketType === "spot")
      && (product.quoteCurrency === undefined || product.quoteCurrency === "USD")
      && (product.assetClass === undefined || product.assetClass === "crypto")
      && /^[A-Z0-9][A-Z0-9._-]{0,63}-USD$/.test(product.id);
    if (!validSpot) {
      throw new CandleHistoryError("invalid-product", "Coinbase K 线仅支持真实 USD 加密现货");
    }
    return { source: "coinbase", symbol: product.id };
  }

  const validPerpetual = product.marketType === "perpetual"
    && product.quoteCurrency === "USDT"
    && product.assetClass === "equity"
    && /^([A-Z0-9][A-Z0-9.]{0,39})-USDT-PERP$/.test(product.id);
  if (!validPerpetual) {
    throw new CandleHistoryError("invalid-product", "该数据源仅支持已验证的股票相关 USDT 永续合约");
  }

  if (marketSource === "bybit") {
    const symbol = typeof product.bybitSymbol === "string"
      ? product.bybitSymbol.trim().toUpperCase()
      : "";
    if (!/^[A-Z0-9]{2,80}USDT$/.test(symbol)) {
      throw new CandleHistoryError("missing-symbol", "缺少已验证的 Bybit 合约映射");
    }
    return { source: "bybit", symbol };
  }

  const symbol = typeof product.gateSymbol === "string"
    ? product.gateSymbol.trim().toUpperCase()
    : "";
  const ticker = product.id.slice(0, -"-USDT-PERP".length);
  if (!/^[A-Z0-9]{1,80}_USDT$/.test(symbol) || symbol !== `${ticker}_USDT`) {
    throw new CandleHistoryError("missing-symbol", "缺少已验证的 Gate 合约映射");
  }
  return { source: "gate", symbol };
}

export function abortError(): Error {
  if (typeof DOMException === "function") {
    return new DOMException("The operation was aborted", "AbortError");
  }
  const error = new Error("The operation was aborted");
  error.name = "AbortError";
  return error;
}

export function isAbortError(error: unknown): boolean {
  return error instanceof Error && error.name === "AbortError";
}

type Command = "fetch_market_history" | "cancel_market_history";
type Invoke = (command: Command, args: Record<string, unknown>) => Promise<unknown>;

// A reload can overlap the previous WebView's outstanding requests.
let requestId = Date.now() * 1_000;

function historyError(error: unknown): Error {
  if (error && typeof error === "object") {
    const failure = error as { code?: CandleHistoryError["code"] | "aborted"; message?: string; status?: number | null };
    if (failure.code === "aborted") return abortError();
    if (failure.code && typeof failure.message === "string") {
      return new CandleHistoryError(failure.code, failure.message, failure.status ?? null);
    }
  }
  return new CandleHistoryError("network", "无法连接 K 线数据源");
}

export function nativeHistory(invoke: Invoke | undefined = tauriApi()?.core?.invoke): HistoryTransport {
  async function request<T>(
    kind: "history" | "recent" | "origin" | "reference", series: string, before?: number, signal?: AbortSignal,
  ): Promise<T> {
    if (signal?.aborted) throw abortError();
    if (!invoke) throw new CandleHistoryError("fetch-unavailable", "当前环境无法请求 K 线数据");
    const id = ++requestId;
    let cancel: () => void = () => {};
    try {
      return await new Promise<T>((resolve, reject) => {
        cancel = () => {
          reject(abortError());
          void invoke("cancel_market_history", { id }).catch(() => { /* The view is already leaving. */ });
        };
        signal?.addEventListener("abort", cancel, { once: true });
        invoke("fetch_market_history", { request: { id, kind, series, before } })
          .then(value => resolve(value as T), reject);
      });
    } catch (error) {
      if (signal?.aborted || isAbortError(error)) throw abortError();
      throw historyError(error);
    } finally {
      signal?.removeEventListener("abort", cancel);
    }
  }

  return {
    page: (series, recent, before, signal) =>
      request<CandleHistoryPage>(recent ? "recent" : "history", series, before, signal),
    reference: (series, before, signal) => request<CandleHistoryPage>("reference", series, before, signal),
    origin: (series, signal) => request<number | null>("origin", series, undefined, signal),
  };
}

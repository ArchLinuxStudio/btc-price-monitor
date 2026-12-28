import type { CandleHistoryPage, HistoryTransport } from "./candle-history.js";
import { HISTORY_PAGE_SIZE } from "./candle-history-validation.js";
import { candleBucketStart, CandleHistoryError, type Candle, type CandleInterval } from "./candle-intervals.js";
import { abortError } from "./candle-native-history.js";
import type { MarketSource } from "./price-feed-types.js";
import { getOkxSymbol, type Product } from "./product-model.js";

export function supportsOkxReference(product: Product, marketSource: MarketSource | null | undefined): boolean {
  return marketSource === "okx" && (!product.venue || product.venue === "okx") && !product.venueUnavailable
    && product.marketType === "perpetual" && (product.assetClass === "equity" || product.assetClass === "commodity"
      || product.assetClass === "forex" || product.assetClass === "bond") && getOkxSymbol(product) !== null;
}

/** Validate the reference boundary before allowing chart navigation to advance.
 * Session opens can differ from the contract's intraday UTC grid. */
export async function loadOkxReference(
  request: NonNullable<HistoryTransport["reference"]>, series: string, interval: CandleInterval,
  before: number, signal?: AbortSignal,
): Promise<CandleHistoryPage> {
  if (!Number.isSafeInteger(before) || before <= 0) {
    throw new CandleHistoryError("invalid-time", "OKX 补全历史时间无效");
  }
  const page = await request(series, before, signal);
  if (signal?.aborted) throw abortError();
  const malformed = () => new CandleHistoryError("malformed-response", "OKX 上线前参考行情无效，可重试");
  if (!Array.isArray(page?.candles) || page.candles.length > HISTORY_PAGE_SIZE || page.fromCache) throw malformed();
  if (!page.candles.length) {
    if (page.historyComplete !== true || page.nextBefore !== 0) throw malformed();
    return page;
  }
  if (page.historyComplete || page.nextBefore !== page.candles[0]?.openTime) throw malformed();
  let previous = 0;
  const candles = page.candles.map((bar): Candle => {
    if (!bar) throw malformed();
    const { openTime, open, high, low, close } = bar;
    if (!Number.isSafeInteger(openTime) || openTime <= previous || openTime >= before
      || (interval === "1w" && openTime !== candleBucketStart(openTime, interval))
      || ![open, high, low, close].every(Number.isFinite)
      || low <= 0 || low > Math.min(open, close) || high < Math.max(open, close)) throw malformed();
    previous = openTime;
    return { openTime, open, high, low, close, reference: true };
  });
  return { ...page, candles };
}

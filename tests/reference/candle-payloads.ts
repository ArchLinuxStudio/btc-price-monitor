import {
  BITGET_HISTORY_LIMIT, CandleHistoryError, candleBucketStart,
  type Candle, type CandleInterval, type CandleSource, type RequestWindow,
} from "../../src/candle-intervals.js";

function finiteNumber(value: unknown): number | null {
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export function normalizedOpenTime(value: unknown, multiplier: number): number | null {
  const number = finiteNumber(value);
  if (number === null || number <= 0) return null;
  const openTime = Math.trunc(number * multiplier);
  return Number.isSafeInteger(openTime) && openTime > 0 ? openTime : null;
}

function parseCandle(
  openTimeValue: unknown,
  multiplier: number,
  openValue: unknown,
  highValue: unknown,
  lowValue: unknown,
  closeValue: unknown,
  volumeValue: unknown,
): Candle | null {
  const openTime = normalizedOpenTime(openTimeValue, multiplier);
  const open = finiteNumber(openValue);
  const high = finiteNumber(highValue);
  const low = finiteNumber(lowValue);
  const close = finiteNumber(closeValue);
  if (
    openTime === null
    || open === null
    || high === null
    || low === null
    || close === null
    || open <= 0
    || high <= 0
    || low <= 0
    || close <= 0
    || high < low
    || high < Math.max(open, close)
    || low > Math.min(open, close)
  ) return null;
  const candle: Candle = { openTime, open, high, low, close };
  if (typeof volumeValue === "number" || (typeof volumeValue === "string" && volumeValue.trim() !== "")) {
    const volume = Number(volumeValue);
    if (Number.isFinite(volume) && volume >= 0) candle.volume = volume;
  }
  return candle;
}

function parseCoinbasePayload(payload: unknown): Candle[] {
  if (!Array.isArray(payload)) {
    throw new CandleHistoryError("malformed-response", "Coinbase K 线响应格式无效");
  }
  return payload.map((row) => (
    Array.isArray(row)
      ? parseCandle(row[0], 1_000, row[3], row[2], row[1], row[4], row[5])
      : null
  )).filter((candle): candle is Candle => candle !== null);
}

function parseBybitPayload(payload: unknown, expectedSymbol: string): Candle[] {
  if (!payload || typeof payload !== "object") {
    throw new CandleHistoryError("malformed-response", "Bybit K 线响应格式无效");
  }
  const value = payload as Record<string, unknown>;
  if (value.retCode !== 0) {
    throw new CandleHistoryError("provider", "Bybit 拒绝了 K 线请求");
  }
  const result = value.result;
  if (!result || typeof result !== "object") {
    throw new CandleHistoryError("malformed-response", "Bybit K 线响应格式无效");
  }
  const resultRecord = result as Record<string, unknown>;
  if (
    typeof resultRecord.symbol === "string"
    && resultRecord.symbol !== expectedSymbol
  ) {
    throw new CandleHistoryError("malformed-response", "Bybit K 线响应标的与请求不一致");
  }
  if (!Array.isArray(resultRecord.list)) {
    throw new CandleHistoryError("malformed-response", "Bybit K 线响应格式无效");
  }
  return resultRecord.list.map((row) => (
    Array.isArray(row)
      ? parseCandle(row[0], 1, row[1], row[2], row[3], row[4], row[5])
      : null
  )).filter((candle): candle is Candle => candle !== null);
}

function parseGatePayload(payload: unknown): Candle[] {
  if (!Array.isArray(payload)) {
    throw new CandleHistoryError("malformed-response", "Gate K 线响应格式无效");
  }
  return payload.map((row) => {
    if (!row || typeof row !== "object") return null;
    const candle = row as Record<string, unknown>;
    return parseCandle(candle.t, 1_000, candle.o, candle.h, candle.l, candle.c, candle.v);
  }).filter((candle): candle is Candle => candle !== null);
}

function parseOkxPayload(payload: unknown): Candle[] {
  if (!payload || typeof payload !== "object") {
    throw new CandleHistoryError("malformed-response", "OKX K 线响应格式无效");
  }
  const value = payload as Record<string, unknown>;
  if (value.code === "50011" || value.code === "50040") {
    throw new CandleHistoryError("http", "OKX K 线请求过于频繁，请稍后重试", 429);
  }
  if (value.code !== "0") throw new CandleHistoryError("provider", "OKX 拒绝了 K 线请求");
  if (!Array.isArray(value.data)) {
    throw new CandleHistoryError("malformed-response", "OKX K 线响应格式无效");
  }
  return value.data.map((row) => {
    if (!Array.isArray(row) || row.length !== 9
      || typeof row[0] !== "string" || !/^\d+$/.test(row[0])
      || !Number.isSafeInteger(Number(row[0]))
      || !row.slice(1, 8).every((entry: unknown) => typeof entry === "string"
        && entry.trim() !== "" && Number.isFinite(Number(entry)) && Number(entry) >= 0)
      || (row[8] !== "0" && row[8] !== "1")) return null;
    return parseCandle(row[0], 1, row[1], row[2], row[3], row[4], row[5]);
  }).filter((candle): candle is Candle => candle !== null);
}

/** Strict five-field bid OHLC. The CFD endpoint supplies no traded volume. */
export function parseBitgetCandles(payload: unknown, interval: CandleInterval): Candle[] {
  const malformed = () => new CandleHistoryError("malformed-response", "Bitget 外汇 K 线响应格式无效");
  if (!payload || typeof payload !== "object") throw malformed();
  const value = payload as Record<string, unknown>;
  if (value.code === "429" || value.code === "25004") {
    throw new CandleHistoryError("http", "Bitget K 线请求过于频繁，请稍后重试", 429);
  }
  if (value.code !== "00000") throw new CandleHistoryError("provider", "Bitget 拒绝了 K 线请求");
  if (!Array.isArray(value.data) || value.data.length > BITGET_HISTORY_LIMIT) throw malformed();
  return value.data.map((row) => {
    if (!Array.isArray(row) || row.length !== 5 || typeof row[0] !== "string" || !/^\d+$/.test(row[0])
      || !row.slice(1).every((price: unknown) => typeof price === "string" && /^\d+(?:\.\d+)?$/.test(price))) {
      throw malformed();
    }
    const candle = parseCandle(row[0], 1, row[1], row[2], row[3], row[4], undefined);
    if (!candle || candle.openTime !== candleBucketStart(candle.openTime, interval)) throw malformed();
    return candle;
  });
}

export function normalizeCandles(
  source: CandleSource,
  payload: unknown,
  expectedSymbol: string,
  interval: CandleInterval,
  window: RequestWindow,
  limit: number,
): { candles: Candle[]; allRowsValid: boolean } {
  const rawLength = source === "bybit"
    ? (payload as { result?: { list?: unknown } } | null)?.result?.list
    : source === "okx" || source === "bitget" ? (payload as { data?: unknown } | null)?.data : payload;
  const rows = Array.isArray(rawLength) ? rawLength.length : 0;
  let parsed: Candle[];
  switch (source) {
    case "eastmoney": throw new Error("Eastmoney candles are parsed in Rust");
    case "coinbase": parsed = parseCoinbasePayload(payload); break;
    case "bybit": parsed = parseBybitPayload(payload, expectedSymbol); break;
    case "gate": parsed = parseGatePayload(payload); break;
    case "okx": parsed = parseOkxPayload(payload); break;
    case "bitget": parsed = parseBitgetCandles(payload, interval); break;
  }
  if (rows > 0 && parsed.length === 0) {
    throw new CandleHistoryError("malformed-response", "K 线响应中没有有效数据");
  }

  const seen = new Set<number>();
  const normalized: Candle[] = [];
  for (const candle of parsed) {
    if (
      candle.openTime < window.startAt
      || candle.openTime > window.endAt
      || seen.has(candle.openTime)
    ) continue;
    seen.add(candle.openTime);
    normalized.push(candle);
  }
  normalized.sort((left, right) => left.openTime - right.openTime);
  return { candles: normalized.slice(-limit), allRowsValid: parsed.length === rows };
}

/** Input is sorted and deduplicated. Coinbase omits trade-free source intervals. */
export function aggregateCandles(rows: readonly Candle[], interval: CandleInterval): Candle[] {
  const candles: Candle[] = [];
  for (const row of rows) {
    const openTime = candleBucketStart(row.openTime, interval);
    const last = candles.at(-1);
    if (last && last.openTime === openTime) {
      last.high = Math.max(last.high, row.high);
      last.low = Math.min(last.low, row.low);
      last.close = row.close;
      const volume = (last.volume ?? NaN) + (row.volume ?? NaN);
      if (Number.isFinite(volume)) last.volume = volume;
      else delete last.volume;
    } else {
      candles.push({ ...row, openTime });
    }
  }
  return candles;
}

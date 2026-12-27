import type { Product } from "../../src/product-model.js";
import { finiteNumber, positivePrice } from "./price-feed-values.js";

const DAY_MS = 86_400_000;

export function utcDayStart(timestampMs: number): number;
export function utcDayStart(timestampMs: unknown): number | null;
export function utcDayStart(timestampMs: unknown): number | null {
  const value = finiteNumber(timestampMs);
  return value === null ? null : Math.floor(value / DAY_MS) * DAY_MS;
}

export function calculateUtcChange(price: unknown, openPrice: unknown): number | null {
  const current = positivePrice(price);
  const open = positivePrice(openPrice);
  return current === null || open === null ? null : ((current / open) - 1) * 100;
}

export function parseCoinbaseUtcOpen(
  payload: unknown,
  dayStartMs: number,
  windowMs = DAY_MS,
): number | null {
  if (!Array.isArray(payload)) return null;
  const startSeconds = Math.floor(dayStartMs / 1_000);
  const endSeconds = Math.floor((dayStartMs + windowMs) / 1_000);
  const matching = payload
    .filter((candle) => (
      Array.isArray(candle)
      && finiteNumber(candle[0]) !== null
      && Number(candle[0]) >= startSeconds
      && Number(candle[0]) < endSeconds
      && positivePrice(candle[3]) !== null
    ))
    .sort((left, right) => Number(left[0]) - Number(right[0]));
  return matching.length > 0 ? positivePrice(matching[0][3]) : null;
}

export function parseBybitUtcOpen(payload: unknown, dayStartMs: number): number | null {
  const value = payload as Record<string, unknown> | null;
  const result = value && value.result as Record<string, unknown> | null;
  const candles = result && result.list;
  if (!value || value.retCode !== 0 || !Array.isArray(candles)) return null;
  for (const candle of candles) {
    if (
      Array.isArray(candle)
      && finiteNumber(candle[0]) === dayStartMs
      && positivePrice(candle[1]) !== null
    ) return positivePrice(candle[1]);
  }
  return null;
}

export function parseOkxUtcOpen(payload: unknown, dayStartMs: number): number | null {
  if (!payload || typeof payload !== "object") return null;
  const value = payload as Record<string, unknown>;
  if (value.code !== "0" || !Array.isArray(value.data)) return null;
  for (const candle of value.data) {
    if (Array.isArray(candle) && candle.length === 9 && finiteNumber(candle[0]) === dayStartMs
      && (candle[8] === "0" || candle[8] === "1") && positivePrice(candle[1]) !== null) {
      return positivePrice(candle[1]);
    }
  }
  return null;
}

export function parseGateUtcOpen(payload: unknown, dayStartMs: number): number | null {
  if (!Array.isArray(payload)) return null;
  const dayStartSeconds = Math.floor(dayStartMs / 1_000);
  for (const candle of payload) {
    if (
      candle
      && typeof candle === "object"
      && finiteNumber(candle.t) === dayStartSeconds
      && positivePrice(candle.o) !== null
    ) return positivePrice(candle.o);
  }
  return null;
}

export function parseBitstampUtcOpen(
  payload: unknown,
  dayStartMs: number,
  windowMs = DAY_MS,
): number | null {
  const value = payload as { data?: { ohlc?: unknown } } | null;
  const candles = value && value.data && value.data.ohlc;
  if (!Array.isArray(candles)) return null;
  const startSeconds = Math.floor(dayStartMs / 1_000);
  const endSeconds = Math.floor((dayStartMs + windowMs) / 1_000);
  const matching = candles
    .filter((candle) => (
      candle
      && typeof candle === "object"
      && finiteNumber(candle.timestamp) !== null
      && Number(candle.timestamp) >= startSeconds
      && Number(candle.timestamp) < endSeconds
      && positivePrice(candle.open) !== null
      && positivePrice(candle.volume) !== null
    ))
    .sort((left, right) => Number(left.timestamp) - Number(right.timestamp));
  return matching.length > 0 ? positivePrice(matching[0].open) : null;
}

function legacyKrakenUtcOpens(payload: unknown): Record<string, number | null> {
  const parsed: Record<string, number | null> = { BTC: null, ETH: null };
  const value = payload as Record<string, unknown> | null;
  if (
    !value
    || typeof value !== "object"
    || !Array.isArray(value.error)
    || value.error.length > 0
    || !value.result
    || typeof value.result !== "object"
  ) return parsed;

  for (const [key, entry] of Object.entries(value.result)) {
    if (!entry || typeof entry !== "object") continue;
    const result = entry as Record<string, unknown>;
    const normalized = key.toUpperCase().replace(/[^A-Z]/g, "");
    if (normalized.includes("ETH") && normalized.endsWith("USD")) {
      parsed.ETH = positivePrice(result.o);
    } else if (
      (normalized.includes("BTC") || normalized.includes("XBT"))
      && normalized.endsWith("USD")
    ) {
      parsed.BTC = positivePrice(result.o);
    }
  }
  return parsed;
}

export function parseKrakenUtcOpens(
  payload: unknown,
  products: ReadonlyMap<string, string> | readonly Product[] | null = null,
): Record<string, number | null> {
  if (!products) return legacyKrakenUtcOpens(payload);

  const targets = products instanceof Map
    ? products
    : new Map(
      (Array.isArray(products) ? products : [])
        .filter((product) => product && product.krakenSymbol)
        .map((product) => [product.krakenSymbol, product.id]),
    );
  const parsed: Record<string, number | null> = {};
  for (const asset of targets.values()) parsed[asset] = null;

  const value = payload as Record<string, unknown> | null;
  if (
    !value
    || typeof value !== "object"
    || !Array.isArray(value.error)
    || value.error.length > 0
    || !value.result
    || typeof value.result !== "object"
  ) return parsed;

  const normalizedTargets = new Map();
  for (const [symbol, asset] of targets.entries()) {
    normalizedTargets.set(String(symbol).toUpperCase(), asset);
  }
  for (const [key, entry] of Object.entries(value.result)) {
    if (!entry || typeof entry !== "object") continue;
    const asset = normalizedTargets.get(key.toUpperCase());
    if (!asset) continue;
    parsed[asset] = positivePrice((entry as Record<string, unknown>).o);
  }
  return parsed;
}

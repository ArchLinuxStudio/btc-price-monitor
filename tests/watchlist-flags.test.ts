import assert from "node:assert/strict";
import test from "node:test";
import { productKey } from "../src/watchlist.ts";
import {
  FLAG_COLORS,
  loadLastFlagColor,
  loadWatchlistFlags,
  saveLastFlagColor,
  saveWatchlistFlags,
  type FlagColor,
} from "../src/watchlist-flags.ts";

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => { values.set(key, value); },
  };
}

test("flags persist by listing across reloads and can be removed independently", () => {
  const storage = memoryStorage();
  const automatic = productKey({ id: "ETH-USD" });
  const kraken = productKey({ id: "ETH-USD", venue: "kraken" });
  const coinbase = productKey({ id: "ETH-USD", venue: "coinbase" });
  const flags = new Map<string, FlagColor>([[automatic, "red"], [kraken, "blue"], [coinbase, "green"]]);
  saveWatchlistFlags(flags, storage);
  const restored = loadWatchlistFlags(storage);
  assert.deepEqual(restored, flags);
  restored.delete(kraken);
  saveWatchlistFlags(restored, storage);
  assert.deepEqual(loadWatchlistFlags(storage), new Map([[automatic, "red"], [coinbase, "green"]]));
});

test("the last used color defaults to red and survives clearing all flags", () => {
  const storage = memoryStorage();
  assert.equal(loadLastFlagColor(storage), "red");
  for (const color of FLAG_COLORS) {
    saveLastFlagColor(color, storage);
    saveWatchlistFlags(new Map(), storage);
    assert.equal(loadLastFlagColor(storage), color);
    assert.equal(loadWatchlistFlags(storage).size, 0);
  }
});

test("unreadable preferences fall back and invalid colors leave valid flags intact", () => {
  for (const raw of [null, "", "[", "[]", "123", '"invalid"']) {
    const storage = { getItem: () => raw };
    assert.equal(loadLastFlagColor(storage), "red");
    assert.equal(loadWatchlistFlags(storage).size, 0);
  }
  const storage = { getItem: () => '{"ETH-USD":"red","BTC-USD":"invalid","":"blue","LTC-USD":null}' };
  assert.deepEqual(loadWatchlistFlags(storage), new Map([["ETH-USD", "red"]]));
});

test("blocked storage reads and writes do not interrupt session flagging", () => {
  const denied = () => { throw new Error("access denied"); };
  const storage = { getItem: denied, setItem: denied };
  assert.equal(loadLastFlagColor(storage), "red");
  assert.equal(loadWatchlistFlags(storage).size, 0);
  assert.doesNotThrow(() => saveLastFlagColor("blue", storage));
  assert.doesNotThrow(() => saveWatchlistFlags(new Map(), storage));
});

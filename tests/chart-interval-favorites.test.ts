import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { supportedCandleIntervals } from "../src/candle-intervals.ts";
import { createIntervalFavorites, showIntervalShortcuts } from "../src/chart-interval-favorites.ts";

function fixture() {
  const saved = new Map<string, string>();
  const storage = () => ({
    getItem: (key: string) => saved.get(key) ?? null,
    setItem: (key: string, raw: string) => { saved.set(key, raw); },
  });
  return { saved, storage, forIntervals: createIntervalFavorites(storage) };
}

const bitget = supportedCandleIntervals("bitget");
const okx = supportedCandleIntervals("okx");
const gate = supportedCandleIntervals("gate");
const coinbase = supportedCandleIntervals("coinbase");

test("quick intervals start with the five existing shortcuts and Bitget's supported set", () => {
  const html = readFileSync(new URL("../src/chart.html", import.meta.url), "utf8");
  const defaults = [...html.matchAll(/data-interval="([^"]+)"/g)].map(match => match[1]);
  assert.deepEqual(defaults, ["1m", "5m", "15m", "1h", "1d"]);
  const { forIntervals } = fixture();
  for (const choices of [coinbase, okx, gate, supportedCandleIntervals("bybit")]) {
    assert.deepEqual(forIntervals(choices).values, defaults);
  }
  assert.deepEqual(forIntervals(bitget).values, ["1m", "15m", "1h", "4h", "1d"]);
  assert.deepEqual(forIntervals([]).values, []);
});

test("five filled slots keep existing favorites and edits stay sorted without adding unsupported intervals", () => {
  const { saved, forIntervals } = fixture();
  const favorites = forIntervals(gate);
  favorites.toggle("8h");
  assert.equal(saved.size, 0);
  favorites.toggle("5m");
  favorites.toggle("3m");
  assert.deepEqual(favorites.values, ["1m", "15m", "1h", "1d"]);
  favorites.toggle("8h");
  assert.deepEqual(favorites.values, ["1m", "15m", "1h", "8h", "1d"]);
  assert.deepEqual(forIntervals(coinbase).values, ["1m", "5m", "15m", "1h", "1d"]);
  assert.deepEqual(forIntervals([...gate].reverse()).values, favorites.values);
});

test("an intentional empty set survives reopening, and restoring defaults only changes matching choices", () => {
  const { forIntervals, storage } = fixture();
  const favorites = forIntervals(okx);
  for (const value of favorites.values) favorites.toggle(value);
  forIntervals(bitget).toggle("15m");
  const reopened = createIntervalFavorites(storage);
  assert.deepEqual(reopened(okx).values, []);
  assert.deepEqual(reopened(supportedCandleIntervals("bybit")).values, []);
  reopened(okx).reset();
  assert.deepEqual(createIntervalFavorites(storage)(okx).values, ["1m", "5m", "15m", "1h", "1d"]);
  assert.deepEqual(reopened(bitget).values, ["1m", "1h", "4h", "1d"]);
});

test("invalid shortcut data falls back or keeps only distinct supported choices", () => {
  const read = (raw: string) => createIntervalFavorites(() => ({ getItem: () => raw, setItem() {} }));
  for (const bad of ["{", "true", "{}", '["5m","1w",null,12,"constructor"]']) {
    assert.deepEqual(read(bad)(bitget).values, ["1m", "15m", "1h", "4h", "1d"]);
  }
  assert.deepEqual(read('["1w","8h","1d","15m","8h",null]')(bitget).values, ["15m", "1d"]);
  assert.deepEqual(read('["1w","8h","1d","15m","1h","5m","4h"]')(gate).values, ["5m", "15m", "1h", "4h", "8h"]);
});

test("when storage is unavailable, session edits survive interval and source switches", () => {
  const forIntervals = createIntervalFavorites(() => { throw Error("blocked"); });
  forIntervals(coinbase).toggle("1m");
  forIntervals(gate).toggle("5m");
  assert.deepEqual(forIntervals(coinbase).values, ["5m", "15m", "1h", "1d"]);
  assert.deepEqual(forIntervals(gate).values, ["1m", "15m", "1h", "1d"]);
});

test("removing the selected shortcut keeps the period on the dropdown and clears stale buttons", () => {
  const { forIntervals } = fixture();
  function control(): HTMLButtonElement {
    const attributes = new Map<string, string>();
    return {
      dataset: {}, textContent: "",
      setAttribute: (name: string, value: string) => attributes.set(name, value),
      getAttribute: (name: string) => attributes.get(name),
      removeAttribute: (name: string) => attributes.delete(name),
    } as unknown as HTMLButtonElement;
  }
  const quick = Array.from({ length: 5 }, control);
  const current = control();
  const favorites = forIntervals(bitget);
  showIntervalShortcuts(quick, current, favorites, "4h");
  assert.equal(current.textContent, "");
  assert.equal(quick[3].getAttribute("aria-pressed"), "true");
  favorites.toggle("4h");
  showIntervalShortcuts(quick, current, favorites, "4h");
  assert.equal(current.textContent, "4h");
  assert.equal(quick[3].dataset.interval, "1d");
  assert.equal(quick[3].getAttribute("aria-pressed"), "false");
  assert.equal(quick[4].hidden, true);
  assert.equal(quick[4].disabled, true);
  assert.equal(quick[4].dataset.interval, undefined);
  showIntervalShortcuts(quick, current, forIntervals([]), "1d");
  assert.equal(current.textContent, "");
  assert.ok(quick.every(item => item.hidden && item.disabled));
  showIntervalShortcuts(quick, current, forIntervals(okx), "1d");
  assert.equal(quick[4].hidden, false);
  assert.equal(quick[4].getAttribute("aria-pressed"), "true");
});

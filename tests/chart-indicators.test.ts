import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  INDICATOR_KINDS, INDICATORS, defaultIndicator, indicatorCaption, parseIndicatorPreferences,
} from "../src/chart-indicator-model.ts";
import { IndicatorSeriesCache, indicatorLayout } from "../src/chart-indicator-series.ts";
import { ChartNavigation } from "../src/chart-navigation.ts";

function candle(openTime: number, close = openTime + 10) {
  return { openTime, open: close, high: close + 1, low: close - 1, close };
}

test("indicator preferences keep repeated studies and favorites and discard malformed rows independently", () => {
  const items = INDICATOR_KINDS.map((kind, i) => defaultIndicator(kind, String(i)));
  const ema = { ...defaultIndicator("EMA", "ema2"), source: "hlc3", params: [30], hidden: true, colors: ["#fedcab"], width: 3 };
  const malformed = [{ source: "toString" }, { params: [NaN] }, { params: [1.0001] }, { params: [5001] },
    { kind: "__proto__" }, { kind: "not-a-study" }, { colors: ["red"] }, { colors: [] }, { id: "\n" },
    { width: 7 }, { hidden: 1 }, { kind: "MACD", params: [26, 12, 9], colors: ["#123456", "#234567"] }];
  const prefs = parseIndicatorPreferences(JSON.stringify({
    items: [...items, null, ...malformed.map((row, i) => ({ ...ema, id: "bad" + i, ...row })), ema, items[0]],
    favorites: ["EMA", "bogus", "EMA", "RSI"],
  }));
  assert.deepEqual(prefs, { items: [...items, ema], favorites: ["EMA", "RSI"] });
  for (const raw of ["{", null, "3", "null", "{}"]) {
    assert.deepEqual(parseIndicatorPreferences(raw), { items: [], favorites: [] });
  }
});

test("Vegas preserves both tunnels, the optional filter and per-line colors alongside legacy settings", () => {
  const vegas = defaultIndicator("VEGAS", "i9");
  assert.deepEqual(vegas.params, [12, 144, 169, 576, 676]);
  assert.equal(indicatorCaption(vegas), "VEGAS 12 144/169 576/676");
  const changed = { ...vegas, params: [21, 120, 150, 500, 600], filterHidden: true, source: "hl2" as const,
    colors: ["#ffff00", "#0000ff", "#2222ff", "#cc00ff", "#ee00ff"] };
  assert.equal(indicatorCaption(changed), "VEGAS 120/150 500/600 hl2");
  const items = [defaultIndicator("EMA", "i1"), changed, defaultIndicator("OBV", "i10")];
  const favorites = ["RSI", "VEGAS", "KDJ"];
  const bad = [[144, 169, 576, 676], [-1, 144, 169, 576, 676], [12, 0, 169, 576, 676],
    [12, 144, 144, 576, 676], [12, 144, 169, 676, 676], [12, 144, 169, 576, 676.5]];
  const parsed = parseIndicatorPreferences(JSON.stringify({ favorites,
    items: [...items, ...bad.map((params, i) => ({ ...vegas, id: "bad" + i, params }))] }));
  assert.deepEqual(parsed, { items, favorites });
  assert.equal(indicatorCaption(items[2]), "OBV");
  assert.equal(defaultIndicator("CCI", "c").source, "hlc3");
});

test("price overlays use separate instances and chart resizing never pushes a pane through the time axis", () => {
  const all = [...INDICATOR_KINDS, ...INDICATOR_KINDS].map((k, i) => defaultIndicator(k, String(i)));
  const series = new IndicatorSeriesCache().read([candle(1)], all);
  const panesOnly = all.filter(item => INDICATORS[item.kind].pane);
  const resized = panesOnly.at(-2)!.id;
  const small = indicatorLayout(series, 290, new Map([[resized, 250]]));
  assert.deepEqual(small.overlays.map(s => s.item.kind),
    Array(2).fill(["VEGAS", "SMA", "EMA", "WMA", "VWMA", "BB", "DC", "KC"]).flat());
  assert.equal(small.panes.length, 3);
  assert.deepEqual(small.panes.map(p => p.series.item), panesOnly.slice(-3));
  assert.ok(small.paneHeight <= 174);
  for (const height of [290, 456.5, 900, 1300]) {
    const { panes, paneHeight } = indicatorLayout(series, height, new Map([[resized, 280]]));
    let y = height - paneHeight;
    for (const pane of panes) {
      assert.equal(pane.top, y);
      assert.ok(pane.height >= 58);
      y += pane.height;
    }
    assert.equal(y, height);
  }
  assert.equal(indicatorLayout(small.overlays, 670, new Map()).paneHeight, 0);
});

test("live updates invalidate the earliest repaired bar even across several changes in one frame", () => {
  const cache = new IndicatorSeriesCache();
  const items = [defaultIndicator("EMA", "one"), { ...defaultIndicator("EMA", "two"), params: [2] }];
  const nav = new ChartNavigation({ candles: Array.from({ length: 60 }, (_, i) => candle(i + 1)), nextBefore: 0 }, {
    loadPage: async () => assert.fail(), onChange: (_, from) => { if (from !== undefined) cache.invalidate(from); },
  });
  const first = cache.read(nav.candles, items);
  nav.pan(-10);
  assert.strictEqual(first[0].values, cache.read(nav.candles, items)[0].values);
  nav.mergeRecentCandles([candle(32, 90), candle(60, 101)]);
  nav.mergeRecentCandles([candle(61, 123)]);
  assert.deepEqual(cache.read(nav.candles, items), new IndicatorSeriesCache().read(nav.candles, items));
  const replacement = nav.candles.map(c => candle(c.openTime, 45));
  assert.equal(cache.read(replacement, items)[0].values[0].at(-1), 45);
  assert.equal(cache.read(replacement, [{ ...items[0], hidden: true }]).length, 0);
  assert.equal(cache.read(replacement, items)[1].values[0].at(-1), 45);
});

test("the indicator picker is local, keyboard reachable and shipped with both style sheets", () => {
  const read = (file: string) => readFileSync(new URL("../" + file, import.meta.url), "utf8");
  const html = read("src/chart.html");
  const build = read("scripts/frontend.ts");
  assert.match(html, /id="show-indicators"[^>]*aria-haspopup="dialog"[^>]*aria-keyshortcuts="\/"/);
  for (const style of ["chart-indicators.css", "chart-indicator-dialog.css"]) {
    assert.ok(html.includes(style) && build.includes(style));
  }
  const scripts = ["chart-indicator-dialog", "chart-indicators", "chart-indicator-calc"].map(f => read("src/" + f + ".ts")).join("");
  assert.doesNotMatch(scripts, /fetch\(|new WebSocket|\.innerHTML\s*=|\.title\s*=|setAttribute\("title"/);
});

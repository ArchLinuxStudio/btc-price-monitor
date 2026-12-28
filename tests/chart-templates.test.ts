import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { activeBarClose, remainingBarTime } from "../src/chart-countdown.ts";
import { defaultIndicator } from "../src/chart-indicator-model.ts";
import { createTemplateLibrary, parseTemplates, PRESETS, TEMPLATE_KEY, templateName } from "../src/chart-indicator-templates.ts";

test("countdown uses the observed open, never rolls past a missing bucket or rounds down to zero", () => {
  const start = Date.UTC(2026, 11, 28);
  assert.equal(activeBarClose(start, "1m", start + 59999), start + 60000);
  assert.equal(activeBarClose(start, "1m", start - 1), null);
  assert.equal(activeBarClose(start, "1m", start + 60000), null);
  assert.equal(activeBarClose(start, "1d", start + 3600000), start + 86400000);
  assert.equal(activeBarClose(start, "1w", start), start + 604800000);
  for (const [ms, expected] of [[0, ""], [-1000, ""], [1, "00:01"], [60_000, "01:00"],
    [3_600_000, "01:00:00"], [3_601_000, "01:00:01"], [604_800_000, "7天 00:00"]] as const) {
    assert.equal(remainingBarTime(start + ms, start), expected);
  }
});

test("preset studies round trip individually including distinct periods and colors for multiple EMAs", () => {
  assert.deepEqual(parseTemplates(JSON.stringify(PRESETS)), PRESETS);
  assert.deepEqual(PRESETS[0].items.map(item => item.kind), ["VEGAS", "KDJ", "STOCHRSI"]);
  const averages = PRESETS[1].items;
  assert.deepEqual(averages.map(i => i.params[0]), [20, 50, 200]);
  assert.equal(new Set(averages.map(i => i.colors[0])).size, 3);
});

test("corrupt templates are ignored as units and cannot replace an unrelated valid setup", () => {
  const good = { name: "趋势", items: [{ ...defaultIndicator("VEGAS", "v"), filterHidden: true }] };
  assert.equal(templateName("  日线  "), "日线");
  for (const invalid of [" ", "\n", "test\u0000", "x".repeat(41), null, 3]) assert.equal(templateName(invalid), "");
  assert.deepEqual(parseTemplates("{broken"), []);
  assert.deepEqual(parseTemplates(JSON.stringify([null, {}, good, good, { name: "空", items: [] },
    { name: "重复", items: [...good.items, ...good.items] }, { name: "缺少参数", items: [...good.items, { id: "x" }] }])), [good]);
});

test("template edits survive reload, forbid accidental overwrite and preserve the last save on a storage failure", t => {
  const old = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  let raw: string | null = null, fail = false;
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem(key: string) { assert.equal(key, TEMPLATE_KEY); return raw; },
    setItem(key: string, value: string) { assert.equal(key, TEMPLATE_KEY); if (fail) throw Error(); raw = value; },
  } });
  t.after(() => {
    if (old) Object.defineProperty(globalThis, "localStorage", old);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });
  const library = createTemplateLibrary();
  const items = [{ ...defaultIndicator("EMA", "a"), hidden: true }, defaultIndicator("RSI", "b")];
  assert.ok(library.save(" 短线 ", items));
  items.pop();
  assert.equal(library.saved[0].items.length, 2);
  assert.equal(library.save("短线", items), false);
  assert.ok(library.save("日线", items, library.saved[0]));
  const restored = createTemplateLibrary();
  assert.deepEqual(restored.saved, [{ name: "日线", items }]);
  fail = true;
  assert.equal(restored.remove(restored.saved[0]), false);
  assert.equal(restored.saved.length, 1);
  fail = false;
  assert.ok(restored.remove(restored.saved[0]));
  assert.equal(createTemplateLibrary().saved.length, 0);
});

test("template, countdown and range controls ship without native hover titles or remote data", () => {
  const read = (file: string) => readFileSync(new URL("../" + file, import.meta.url), "utf8");
  const html = read("src/chart.html");
  for (const name of ["show-indicator-templates", "toggle-countdown", "toggle-range-marks"]) {
    assert.ok(html.includes('id="' + name + '"'));
  }
  assert.ok(html.includes("chart-templates.css") && read("scripts/frontend.ts").includes("chart-templates.css"));
  for (const module of ["chart-template-panel", "chart-indicator-templates", "chart-countdown", "chart-sidebar-studies"]) {
    assert.doesNotMatch(read("src/" + module + ".ts"), /fetch\(|new WebSocket|\.innerHTML\s*=|\.title\s*=|setAttribute\("title"/);
  }
});

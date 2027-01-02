import assert from "node:assert/strict";
import test from "node:test";
import {
  appearanceColors, candleSchemes, defaultAppearance, paperSchemes, parseAppearance, parseAppearanceBook,
} from "../src/chart-appearance-model.ts";

test("the default dark pane and grid match the reference and preserve the light palette", () => {
  const dark = appearanceColors("dark", defaultAppearance);
  const light = appearanceColors("light", defaultAppearance);
  assert.equal(dark["--pane"], "#0f0f0f");
  assert.equal(dark["--legend-bg"], "rgb(15 15 15 / 50%)");
  assert.equal(dark["--chart-grid"], "#ffffff0e");
  const alpha = parseInt(dark["--chart-grid"].slice(-2), 16) / 255;
  const stroke = (background: number) => Math.round(background * (1 - alpha) + 255 * alpha);
  assert.equal(stroke(0x0f), 0x1c);
  assert.equal(stroke(stroke(0x0f)), 0x28);
  assert.equal(dark["--chart-up"], "#089981");
  assert.equal(dark["--volume-down"], "#ef5350");
  assert.equal(light["--pane"], "#ffffff");
  assert.equal(light["--chart-grid"], "#cdd1da");
  assert.equal(light["--value-down"], "#ce233b");
  assert.equal(light["--tag-up"], "#087f6d");
  assert.equal(light["--volume-value-up"], light["--value-up"]);
});

test("dark grids use solid lines without changing inspection guides or light grids", () => {
  const dark = parseAppearance();
  assert.equal(dark.gridStyle, "solid");
  assert.equal(dark.priceStyle, "dotted");
  assert.equal(dark.crosshairStyle, "dashed");
  assert.equal(parseAppearance(null, "light").gridStyle, "dotted");
  assert.equal(parseAppearance('{"gridStyle":"dotted"}').gridStyle, "dotted");
});

test("only the legacy active dark grid takes the new default, preserving templates and later choices", () => {
  const active = { ...defaultAppearance, gridStyle: "dotted", gridStrength: 120, volumeOpacity: 65 };
  const legacy = { active, templates: [{ name: "点线", settings: active }] };
  const book = parseAppearanceBook(JSON.stringify(legacy));
  assert.deepEqual(book.active, { ...active, gridStyle: "solid" });
  assert.deepEqual(book.templates, legacy.templates);
  assert.deepEqual(parseAppearanceBook(JSON.stringify(legacy), "light"), legacy);
  assert.deepEqual(parseAppearanceBook(JSON.stringify({ ...legacy, gridDefault: "solid" })), legacy);
  assert.equal(parseAppearanceBook('{"active":{"gridStyle":"dashed"}}').active.gridStyle, "dashed");
});

test("appearance validation rejects stored CSS, malformed values and unsafe ranges independently", () => {
  for (const raw of ["{}", "null", "[1]", "", undefined, "bad", '{"wick":"none","priceStyle":"off"}']) {
    assert.deepEqual(parseAppearance(raw), defaultAppearance);
  }
  const parsed = parseAppearance(JSON.stringify({
    scheme: "url(example)", paper: "__proto__", previous: "false", wick: "neutral", border: true,
    gridStrength: -1, volumeOpacity: 0, gridStyle: "dashed", priceStyle: "hidden", anything: "x",
  }));
  assert.deepEqual(parsed, { ...defaultAppearance, wick: "neutral", border: true, gridStyle: "dashed", priceStyle: "hidden" });
  assert.equal(parseAppearance('{"gridStrength":180,"volumeOpacity":5}').volumeOpacity, 5);
  assert.equal(parseAppearance('{"gridStrength":181,"volumeOpacity":101}').gridStrength, 100);
});

test("a named template stores its own settings, rejecting duplicate and invalid records", () => {
  const active = { ...defaultAppearance, paper: "blue", scheme: "ocean", previous: true };
  const sample = { name: " 夜间 ", settings: active };
  const book = parseAppearanceBook(JSON.stringify({ active, templates: [null, sample, sample, {},
    { name: "x".repeat(25), settings: {} }, { name: "  ", settings: {} }, { name: "第二个", settings: { wick: "hidden" } }] }));
  assert.deepEqual(book.active, active);
  assert.deepEqual(book.templates.map(item => item.name), ["夜间", "第二个"]);
  assert.deepEqual(book.templates[1].settings, { ...defaultAppearance, wick: "hidden" });
  book.active.previous = false;
  assert.equal(book.templates[0].settings.previous, true);
  assert.deepEqual(parseAppearanceBook("not-json"), { active: defaultAppearance, templates: [] });
});

test("each preset keeps the toolbars independent and swaps direction for candles, values, tags and volume", () => {
  for (const theme of ["light", "dark"] as const) {
    const normal = appearanceColors(theme, defaultAppearance);
    const reverse = appearanceColors(theme, { ...defaultAppearance, scheme: "reverse" });
    for (const group of ["--chart-", "--volume-", "--volume-value-", "--value-", "--tag-"]) {
      assert.equal(normal[group + "up"], reverse[group + "down"]);
      assert.equal(normal[group + "down"], reverse[group + "up"]);
    }
    for (const scheme of candleSchemes) for (const paper of paperSchemes) {
      const colors = appearanceColors(theme, { ...defaultAppearance, scheme, paper, gridStrength: 20 });
      assert.ok(!("--chrome" in colors));
      assert.notEqual(colors["--chart-up"], colors["--chart-down"]);
      assert.notEqual(colors["--chart-grid"], colors["--pane"]);
      assert.notEqual(colors["--chart-grid"], appearanceColors(theme, {
        ...defaultAppearance, scheme, paper, gridStrength: 180,
      })["--chart-grid"]);
    }
  }
});

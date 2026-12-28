import assert from "node:assert/strict";
import test from "node:test";
import {
  CANDLE_INTERVALS, candleIntervalDurationMs, chartIntervalLabel, supportedCandleIntervals,
} from "../src/candle-intervals.ts";
import { isIntervalStarter, resolveQuickInterval } from "../src/chart-quick-interval.ts";

test("quick interval aliases are checked against the current source, including numeric minutes", () => {
  for (const source of ["coinbase", "okx", "gate", "bybit", "bitget"] as const) {
    const choices = supportedCandleIntervals(source);
    for (const { value } of CANDLE_INTERVALS) {
      const expected = choices.some(option => option.value === value) ? value : null;
      const minutes = String(candleIntervalDurationMs(value) / 60_000);
      for (const input of [value, minutes, minutes + "m"]) {
        const result = resolveQuickInterval(input, choices);
        assert.equal(result.value, expected, source + " " + input);
        assert.equal(result.preview, expected ? chartIntervalLabel(expected) : "当前数据源不支持该周期");
      }
    }
  }
  assert.equal(resolveQuickInterval("60", []).value, null);
  assert.equal(resolveQuickInterval("240", [{ value: "1h", label: "1小时" }]).value, null);
});

test("quick interval handles hour, day and week shortcuts and Chinese fullwidth input", () => {
  const okx = supportedCandleIntervals("okx");
  for (const [input, expected] of Object.entries({
    "４Ｈ": "4h", " １５ ": "15m", "240": "4h", "60": "1h", "4H": "4h",
    D: "1d", d: "1d", "1D": "1d", W: "1w", w: "1w", "1W": "1w",
  })) {
    assert.equal(resolveQuickInterval(input, okx).value, expected, input);
  }
  assert.equal(resolveQuickInterval("W", supportedCandleIntervals("bitget")).value, null);
  assert.equal(resolveQuickInterval("8H", okx).value, null);
  assert.equal(resolveQuickInterval("8H", supportedCandleIntervals("gate")).value, "8h");
});

test("quick interval rejects malformed, monthly and unsupported input instead of rounding or falling back", () => {
  const choices = supportedCandleIntervals("okx");
  for (const input of ["", " ", "0", "015", "0D", "15.0", "-1", "1M", "M", "m", "15 m", "H",
    "d1", "1e0", "0xF", "99", "25m", "15s", "2W", "1234567890"]) {
    const result = resolveQuickInterval(input, choices);
    assert.equal(result.value, null, input);
    assert.ok(result.preview);
  }
});

test("only unmodified initial digits 1–9, D and W trigger entry, preserving 0 for reset and IME", () => {
  const basic = {
    key: "1", keyCode: 49, defaultPrevented: false, isComposing: false, repeat: false,
    ctrlKey: false, altKey: false, metaKey: false, shiftKey: false,
  };
  for (const key of "123456789dDwW") assert.equal(isIntervalStarter({ ...basic, key }), true);
  for (const key of ["0", "h", "m", "F1", "Enter", "ArrowRight", "Process"]) {
    assert.equal(isIntervalStarter({ ...basic, key }), false);
  }
  for (const key of ["ctrlKey", "altKey", "metaKey", "shiftKey", "defaultPrevented", "repeat", "isComposing"]) {
    assert.equal(isIntervalStarter({ ...basic, [key]: true }), false);
  }
  assert.equal(isIntervalStarter({ ...basic, keyCode: 229 }), false);
});

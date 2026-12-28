import assert from "node:assert/strict";
import test from "node:test";
import { chartWallClock } from "../src/chart-jump.ts";
import { findCandleAt } from "../src/chart-navigation.ts";
import { CHART_TIME_ZONES } from "../src/chart-timezone.ts";

const minute = 60_000;
const bars = [0, 1, 5, 8, 9].map(offset => ({
  openTime: offset * minute, open: 3, high: 4, low: 2, close: 3,
}));

test("go-to chooses the containing candle and the closest real open in a gap, preferring earlier ties", () => {
  assert.equal(findCandleAt([], 0, "1m"), -1);
  assert.equal(findCandleAt(bars, NaN, "1m"), -1);
  assert.equal(findCandleAt(bars, -1, "1m"), 0);
  assert.equal(findCandleAt(bars, 1 * minute - 1, "1m"), 0);
  assert.equal(findCandleAt(bars, 1 * minute, "1m"), 1);
  assert.equal(findCandleAt(bars, 3 * minute, "1m"), 1);
  assert.equal(findCandleAt(bars, 3 * minute + 1, "1m"), 2);
  assert.equal(findCandleAt(bars, 7 * minute + 1, "3m"), 2);
  assert.equal(findCandleAt(bars, 7 * minute + 1, "1m"), 3);
  assert.equal(findCandleAt(bars, 10 * minute, "1m"), 4);
});

test("go-to resolves every supported chart zone without relying on the host zone", () => {
  const epoch = Date.UTC(2026, 11, 31, 22, 45);
  for (const { id } of CHART_TIME_ZONES) {
    const clock = chartWallClock(id);
    const { date, time } = clock.fields(epoch);
    assert.deepEqual(clock.instants(date, time), [epoch], id);
  }
  assert.deepEqual(chartWallClock("Asia/Kathmandu").fields(epoch), { date: "2027-01-01", time: "04:30" });
  assert.deepEqual(chartWallClock("Etc/GMT-8").fields(epoch), { date: "2027-01-01", time: "06:45" });
  assert.deepEqual(chartWallClock("Unknown").instants("2026-05-02", "08:00"), [Date.UTC(2026, 4, 2)]);
});

test("DST gaps stay unavailable, repeated local minutes distinguish both real opens", () => {
  const ny = chartWallClock("America/New_York");
  assert.deepEqual(ny.instants("2026-03-08", "02:30"), []);
  assert.deepEqual(ny.instants("2026-11-01", "01:30"), [Date.UTC(2026, 10, 1, 5, 30), Date.UTC(2026, 10, 1, 6, 30)]);
  assert.deepEqual(ny.fields(Date.UTC(2026, 2, 9, 12), 7), { date: "2026-03-02", time: "08:00" });
  assert.deepEqual(ny.instants("2026-03-02", "08:00"), [Date.UTC(2026, 2, 2, 13)]);
  const sydney = chartWallClock("Australia/Sydney");
  assert.deepEqual(sydney.instants("2026-10-04", "02:30"), []);
  assert.deepEqual(sydney.instants("2026-04-05", "02:15"), [Date.UTC(2026, 3, 4, 15, 15), Date.UTC(2026, 3, 4, 16, 15)]);
});

test("invalid calendar dates and malformed wall times do not silently roll into another day", () => {
  const clock = chartWallClock("UTC");
  assert.deepEqual(clock.instants("2024-02-29", "00:00"), [Date.UTC(2024, 1, 29)]);
  for (const date of ["", "2026-02-29", "2026-04-31", "2026-01-00", "2026-05-4", "2026-13-01"]) {
    assert.deepEqual(clock.instants(date, "12:00"), []);
  }
  for (const time of ["", "00", "8:15", "12:60", "24:00", "08:10Z"]) {
    assert.deepEqual(clock.instants("2026-01-02", time), []);
  }
});

import test from "node:test";
import assert from "node:assert/strict";

import { layoutChartTimeAxis } from "../src/chart-time-axis.ts";
import {
  CHART_TIME_ZONES, createChartTimeFormatter, DEFAULT_CHART_TIME_ZONE, resolveChartTimeZone,
} from "../src/chart-timezone.ts";

const plot = { left: 16, width: 1_200 };
const measureDate = (): number => 100;

const hour = 3_600_000;
const firstOpen = Date.UTC(2026, 0, 1);
const utc = createChartTimeFormatter("UTC");

function hourlyLayout(viewport: { start: number; count: number }, total: number,
  bounds: typeof plot, measure: (label: string, major: boolean) => number, marker: number | null) {
  return layoutChartTimeAxis(viewport, total, bounds, (index, previous) => {
    const time = firstOpen + index * hour;
    return utc.tickMark(time, previous >= 0 ? firstOpen + previous * hour : null, false);
  }, measure, marker);
}

test("chart dates and the clock cross midnight together in the default fixed UTC+8 zone", () => {
  const epoch = Date.parse("2026-12-31T16:00:01.500Z");
  const format = createChartTimeFormatter(DEFAULT_CHART_TIME_ZONE);
  assert.equal(format.axis(epoch, false), "01-01 00:00");
  assert.equal(format.axis(epoch, true), "27-01-01");
  assert.equal(format.tickMark(epoch, epoch - 60_000, false).label, "2027");
  assert.equal(format.tickMark(epoch, null, false).label, "2027");
  assert.equal(format.tickMark(epoch + 60_000, epoch, false).label, "00:01");
  assert.equal(format.detail(epoch), "2027-01-01 00:00 UTC+8");
  assert.equal(format.clock(epoch), "00:00:01");
  assert.equal(format.offset(epoch), "UTC+8");
  assert.equal(format.offset(Date.UTC(1990, 6, 1)), "UTC+8");
  assert.equal(createChartTimeFormatter("UTC").detail(epoch), "2026-12-31 16:00 UTC+0");
});

test("detail and offset distinguish repeated local times and respect fractional offsets", () => {
  const ny = createChartTimeFormatter("America/New_York");
  assert.equal(ny.detail(Date.parse("2026-11-01T05:30:00Z")), "2026-11-01 01:30 UTC-4");
  assert.equal(ny.detail(Date.parse("2026-11-01T06:30:00Z")), "2026-11-01 01:30 UTC-5");
  const nepal = createChartTimeFormatter("Asia/Kathmandu");
  assert.equal(nepal.detail(Date.parse("2026-11-01T20:00:00Z")), "2026-11-02 01:45 UTC+5:45");
});

test("all offered zones format valid times and unknown settings restore the default", () => {
  for (const invalid of [null, "", "Invalid/Zone", "__proto__"]) {
    assert.equal(resolveChartTimeZone(invalid), DEFAULT_CHART_TIME_ZONE);
  }
  const ids = CHART_TIME_ZONES.map(({ id }) => id);
  assert.equal(new Set(ids).size, ids.length);
  for (const { id, label } of CHART_TIME_ZONES) {
    assert.equal(resolveChartTimeZone(id), id);
    const offset = createChartTimeFormatter(id).offset(Date.UTC(2026, 6, 1));
    if (label.startsWith("UTC")) assert.equal(offset, label);
    else assert.match(offset, /^UTC[+-]\d+(?::\d{2})?$/);
  }
});

test("an hourly chart keeps half-day grids on local noon and midnight through fractional pans", () => {
  const chart = (start: number) => hourlyLayout({ start, count: 160 }, 480, { left: 0, width: 960 }, () => 32, null);
  const first = chart(48);
  const panned = chart(49.75);
  const interior = (ticks: typeof first.ticks) => ticks.filter(tick => tick.index > 60 && tick.index < 196);
  assert.deepEqual(interior(first.ticks).map(tick => tick.index), interior(panned.ticks).map(tick => tick.index));
  for (const tick of interior(first.ticks)) {
    assert.equal(tick.index % 12, 0);
    assert.equal(tick.label, tick.index % 24 === 0 ? String(1 + tick.index / 24) : "12:00");
    assert.equal(tick.major, tick.index % 24 === 0);
  }
  assert.equal(first.ticks[3].x - first.ticks[2].x, 72);
});

test("sparse candles mark actual session opens at local month and year changes", () => {
  const shanghai = createChartTimeFormatter("Asia/Shanghai");
  const times = ["2026-11-27T07:00Z", "2026-12-01T01:00Z", "2026-12-31T07:00Z", "2027-01-04T01:00Z"].map(Date.parse);
  const marks = times.map((time, index) => shanghai.tickMark(time, times[index - 1] ?? null, false));
  assert.deepEqual(marks.map(mark => mark.label), ["15:00", "12月", "31", "2027"]);
  assert.ok(marks[3].weight > marks[1].weight && marks[1].weight > marks[2].weight);
  const axis = layoutChartTimeAxis({ start: 0, count: 4 }, times.length, plot, index => marks[index], () => 32, null);
  assert.deepEqual(axis.ticks.map(tick => tick.index), [0, 1, 2, 3]);
  const shiftedOpen = shanghai.tickMark(times[1], null, false);
  assert.equal(shiftedOpen.label, "09:00", "history prepend and truncation invalidate a changed predecessor");
});

test("a second pass over ten thousand visible candles reuses every time mark", () => {
  const formatter = createChartTimeFormatter("UTC");
  const candles = Array.from({ length: 10_000 }, (_, index) => ({ openTime: firstOpen + index * hour }));
  const markAt = (index: number) => formatter.tickMark(candles[index], candles[index - 1]?.openTime ?? null, false);
  const firstPass = candles.map((_, index) => markAt(index));
  for (let index = 0; index < candles.length; index++) {
    assert.strictEqual(markAt(index), firstPass[index]);
  }
});

test("cached marks follow history prepends, interval changes and the active timezone", () => {
  const formatter = createChartTimeFormatter("UTC");
  const candle = { openTime: Date.UTC(2026, 0, 2, 9, 30) };
  const intraday = formatter.tickMark(candle, null, false);
  assert.equal(intraday.label, "09:30");
  assert.equal(formatter.tickMark(candle, candle.openTime - 12 * hour, false).label, "2");
  assert.equal(formatter.tickMark(candle, null, false).label, "09:30");
  assert.equal(formatter.tickMark(candle, null, true).label, "2");
  assert.deepEqual(formatter.tickMark(candle, null, false), intraday);
  const otherZone = createChartTimeFormatter(DEFAULT_CHART_TIME_ZONE);
  assert.equal(otherZone.tickMark(candle, null, false).label, "17:30");
  assert.equal(formatter.tickMark(candle, null, false).label, "09:30");
});

test("an unconfirmed loaded edge gets an ordinary date instead of an origin flag", () => {
  const layout = hourlyLayout({ start: -119, count: 120 }, 240, plot, measureDate, null);
  assert.deepEqual(layout, {
    ticks: [{ index: 0, x: 1_166, width: 100, label: "2026", major: true }],
    startMarker: null,
  });
  const pageEdge = hourlyLayout({ start: 0, count: 120 }, 240, plot, measureDate, null);
  assert.equal(pageEdge.startMarker, null);
  assert.equal(pageEdge.ticks[0]?.index, 0);
});

test("latest-only pan keeps the latest real date and extends the time axis through the right margin", () => {
  const layout = hourlyLayout({ start: 239, count: 120 }, 240, plot, measureDate, 220);
  assert.equal(layout.startMarker, null);
  assert.deepEqual(layout.ticks[0], { index: 239, x: 66, width: 100, label: "23:00", major: false });
  assert.ok(layout.ticks.some(tick => tick.index === 264 && tick.label === "12" && tick.major));
  assert.ok(layout.ticks.at(-1)!.x > plot.left + plot.width * 0.8);
  for (let i = 1; i < layout.ticks.length; i++) {
    assert.ok(layout.ticks[i].x - layout.ticks[i - 1].x >= 112);
    assert.ok(layout.ticks[i].x + 50 <= plot.left + plot.width);
  }
});

test("oldest-only pan anchors the start marker to its candle at the right edge", () => {
  const layout = hourlyLayout({ start: -119, count: 120 }, 240, plot, measureDate, 220);
  assert.deepEqual(layout, {
    ticks: [],
    startMarker: { x: 1_211, left: 996, width: 220 },
  });
});

test("centers exactly on either plot edge still have an axis annotation", () => {
  assert.deepEqual(
    hourlyLayout({ start: 239.5, count: 120 }, 240, plot, measureDate, 220).ticks[0],
    { index: 239, x: 66, width: 100, label: "23:00", major: false },
  );
  assert.deepEqual(
    hourlyLayout({ start: -119.5, count: 120 }, 240, plot, measureDate, 220),
    { ticks: [], startMarker: { x: 1_216, left: 996, width: 220 } },
  );
});

test("only the right margin receives dates, at the same spacing as observed candles", () => {
  const older = hourlyLayout({ start: -60, count: 120 }, 240, plot, measureDate, 220);
  assert.deepEqual(older.startMarker, { x: 621, left: 511, width: 220 });
  assert.ok(older.ticks.length >= 2);
  assert.ok(older.ticks.every((tick) => tick.index >= 0 && tick.index < 60));

  const newer = hourlyLayout({ start: 180, count: 120 }, 240, plot, measureDate, 220);
  assert.equal(newer.startMarker, null);
  assert.ok(newer.ticks.length >= 2);
  assert.ok(newer.ticks.some(tick => tick.index >= 240 && tick.x > 611));
  assert.ok(newer.ticks.every(tick => tick.index >= 180 && tick.index <= 299));
  const observed = hourlyLayout({ start: 180, count: 120 }, 300, plot, measureDate, 220);
  assert.deepEqual(newer.ticks, observed.ticks);
});

test("a projected year boundary keeps its label when it competes with an ordinary observed date", () => {
  const day = 24 * hour;
  const start = Date.UTC(2026, 11, 27) - 119 * day;
  const layout = (total: number) => layoutChartTimeAxis({ start: 0, count: 135 }, total, plot,
    (index, previous) => utc.tickMark(start + index * day, previous < 0 ? null : start + previous * day, true),
    () => 32, null);
  const projected = layout(120);
  assert.ok(projected.ticks.some(tick => tick.index === 124 && tick.label === "2027"));
  assert.deepEqual(projected.ticks, layout(135).ticks);
});

test("dense projected dates bound formatting work by plot width and keep calendar transitions", () => {
  const total = 100_000;
  let calls = 0;
  const layout = layoutChartTimeAxis({ start: total - 1, count: total }, total, { left: 0, width: 500 },
    (index, previous) => {
      calls++;
      return utc.tickMark(firstOpen + index * hour, firstOpen + previous * hour, false);
    }, () => 30, null);
  assert.ok(calls <= 501);
  assert.ok(layout.ticks.some(tick => /^20\d\d$/.test(tick.label)));
});

test("fractional pan excludes dates whose candle centers are clipped", () => {
  const layout = hourlyLayout({ start: 10.75, count: 12.5 }, 100, plot, measureDate, 220);
  assert.ok(layout.ticks.length >= 4);
  assert.ok(layout.ticks.every(tick => tick.index >= 11 && tick.index <= 22));
  assert.equal(layout.startMarker, null);
  for (const tick of layout.ticks) {
    const center = plot.left + (tick.index + 0.5 - 10.75) * plot.width / 12.5;
    assert.ok(Math.abs(tick.x - center) < 1e-9);
  }
});

test("compact layout prioritizes the marker and prevents overlapping date labels", () => {
  const compactPlot = { left: 10, width: 300 };
  const layout = hourlyLayout({ start: 0, count: 120 }, 240, compactPlot, measureDate, 150);
  assert.deepEqual(layout.startMarker, { x: 11.25, left: 10, width: 150 });
  assert.equal(layout.ticks.length, 1);
  assert.ok(layout.ticks[0].index >= 85);
  assert.ok((layout.ticks[0]?.x ?? 0) - 50 >= 172);

  const dates = hourlyLayout({ start: 120, count: 120 }, 240, compactPlot, measureDate, 150);
  assert.ok(dates.ticks.length > 0 && dates.ticks.length <= 3);
  for (let index = 1; index < dates.ticks.length; index += 1) {
    assert.ok(dates.ticks[index]!.x - dates.ticks[index - 1]!.x >= 112);
  }
});

test("date density grows with real plot width and falls for longer labels", () => {
  const countTicks = (width: number, labelWidth: number, start = 0) =>
    hourlyLayout({ start, count: 120 }, 240, { left: 12, width }, () => labelWidth, null).ticks.length;
  assert.ok(countTicks(1200, 70) > countTicks(600, 70));
  assert.ok(countTicks(1200, 140) < countTicks(1200, 70));
  assert.ok(countTicks(1200, 70, -60) <= countTicks(600, 70));
});

test("ultrawide tick layout bounds measurement work and checks each actual label", () => {
  let measurements = 0;
  const layout = hourlyLayout({ start: 0, count: 4800 }, 4800, { left: 0, width: 7680 },
    (label) => {
      measurements += 1;
      return label.endsWith("月") ? 240 : 70;
    }, null);
  assert.ok(layout.ticks.length > 16);
  assert.ok(measurements <= 75, "repeat calendar labels reuse their measured width");
  for (let i = 1; i < layout.ticks.length; i += 1) {
    const left = layout.ticks[i - 1];
    const right = layout.ticks[i];
    assert.ok(left.x + left.width / 2 + 12 <= right.x - right.width / 2);
  }
});

test("marker rectangle stays in a narrow plot while its anchor remains exact", () => {
  const layout = hourlyLayout({ start: -11, count: 12 }, 24, { left: 16, width: 80 }, measureDate, 220);
  assert.ok(layout.startMarker);
  assert.equal(layout.startMarker.left, 16);
  assert.equal(layout.startMarker.width, 80);
  assert.equal(layout.startMarker.x, 16 + 11.5 / 12 * 80);
  assert.deepEqual(layout.ticks, []);
});

test("prepending history moves the marker to the new oldest candle without moving the old one", () => {
  const before = hourlyLayout({ start: -60, count: 120 }, 240, plot, measureDate, 220);
  const after = hourlyLayout({ start: -59, count: 120 }, 241, plot, measureDate, 220);
  assert.equal(before.startMarker!.x - after.startMarker!.x, 10);
  const fullyBuffered = hourlyLayout({ start: 180, count: 120 }, 480, plot, measureDate, 220);
  assert.equal(fullyBuffered.startMarker, null);
  assert.ok(fullyBuffered.ticks.every((tick) => tick.index >= 180 && tick.index <= 299));
});

test("returns no projected labels when no real candle center is visible", () => {
  for (const viewport of [
    { start: 240, count: 120 }, { start: -121, count: 120 }, { start: 0.6, count: 0.3 },
  ]) {
    assert.deepEqual(hourlyLayout(viewport, 240, plot, measureDate, 220), {
      ticks: [], startMarker: null,
    });
  }
});

test("invalid dimensions and ranges are empty and invalid date measurements are skipped", () => {
  const viewport = { start: 120, count: 120 };
  const empty = { ticks: [], startMarker: null };
  for (const total of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY, Number.MAX_VALUE]) {
    assert.deepEqual(hourlyLayout(viewport, total, plot, measureDate, 220), empty);
  }
  for (const invalidViewport of [
    { start: Number.NaN, count: 120 }, { start: Number.POSITIVE_INFINITY, count: 120 },
    { start: 120, count: 0 }, { start: 120, count: -1 }, { start: 120, count: Number.POSITIVE_INFINITY },
  ]) {
    assert.deepEqual(hourlyLayout(invalidViewport, 240, plot, measureDate, 220), empty);
  }
  for (const invalidPlot of [
    { left: Number.NaN, width: 1_200 }, { left: 16, width: 0 },
    { left: 16, width: -1 }, { left: 16, width: Number.POSITIVE_INFINITY },
  ]) {
    assert.deepEqual(hourlyLayout(viewport, 240, invalidPlot, measureDate, 220), empty);
  }
  for (const width of [0, -1, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.deepEqual(hourlyLayout(viewport, 240, plot, measureDate, width), empty);
  }
  for (const width of [-1, Number.NaN, Number.POSITIVE_INFINITY, 1_201]) {
    assert.deepEqual(hourlyLayout(viewport, 240, plot, () => width, 220), empty);
  }
});

import assert from "node:assert/strict";
import test from "node:test";
import {
  formatFanRpm,
  formatNetworkRate,
  formatTemperature,
  formatUsage,
  MetricIndicators,
  normalizeSystemMetrics,
  SystemMetricsPoller,
} from "../src/system-metrics.ts";
import type { SystemMetrics } from "../src/system-metrics.ts";

function sample(sampledAtMs = 10_000): SystemMetrics {
  return {
    sampledAtMs,
    uploadBytesPerSecond: 750_000,
    downloadBytesPerSecond: 1_250_000,
    cpuUsagePercent: 12,
    cpuTemperatureC: 52,
    cpuFanRpm: 1350.5,
    memoryUsagePercent: 64,
    memoryTemperatureC: null,
    gpuUsagePercent: 0,
    gpuTemperatureC: 40,
    gpuFanRpm: 0,
  };
}

function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void } {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((complete) => { resolve = complete; });
  return { promise, resolve };
}

test("fresh samples distinguish zero readings from unavailable sensors", () => {
  const value = sample();
  assert.deepEqual(normalizeSystemMetrics(value, 10_500), value);
  assert.equal(formatUsage(value.gpuUsagePercent), "0%");
  assert.equal(formatTemperature(value.memoryTemperatureC), "—");
  assert.equal(formatTemperature(0), "0°C");
  assert.equal(formatFanRpm(value.cpuFanRpm), "1351 RPM");
  assert.equal(formatFanRpm(value.gpuFanRpm), "0 RPM");
});

test("missing or invalid RPM never masks other readings or becomes a stopped fan", () => {
  for (const invalid of [undefined, null, -1, "1200", NaN, Infinity, 60_001, 65_535]) {
    const cpu = normalizeSystemMetrics({ ...sample(), cpuFanRpm: invalid }, 10_000)!;
    assert.equal(cpu.cpuFanRpm, null);
    assert.equal(cpu.gpuFanRpm, 0);
    assert.equal(cpu.cpuTemperatureC, 52);
    const gpu = normalizeSystemMetrics({ ...sample(), gpuFanRpm: invalid }, 10_000)!;
    assert.equal(gpu.gpuFanRpm, null);
    assert.equal(gpu.cpuFanRpm, 1350.5);
    assert.equal(gpu.gpuUsagePercent, 0);
  }
  for (const invalid of [null, -1, NaN, Infinity, 60_001]) {
    assert.equal(formatFanRpm(invalid), "—");
  }
  assert.equal(formatFanRpm(60_000), "60000 RPM");
});

test("missing, stale and implausibly future timestamps never produce live values", () => {
  for (const value of [null, [], {}, { sampledAtMs: 0 }, { ...sample(), sampledAtMs: NaN }]) {
    assert.equal(normalizeSystemMetrics(value, 10_000), null);
  }
  assert.notEqual(normalizeSystemMetrics(sample(), 13_000), null);
  assert.equal(normalizeSystemMetrics(sample(), 13_001), null);
  assert.equal(normalizeSystemMetrics(sample(12_000), 10_000), null);
});

test("bad sensor values become unavailable without discarding healthy readings", () => {
  const normalized = normalizeSystemMetrics({
    ...sample(),
    uploadBytesPerSecond: Infinity,
    downloadBytesPerSecond: -1,
    cpuUsagePercent: 101,
    cpuTemperatureC: Infinity,
    memoryTemperatureC: "45",
    gpuTemperatureC: -500,
  }, 10_000)!;
  assert.equal(normalized.uploadBytesPerSecond, null);
  assert.equal(normalized.downloadBytesPerSecond, null);
  assert.equal(normalized.cpuUsagePercent, null);
  assert.equal(normalized.cpuTemperatureC, null);
  assert.equal(normalized.memoryTemperatureC, null);
  assert.equal(normalized.gpuTemperatureC, null);
  assert.equal(normalized.memoryUsagePercent, 64);
  assert.equal(normalized.gpuUsagePercent, 0);
});

test("upload and download normalize independently and preserve idle zero rates", () => {
  for (const uploadBytesPerSecond of [undefined, null, -1, "10", NaN, Infinity]) {
    const normalized = normalizeSystemMetrics({ ...sample(), uploadBytesPerSecond }, 10_000)!;
    assert.equal(normalized.uploadBytesPerSecond, null);
    assert.equal(normalized.downloadBytesPerSecond, 1_250_000);
  }
  const idle = normalizeSystemMetrics({ ...sample(), uploadBytesPerSecond: 0, downloadBytesPerSecond: 0 }, 10_000)!;
  assert.equal(idle.uploadBytesPerSecond, 0);
  assert.equal(idle.downloadBytesPerSecond, 0);
});

test("compact formats use decimal byte rates and retain unavailable markers", () => {
  assert.equal(formatNetworkRate(0), "0 B/s");
  assert.equal(formatNetworkRate(500), "500 B/s");
  assert.equal(formatNetworkRate(1_000), "1.0 KB/s");
  assert.equal(formatNetworkRate(1_250_000), "1.3 MB/s");
  assert.equal(formatNetworkRate(999_900_000), "1.0 GB/s");
  assert.equal(formatNetworkRate(Number.MAX_VALUE), ">999 TB/s");
  for (const value of [null, -1, NaN, Infinity]) {
    assert.equal(formatNetworkRate(value), "—");
  }
  assert.equal(formatUsage(99.8), "100%");
  assert.equal(formatUsage(null), "—");
  assert.equal(formatTemperature(52.2), "52°C");
  assert.equal(formatTemperature(null), "—");
});

test("usage and temperature indicators follow the displayed reading and recover independently", () => {
  const indicators = new MetricIndicators();
  for (const [key, warning, critical] of [
    ["cpuUsagePercent", 90, 98], ["gpuUsagePercent", 90, 98], ["memoryUsagePercent", 90, 98],
    ["cpuTemperatureC", 80, 90], ["gpuTemperatureC", 80, 90], ["memoryTemperatureC", 60, 70],
  ] as const) {
    for (const [value, expected] of [
      [warning - 0.6, "normal"], [warning - 0.5, "warning"], [warning, "warning"],
      [critical - 1, "warning"], [critical, "critical"], [warning - 1, "normal"],
    ] as const) {
      assert.equal(indicators.state(key, { ...sample(), [key]: value }), expected, key);
    }
  }
});

test("stopped fans need a high reading from their own sensor and network rates have no assumed ceiling", () => {
  const indicators = new MetricIndicators();
  const hot = { ...sample(), cpuFanRpm: 0, gpuFanRpm: 0, cpuTemperatureC: 80, gpuTemperatureC: 42 };
  assert.equal(indicators.state("cpuFanRpm", hot), "critical");
  assert.equal(indicators.state("gpuFanRpm", hot), "normal");
  assert.equal(indicators.state("gpuFanRpm", { ...hot, gpuTemperatureC: 98 }), "critical");
  assert.equal(indicators.state("cpuFanRpm", { ...hot, cpuTemperatureC: null }), "normal");
  assert.equal(indicators.state("cpuFanRpm", { ...hot, cpuFanRpm: 1225 }), "normal");
  assert.equal(indicators.state("uploadBytesPerSecond", { ...hot, uploadBytesPerSecond: 0 }), "normal");
  assert.equal(indicators.state("downloadBytesPerSecond", { ...hot, downloadBytesPerSecond: 1e12 }), "normal");
});

test("previously observed readings flag loss and stale samples without flagging unsupported sensors", () => {
  const indicators = new MetricIndicators();
  assert.equal(indicators.state("gpuFanRpm", null), "missing");
  assert.equal(indicators.state("gpuFanRpm", sample()), "normal");
  assert.equal(indicators.state("memoryTemperatureC", sample()), "missing");
  const invalid = normalizeSystemMetrics({ ...sample(), gpuFanRpm: -1 }, 10_000);
  assert.equal(indicators.state("gpuFanRpm", invalid), "lost");
  const stale = normalizeSystemMetrics(sample(), 13_001);
  assert.equal(indicators.state("gpuFanRpm", stale), "lost");
  assert.equal(indicators.state("memoryTemperatureC", stale), "missing");
  assert.equal(indicators.state("gpuFanRpm", sample()), "normal");
});

test("overlapping refreshes share one flight and clear expired data while it is pending", async () => {
  let now = 10_000;
  let reads = 0;
  const pending = deferred<SystemMetrics>();
  const seen: Array<SystemMetrics | null> = [];
  const poller = new SystemMetricsPoller({
    now: () => now,
    read: async () => ++reads === 1 ? sample(now) : pending.promise,
    onChange: (value) => seen.push(value),
  });
  await poller.refresh();
  assert.equal(seen.at(-1)?.cpuTemperatureC, 52);
  now = 11_000;
  const inFlight = poller.refresh();
  await poller.refresh();
  assert.equal(reads, 2);
  now = 13_001;
  await poller.refresh();
  assert.equal(seen.at(-1), null);
  assert.equal(reads, 2);
  pending.resolve(sample(10_000));
  await inFlight;
  assert.equal(seen.at(-1), null);
});

test("read errors clear values and the next successful refresh recovers", async () => {
  let fail = false;
  let latest: SystemMetrics | null = null;
  const poller = new SystemMetricsPoller({
    now: () => 10_000,
    read: async () => {
      if (fail) throw new Error("IPC unavailable");
      return sample();
    },
    onChange: (value) => { latest = value; },
  });
  await poller.refresh();
  assert.deepEqual(latest, sample());
  fail = true;
  await poller.refresh();
  assert.equal(latest, null);
  fail = false;
  await poller.refresh();
  assert.deepEqual(latest, sample());
});

test("disposed polling ignores late replies and cannot issue further reads", async () => {
  const pending = deferred<SystemMetrics>();
  let reads = 0;
  const seen: Array<SystemMetrics | null> = [];
  const poller = new SystemMetricsPoller({
    now: () => 10_000,
    read: () => { reads += 1; return pending.promise; },
    onChange: (value) => seen.push(value),
  });
  const inFlight = poller.refresh();
  poller.dispose();
  pending.resolve(sample());
  await inFlight;
  await poller.refresh();
  assert.deepEqual(seen, [null]);
  assert.equal(reads, 1);
});

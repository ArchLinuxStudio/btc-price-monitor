import test from "node:test";
import assert from "node:assert/strict";
import { DrawingSync } from "../src/drawing-sync.js";
import { DrawingStore, drawingJournalPrefix, drawingStorageKey, type ChartDrawing } from "../src/chart-drawings.js";

class MemoryStorage implements Storage {
  values = new Map<string,string>();
  get length() { return this.values.size; }
  clear() { this.values.clear(); }
  key(index: number) { return [...this.values.keys()][index] ?? null; }
  getItem(key: string) { return this.values.get(key) ?? null; }
  setItem(key: string, value: string) { this.values.set(key, value); }
  removeItem(key: string) { this.values.delete(key); }
}
const line = (price: number): ChartDrawing => ({ tool: "horizontal", start: { time: 1730000000000, price } });
const key = drawingStorageKey("ETH-USDT", "okx");
const alternate = drawingStorageKey("ETH-USDT", "gate");
const product = drawingStorageKey("BTC-USDT", "okx");
const receiptKey = drawingJournalPrefix("15") + key;
const market = { source: "okx", productId: "ETH-USDT", drawings: [line(1)] };
const legacy = { version: 1, markets: [market], conflicts: [
  { ...market, id: "00000000-0000-4000-8000-000000000000", createdAt: 500, drawings: [line(88)] },
] };
function save(storage: Storage, price: number | null, updatedAt = 1, target = key) {
  storage.setItem(target, JSON.stringify({ version: 2, drawings: price === null ? [] : [line(price)], updatedAt }));
}
function price(storage: Storage, target = key): number | undefined {
  return JSON.parse(storage.getItem(target)!).drawings[0]?.start.price;
}
function setup(initial?: unknown) {
  let content = initial ? JSON.stringify(initial) : null;
  let revision = initial ? "initial" : null;
  let puts = 0;
  const remote = {
    config: async () => ({ enabled: true, repoId: "15" }),
    pull: async (_repoId: string) => ({ content, revision }),
    push: async (_repoId: string, expected: string | null, next: string) => {
      if (expected !== revision) throw new Error("CLOUD_CONFLICT");
      puts++;
      content = next;
      revision = String(puts);
      return revision;
    },
  };
  const local = new MemoryStorage();
  const second = new MemoryStorage();
  return { local, second, remote, a: new DrawingSync({ storage: local, remote }),
    b: new DrawingSync({ storage: second, remote }), puts: () => puts, content: () => JSON.parse(content!) };
}

test("new drawing tools sync alongside older drawings without losing anchors or their order", async () => {
  const { local, second, a, b, puts, content } = setup(legacy);
  await a.run();
  const chart = new DrawingStore(() => local);
  const start = line(10).start;
  const end = { time: start.time + 60_000, price: 15 };
  const third = { time: end.time + 60_000, price: 12 };
  const drawings: ChartDrawing[] = [
    ...chart.read("ETH-USDT", "okx"),
    { tool: "cross-line", start },
    { tool: "arrow", start, end },
    { tool: "triangle", start, end, third },
    { tool: "pitchfork", start, end, third },
    { tool: "fib-extension", start, end, third },
    { tool: "fib-time-zone", start, end, locked: true },
    { tool: "trend-fib-time", start, end, third, locked: true },
    { tool: "date-range", start, end, locked: true },
    { tool: "price-range", start, end, locked: true },
    { tool: "circle", start, end, locked: true },
    { tool: "ellipse", start, end, third, locked: true },
    { tool: "curve", start, end, third, locked: true },
    { tool: "brush", start, points: [end, third, start], locked: true },
    { tool: "highlighter", start, points: [end], locked: true },
    { tool: "arrow-marker", start, end, locked: true },
    { tool: "arrow-up", start },
    { tool: "arrow-down", start, locked: true },
    { tool: "rotated-rectangle", start, end, third },
    { tool: "arc", start, end, third },
    { tool: "double-curve", start, end, third, fourth: { time: end.time, price: 9 }, locked: true },
    { tool: "path", start, points: [end, third] },
    { tool: "polyline", start, points: [end, third, start], locked: true },
  ];
  assert.deepEqual(drawings[0], line(1));
  assert.equal(chart.write("ETH-USDT", "okx", drawings), true);
  await a.run();
  await b.run();
  assert.equal(content().version, 2);
  assert.deepEqual(content().markets[0].drawings, drawings);
  assert.deepEqual(new DrawingStore(() => second).read("ETH-USDT", "okx"), drawings);
  assert.equal(puts(), 1);

  for (const malformed of [
    { tool: "fib-extension", start, end },
    { tool: "fib-time-zone", start, end, third },
    { tool: "trend-fib-time", start, end },
    { tool: "date-range", start },
    { tool: "price-range", start, end, locked: "true" },
    { tool: "circle", start, end, third },
    { tool: "ellipse", start, end },
    { tool: "curve", start, end, third, points: [start] },
    { tool: "brush", start, points: [] },
    { tool: "brush", start, points: [end, { ...third, price: -1 }] },
    { tool: "brush", start, points: [end], third },
    { tool: "highlighter", start, points: [end], end },
    { tool: "highlighter", start, points: [end], locked: 1 },
    { tool: "highlighter", start, points: Array(513).fill(end) },
    { tool: "arrow-up", start, end },
    { tool: "arrow-down", start, third },
    { tool: "arrow-marker", start },
    { tool: "rotated-rectangle", start, end },
    { tool: "arc", start, end, third, fourth: start },
    { tool: "double-curve", start, end, third },
    { tool: "double-curve", start, end, third, fourth: { time: end.time, price: -2 } },
    { tool: "path", start, points: [] },
    { tool: "polyline", start, points: Array(513).fill(end) },
  ]) {
    const invalid = content();
    invalid.markets[0].drawings.push(malformed);
    const receiver = setup(invalid);
    save(receiver.local, 42);
    await assert.rejects(receiver.a.run(), /格式/);
    assert.equal(price(receiver.local), 42);
    assert.equal(receiver.puts(), 0);
  }
});

for (const tool of ["brush", "path", "polyline", "double-curve"]) {
  test(`same-millisecond edits to one ${tool} handle converge in either upload order`, async () => {
    const snapshot = (value: number) => JSON.stringify({ version: 2, updatedAt: 500, drawings: [
      tool === "double-curve"
        ? { tool, start: line(1).start, end: line(2).start, third: line(4).start, fourth: line(value).start }
        : { tool, start: line(1).start, locked: true, points: [line(2).start, line(value).start, line(4).start] },
    ] });
    for (const [x, y] of [[3, 5], [5, 3]]) {
      const { local, second, a, b, puts } = setup();
      local.setItem(key, snapshot(x));
      second.setItem(key, snapshot(y));
      await a.run();
      await b.run();
      const settled = puts();
      await a.run();
      await b.run();
      for (const storage of [local, second]) {
        assert.deepEqual(JSON.parse(storage.getItem(key)!), JSON.parse(snapshot(5)));
      }
      assert.equal(puts(), settled);
    }
  });
}

test("multiline annotations keep their text through the edit journal, upload and download", async () => {
  const { local, second, a, b, puts, content } = setup();
  await a.run();
  const note: ChartDrawing = { tool: "text", start: line(7).start, text: "支撑区间\n观察 📈" };
  const drawings = [line(10), note];
  assert.equal(new DrawingStore(() => local).write("ETH-USDT", "okx", drawings), true);
  assert.ok(local.getItem(receiptKey));
  await a.run();
  await b.run();
  assert.deepEqual(content().markets[0].drawings, drawings);
  assert.deepEqual(new DrawingStore(() => second).read("ETH-USDT", "okx"), drawings);
  await a.run();
  assert.equal(puts(), 1);
  const invalid = content();
  invalid.markets[0].drawings[1].text = "x\ny".repeat(200);
  await assert.rejects(setup(invalid).b.run(), /格式/);
});

test("lock changes round-trip through the journal, including removal of the flag", async () => {
  const { local, second, a, b, content, puts } = setup();
  await a.run();
  const original: ChartDrawing[] = [line(10), { tool: "text", start: line(7).start, text: "观察" }];
  const locked = original.map(drawing => ({ ...drawing, locked: true }));
  const chart = new DrawingStore(() => local);
  assert.equal(chart.write("ETH-USDT", "okx", locked), true);
  assert.ok(local.getItem(receiptKey));
  await a.run();
  await b.run();
  const other = new DrawingStore(() => second);
  assert.deepEqual(other.read("ETH-USDT", "okx"), locked);
  assert.deepEqual(content().markets[0].drawings, locked);
  assert.equal(other.write("ETH-USDT", "okx", original), true);
  await b.run();
  await a.run();
  assert.deepEqual(chart.refresh("ETH-USDT", "okx"), original);
  assert.deepEqual(content().markets[0].drawings, original);
  assert.equal(puts(), 2);

  const invalid = content();
  invalid.markets[0].drawings[0].locked = null;
  const receiver = setup(invalid);
  save(receiver.local, 20);
  await assert.rejects(receiver.a.run(), /格式/);
  assert.equal(price(receiver.local), 20);
  assert.equal(receiver.puts(), 0);
});

test("two edits to only the lock state converge even at the same millisecond", async () => {
  const snapshot = (locked: boolean) => JSON.stringify({ version: 2, updatedAt: 500, drawings: [{ ...line(1), locked }] });
  for (const firstLocked of [false, true]) {
    const { local, second, a, b, puts } = setup();
    local.setItem(key, snapshot(firstLocked));
    second.setItem(key, snapshot(!firstLocked));
    await a.run();
    await b.run();
    const settled = puts();
    await a.run();
    await b.run();
    for (const storage of [local, second]) {
      assert.deepEqual(JSON.parse(storage.getItem(key)!), JSON.parse(snapshot(true)));
    }
    assert.equal(puts(), settled);
  }
});

test("same-millisecond edits to only the text converge independently of upload order", async () => {
  const snapshot = (text: string) => JSON.stringify({ version: 2, updatedAt: 500,
    drawings: [{ tool: "text", start: line(1).start, text }] });
  for (const [x, y] of [["A", "B"], ["B", "A"]]) {
    const { local, second, a, b, puts } = setup();
    local.setItem(key, snapshot(x));
    second.setItem(key, snapshot(y));
    await a.run();
    await b.run();
    const settled = puts();
    await a.run();
    await b.run();
    for (const storage of [local, second]) {
      assert.deepEqual(JSON.parse(storage.getItem(key)!), JSON.parse(snapshot("B")));
    }
    assert.equal(puts(), settled);
  }
});

test("Bitget forex drawings sync independently of USD spot and reject a mismatched market", async () => {
  const { local, second, a, b, content } = setup();
  const fx = drawingStorageKey("EUR-USD-CFD", "bitget");
  const spot = drawingStorageKey("EUR-USD", "coinbase");
  save(local, 1.12745, 10, fx);
  save(local, 2, 20, spot);
  await a.run();
  await b.run();
  assert.equal(price(second, fx), 1.12745);
  assert.equal(price(second, spot), 2);
  const invalid = content();
  invalid.markets[0].source = "coinbase";
  await assert.rejects(setup(invalid).b.run(), /格式/);
});

test("Eastmoney index and ETF drawings stay separate and cannot migrate to a perpetual venue", async () => {
  const { local, second, a, b, content } = setup();
  const index = drawingStorageKey("DJIA-INDEX", "eastmoney");
  const etf = drawingStorageKey("DIA-ETF", "eastmoney");
  save(local, 50200, 10, index);
  save(local, 501, 20, etf);
  await a.run();
  await b.run();
  assert.equal(price(second, index), 50200);
  assert.equal(price(second, etf), 501);
  const invalid = content();
  invalid.markets[0].source = "okx";
  await assert.rejects(setup(invalid).b.run(), /格式/);
});

test("a fresh device downloads every saved market without uploading anything", async () => {
  const { local, second, a, b, content, puts } = setup();
  await b.run();
  assert.equal(puts(), 0);
  save(local, 100, 20);
  save(local, 2, 10, product);
  local.setItem("unrelated", "SECRET");
  local.setItem("crypto-top.chart-drawings.v1.not-a-market", "SECRET");
  await a.run();
  assert.equal(JSON.stringify(content()).includes("SECRET"), false);
  assert.deepEqual(Object.keys(content()).sort(), ["markets", "version"]);
  assert.equal(content().version, 2);
  assert.equal(content().markets.length, 2);
  assert.deepEqual(await b.run(), { enabled: true, repoId: "15", pending: false });
  assert.equal(price(second), 100);
  assert.equal(price(second, product), 2);
  assert.equal(JSON.parse(second.getItem(key)!).updatedAt, 20);
  assert.deepEqual(new DrawingStore(() => second).read("ETH-USDT", "okx"), [line(100)]);
  await a.run();
  await b.run();
  assert.equal(puts(), 1);
});

test("offline edits merge per exchange and product, independent of upload order", async () => {
  for (const uploadLaterEditFirst of [true, false]) {
    const { local, second, a, b, puts } = setup();
    save(local, 1);
    await a.run();
    await b.run();
    save(local, 11, 200);
    save(local, 22, 50, alternate);
    save(second, 33, 100);
    save(second, 44, 20, product);
    const [first, last] = uploadLaterEditFirst ? [a, b] : [b, a];
    await first.run();
    await last.run();
    await first.run();
    for (const storage of [local, second]) {
      assert.equal(price(storage), 11);
      assert.equal(price(storage, alternate), 22);
      assert.equal(price(storage, product), 44);
    }
    assert.equal(puts(), 3);
  }
});

test("the last deletion survives stale clients, fresh installs and a subsequent redraw", async () => {
  const { local, second, a, b, remote, content, puts } = setup();
  save(local, 1);
  await a.run();
  await b.run();
  save(second, 2, 50);
  save(local, null, 100);
  await a.run();
  await b.run();
  assert.equal(price(second), undefined);
  assert.deepEqual(content().markets, [{ ...market, drawings: [], updatedAt: 100 }]);
  const fresh = new MemoryStorage();
  await new DrawingSync({ storage: fresh, remote }).run();
  assert.equal(JSON.parse(fresh.getItem(key)!).updatedAt, 100);
  assert.equal(puts(), 2);
  save(second, 3, 200);
  await b.run();
  await a.run();
  assert.equal(price(local), 3);
});

test("a newer edit with identical geometry still supersedes an intermediate offline change", async () => {
  const { local, second, a, b, content } = setup();
  save(local, 1);
  await a.run();
  await b.run();
  save(second, 2, 20);
  save(local, 1, 30);
  await a.run();
  await b.run();
  assert.equal(price(second), 1);
  assert.equal(content().markets[0].updatedAt, 30);
});

test("simultaneous edits converge without repeated pushes and deletion wins an exact time tie", async () => {
  for (const [x, y, expected] of [[2, 3, 3], [3, 2, 3], [2, null, undefined], [null, 2, undefined]] as const) {
    const { local, second, a, b, puts } = setup();
    save(local, x, 12);
    save(second, y, 12);
    await a.run();
    await b.run();
    const settled = puts();
    await a.run();
    await b.run();
    assert.equal(price(local), expected);
    assert.equal(price(second), expected);
    assert.equal(puts(), settled);
  }
});

test("the chart stamps offline edits once, including two edits within a single millisecond", async t => {
  const { local, second, a, b, content } = setup();
  let now = 500;
  t.mock.method(Date, "now", () => now);
  const chart = new DrawingStore(() => local);
  assert.equal(chart.write("ETH-USDT", "okx", [line(10)]), true);
  assert.equal(chart.write("ETH-USDT", "okx", []), true);
  assert.equal(JSON.parse(local.getItem(key)!).updatedAt, 501);
  save(second, 2, 600);
  await b.run();
  now = 3000;
  await a.run();
  assert.equal(price(local), 2);
  assert.equal(content().markets[0].updatedAt, 600);
  chart.refresh("ETH-USDT", "okx");
  assert.equal(chart.write("ETH-USDT", "okx", []), true);
  now = 4000;
  await a.run();
  assert.deepEqual(content().markets, [{ ...market, drawings: [], updatedAt: 3000 }]);
});

test("v1 primary drawings download without prompting or writing, and the next edit only uploads v2 markets", async () => {
  const { a, b, local, second, content, puts } = setup(legacy);
  await a.run();
  assert.equal(price(local), 1);
  assert.equal(JSON.parse(local.getItem(key)!).updatedAt, 0);
  second.setItem(key, JSON.stringify({ version: 1, drawings: [line(17)] }));
  await b.run();
  assert.equal(price(second), 1);
  assert.equal(puts(), 0);
  save(local, 4, 400);
  await a.run();
  await b.run();
  assert.deepEqual(content(), { version: 2, markets: [{ ...market, drawings: [line(4)], updatedAt: 400 }] });
  assert.equal(price(second), 4);
  assert.equal(puts(), 1);
});

test("upgrade preserves a provably unsynced v1 change but never treats it as a new edit", async () => {
  const baseKey = "crypto-top.chart-sync.base.v1.15." + key;
  for (const newer of [false, true]) {
    const { a, local, content, puts } = setup(newer ? { version: 2, markets: [{ ...market, updatedAt: 2 }] } : legacy);
    const after = JSON.stringify({ version: 1, drawings: [] });
    local.setItem(baseKey, JSON.stringify([line(1)]));
    local.setItem(key, after);
    local.setItem(receiptKey, JSON.stringify({ id: legacy.conflicts[0].id,
      before: JSON.stringify({ version: 1, drawings: [line(1)] }), after }));
    await a.run();
    assert.equal(price(local), newer ? 1 : undefined);
    assert.equal(content().markets[0].updatedAt, newer ? 2 : 0);
    assert.equal(local.getItem(baseKey), null);
    assert.equal(local.getItem(receiptKey + ".ack"), legacy.conflicts[0].id);
    await a.run();
    assert.equal(puts(), newer ? 0 : 1);
  }
});

test("a legacy receipt cannot bring back a drawing removed while synchronization was off", async () => {
  const { a, local, puts } = setup({ ...legacy, markets: [{ ...market, drawings: [] }] });
  const empty = JSON.stringify({ version: 1, drawings: [] });
  local.setItem(key, empty);
  local.setItem("crypto-top.chart-sync.base.v1.15." + key, "[]");
  local.setItem(receiptKey, JSON.stringify({ id: legacy.conflicts[0].id,
    before: empty, after: JSON.stringify({ version: 1, drawings: [line(5)] }) }));
  await a.run();
  assert.equal(price(local), undefined);
  assert.equal(puts(), 0);
});

test("a stale chart finishes an edit during a download and a restarted worker compares its original time", async t => {
  t.mock.method(Date, "now", () => 200);
  for (const incoming of [100, 300]) {
    const { a, b, local, second, remote, content } = setup();
    save(local, 100);
    await a.run();
    await b.run();
    const chart = new DrawingStore(() => local);
    chart.read("ETH-USDT", "okx");
    save(second, 110, incoming);
    await b.run();
    await a.run();
    assert.equal(chart.write("ETH-USDT", "okx", [line(105)]), true);
    assert.equal(price(local), incoming > 200 ? 110 : 105);
    await new DrawingSync({ storage: local, remote }).run();
    await b.run();
    assert.equal(price(local), incoming > 200 ? 110 : 105);
    assert.equal(price(second), price(local));
    assert.equal(content().markets[0].updatedAt, Math.max(200, incoming));
  }
});

test("an offline refresh or restart never revives a deleted drawing from an overlapping download", async t => {
  t.mock.method(Date, "now", () => 200);
  const { a, b, local, second } = setup();
  save(local, 100);
  await a.run();
  const chart = new DrawingStore(() => local);
  chart.read("ETH-USDT", "okx");
  save(local, 200, 200);
  assert.equal(chart.write("ETH-USDT", "okx", []), true);
  assert.equal(price(local), undefined);
  // The monitor finished writing the same older download after the chart's write.
  save(local, 200, 200);
  assert.deepEqual(chart.refresh("ETH-USDT", "okx"), []);
  const restarted = new DrawingStore(() => local);
  const drawings = restarted.read("ETH-USDT", "okx");
  assert.deepEqual(drawings, []);
  assert.equal(restarted.write("ETH-USDT", "okx", [...drawings, line(300)]), true);
  await a.run();
  await b.run();
  assert.deepEqual(JSON.parse(second.getItem(key)!).drawings, [line(300)]);
});

test("acknowledging an uploaded edit cannot suppress a newer journal-only edit", async () => {
  const { a, b, local, second, remote } = setup();
  save(local, 100);
  await a.run();
  await b.run();
  const chart = new DrawingStore(() => local);
  chart.read("ETH-USDT", "okx");
  save(second, 110, 10);
  await b.run();
  await a.run();
  assert.equal(chart.write("ETH-USDT", "okx", [line(101)]), true);
  save(local, 110, 10);
  const interleaved = new DrawingSync({ storage: local, remote: {
    ...remote,
    push: async (repoId, revision, next) => {
      const uploaded = await remote.push(repoId, revision, next);
      assert.equal(chart.write("ETH-USDT", "okx", [line(102)]), true);
      save(local, 110, 10);
      return uploaded;
    },
  } });
  assert.equal((await interleaved.run()).pending, true);
  assert.equal(price(local), 110);
  await a.run();
  await b.run();
  assert.equal(price(local), 102);
  assert.equal(price(second), 102);
});

test("a revision race re-pulls before writing, and a local edit made during upload stays pending", async () => {
  const { remote, b, local, second, content } = setup();
  save(local, 1, 20);
  save(second, 2, 10);
  save(second, 4, 10, alternate);
  let first = true;
  const a = new DrawingSync({ storage: local, remote: { ...remote,
    push: async (id, revision, raw) => {
      if (first) { first = false; await b.run(); }
      const result = await remote.push(id, revision, raw);
      save(local, 3, 30);
      return result;
    },
  } });
  assert.equal((await a.run()).pending, true);
  assert.equal(price(local), 3);
  assert.equal(price(local, alternate), 4);
  assert.equal(content().markets.length, 2);
  await new DrawingSync({ storage: local, remote }).run();
  await b.run();
  assert.equal(price(second), 3);
});

test("unreadable and oversized cloud files, extra fields and malformed local data are never overwritten", async () => {
  const { local, remote, puts } = setup();
  save(local, 1);
  const v2 = { ...market, updatedAt: 20 };
  for (const doc of [
    { version: 3, markets: [] },
    { version: 2, markets: [], conflicts: [] },
    { version: 2, markets: [v2, v2] },
    { version: 2, markets: [market] },
    ...[null, -1, 0.5, 8.64e15 + 1, "11"].map(updatedAt => ({ version: 2, markets: [{ ...market, updatedAt }] })),
    { version: 2, markets: [{ ...v2, drawings: [{ ...line(5), secret: "private" }] }] },
    { ...legacy, conflicts: [{ ...legacy.conflicts[0], id: "invalid" }] },
    { ...legacy, markets: [{ ...market, drawings: [{ ...line(5), secret: "private" }] }] },
    "a".repeat(900000),
  ]) {
    const a = new DrawingSync({ storage: local,
      remote: { ...remote, pull: async () => ({ revision: "1", content: JSON.stringify(doc) }) } });
    await assert.rejects(a.run(), /格式|900 KB/);
    assert.equal(price(local), 1);
    assert.equal(puts(), 0);
  }
  for (const doc of [
    { version: 1, drawings: [{ ...line(5), secret: "private" }] },
    { version: 2, drawings: [line(2)], updatedAt: -1 },
  ]) {
    local.setItem(key, JSON.stringify(doc));
    await assert.rejects(new DrawingSync({ storage: local, remote }).run(), /本机画线/);
    assert.equal(puts(), 0);
  }
});

test("a local quota failure after cloud success can be retried without another cloud write", async () => {
  const { local, second, a, b, puts } = setup();
  save(second, 3);
  await b.run();
  save(local, 1, 100, alternate);
  const write = local.setItem.bind(local);
  let fail = true;
  local.setItem = (k, v) => {
    if (k === key && fail) { fail = false; throw new Error("quota"); }
    write(k, v);
  };
  await assert.rejects(a.run(), /quota/);
  assert.equal(puts(), 2);
  await a.run();
  assert.equal(price(local), 3);
  assert.equal(puts(), 2);
});

test("refresh picks up a sync write and leaves a failed chart edit in memory", () => {
  const storage = new MemoryStorage();
  const store = new DrawingStore(() => storage);
  store.read("ETH-USDT","okx");
  save(storage, 1);
  assert.deepEqual(store.refresh("ETH-USDT","okx"), [line(1)]);
  save(storage, 2);
  assert.equal(store.write("ETH-USDT", "okx", [line(3)]), false);
  assert.deepEqual(store.refresh("ETH-USDT","okx"), [line(3)]);
  assert.equal(price(storage), 2);
});

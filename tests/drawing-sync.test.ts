import test from "node:test";
import assert from "node:assert/strict";
import { DrawingSync } from "../src/drawing-sync.js";
import { DrawingStore, drawingStorageKey, type ChartDrawing } from "../src/chart-drawings.js";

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
function save(storage: Storage, price: number | null, market = key) {
  storage.setItem(market, JSON.stringify({version:1, drawings:price === null ? [] : [line(price)]}));
}
function price(storage: Storage): number | undefined {
  return JSON.parse(storage.getItem(key)!).drawings[0]?.start.price;
}
function setup() {
  let content: string | null = null;
  let revision: string | null = null;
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
    b: new DrawingSync({ storage: second, remote }), puts: () => puts, content: () => content };
}

test("initial backup allowlists market data, and a new device restores existing drawings", async () => {
  const { local, second, a, b, content, puts } = setup();
  save(local, 100);
  save(local, 2, drawingStorageKey("ETH-USD", "coinbase"));
  local.setItem("unrelated", "SECRET");
  local.setItem("crypto-top.chart-drawings.v1.not-a-market", "SECRET");
  await a.run();
  assert.ok(content() && !content()!.includes("SECRET"));
  assert.equal(JSON.parse(content()!).markets.length, 2);
  await b.run();
  assert.equal(price(second), 100);
  assert.equal(puts(), 1);
  await a.run();
  assert.equal(puts(), 1);
});

test("concurrent local changes, including deletion, retain both versions and allow restoration", async () => {
  const { local, second, a, b, puts } = setup();
  save(local, 1);
  await a.run();
  await b.run();
  save(local, null);
  save(second, 2);
  await b.run();
  const conflict = await a.run();
  assert.equal(price(local), 2);
  assert.equal(conflict.conflicts.length, 1);
  assert.equal(conflict.conflicts[0].count, 0);
  const restored = await a.restoreConflict("15", conflict.conflicts[0].id);
  assert.equal(price(local), undefined);
  assert.equal(restored.conflicts.length, 2);
  assert.equal(restored.conflicts[1].count, 1);
  await b.run();
  assert.equal(price(second), undefined);
  const completed = puts();
  await a.run();
  assert.equal(puts(), completed);
  await assert.rejects(a.restoreConflict("16", conflict.conflicts[0].id), /仓库/);
});

test("different preexisting installations preserve both copies on their first join", async () => {
  const { a,b,local,second,puts } = setup();
  save(local, 17);
  save(second, 25);
  await a.run();
  const result = await b.run();
  assert.equal(result.conflicts.length, 1);
  assert.equal(price(second), 17);
  await b.run();
  assert.equal(puts(), 2);
});

test("a stale chart edit survives a newer download and can be restored after restarting the worker", async () => {
  const { a, b, local, second, remote } = setup();
  save(local, 100);
  await a.run();
  await b.run();
  const chart = new DrawingStore(() => local);
  assert.deepEqual(chart.read("ETH-USDT", "okx"), [line(100)]);
  save(second, 110);
  await b.run();
  await a.run();
  assert.equal(price(local), 110);

  // The open chart completes an edit before receiving the download's storage event.
  assert.equal(chart.write("ETH-USDT", "okx", [line(105)]), true);
  assert.equal(price(local), 110);
  const restarted = new DrawingSync({ storage: local, remote });
  const result = await restarted.run();
  assert.equal(result.conflicts.length, 1);
  assert.equal(price(local), 110);
  await restarted.restoreConflict("15", result.conflicts[0].id);
  await b.run();
  assert.equal(price(second), 105);
});

test("acknowledging an uploaded edit leaves a newer journal-only chart edit recoverable", async () => {
  const { a, b, local, second, remote } = setup();
  save(local, 100);
  await a.run();
  await b.run();
  const chart = new DrawingStore(() => local);
  chart.read("ETH-USDT", "okx");
  save(second, 110);
  await b.run();
  await a.run();
  assert.equal(chart.write("ETH-USDT", "okx", [line(101)]), true);
  const interleaved = new DrawingSync({ storage: local, remote: {
    ...remote,
    push: async (repoId, revision, next) => {
      const uploaded = await remote.push(repoId, revision, next);
      // Both edits share the same market receipt slot. The main key stays at 110.
      assert.equal(chart.write("ETH-USDT", "okx", [line(102)]), true);
      return uploaded;
    },
  } });
  const earlier = await interleaved.run();
  assert.equal(earlier.conflicts.length, 1);
  assert.equal(price(local), 110);

  const later = await a.run();
  const newCopy = later.conflicts.find(copy => copy.id !== earlier.conflicts[0].id);
  assert.ok(newCopy);
  await a.restoreConflict("15", newCopy.id);
  assert.equal(price(local), 102);
});

test("a revision race re-pulls before writing, and a local edit made during upload stays pending", async () => {
  const { remote, b, local, second } = setup();
  save(local, 1); save(second, 2);
  let first = true;
  const a = new DrawingSync({ storage:local, remote: { ...remote,
    push: async (id, revision, content) => {
      if (first) { first = false; await b.run(); }
      const result = await remote.push(id, revision, content);
      save(local, 3);
      return result;
    },
  }});
  const together = await a.run();
  assert.equal(together.pending, true);
  assert.equal(together.conflicts.length, 1);
  assert.equal(price(local), 3);
  const next = await new DrawingSync({ storage: local, remote }).run();
  assert.equal(next.conflicts.length, 2);
  assert.equal(price(local), 2);
});

test("future cloud data, malformed market data and extra fields are preserved, never uploaded", async () => {
  const { local, remote, puts } = setup();
  save(local, 1);
  for (const doc of [
    {version:2, markets:[], conflicts:[]},
    {version:1, markets:[{source:"okx",productId:"ETH-USDT",drawings:[{ ...line(5), secret:"private" }]}],conflicts:[]},
  ]) {
    const a = new DrawingSync({storage:local, remote:{...remote, pull:async () => ({revision:"1",content:JSON.stringify(doc)})}});
    await assert.rejects(a.run(), /格式/);
    assert.equal(price(local), 1);
    assert.equal(puts(), 0);
  }
  local.setItem(key, JSON.stringify({version:1, drawings:[{ ...line(5), secret:"private" }]}));
  await assert.rejects(new DrawingSync({storage:local, remote}).run(), /本机画线/);
  assert.equal(puts(), 0);
});

test("a local quota failure after cloud success can be retried without another cloud write", async () => {
  const { local, second, a, b, puts } = setup();
  save(second, 3);
  await b.run();
  const write = local.setItem.bind(local);
  let fail = true;
  local.setItem = (k,v) => {
    if (k.startsWith("crypto-top.chart-sync.base.v1.") && fail) { fail = false; throw new Error("quota"); }
    write(k,v);
  };
  await assert.rejects(a.run(), /quota/);
  assert.equal(price(local), 3);
  await a.run();
  assert.equal(puts(), 1);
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

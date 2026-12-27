import assert from "node:assert/strict";
import test from "node:test";
import {
  addSection, insertWatchProduct, loadWatchRows, moveWatchRow, rowKey, saveWatchRows,
  sectionName, stepWatchRow, visibleWatchRows, type WatchRow, type WatchSection,
} from "../src/watchlist-sections.ts";
import { DEFAULT_PRODUCTS, loadWatchlist, productKey, saveWatchlist } from "../src/watchlist.ts";

const first: WatchSection = { id: "section:1", name: "加密货币", collapsed: false };
const second: WatchSection = { id: "section:2", name: "外汇", collapsed: true };
const expanded = { ...second, collapsed: false };
const third: WatchSection = { id: "section:3", name: "其他", collapsed: false };
const btc = "BTC-USD";
const eth = "ETH-USD";
const pinned = "coinbase:BTC-USD";
const cnh = "bitget:USD-CNH-CFD";

function memoryStorage() {
  const data = new Map<string, string>();
  return {
    getItem: (key: string) => data.get(key) ?? null,
    setItem: (key: string, value: string) => { data.set(key, value); },
  };
}

test("existing watchlists acquire sections without changing the saved v1 product data", () => {
  const storage = memoryStorage();
  const products = saveWatchlist([...DEFAULT_PRODUCTS, { ...DEFAULT_PRODUCTS[0], venue: "coinbase" }], storage);
  const keys = products.map(productKey);
  assert.deepEqual(loadWatchRows(keys, storage), [btc, eth, pinned]);
  const rows = [btc, first, second, eth, pinned, third];
  saveWatchRows(rows, storage);
  assert.deepEqual(loadWatchlist(storage), products);
  assert.deepEqual(loadWatchRows(keys, storage), rows);
  assert.deepEqual(visibleWatchRows(rows), [btc, first, second, third]);
  saveWatchRows(keys, storage);
  assert.deepEqual(loadWatchRows(keys, storage), keys);
  saveWatchlist([], storage);
  saveWatchRows([first, second], storage);
  assert.deepEqual(loadWatchRows([], storage), [first, second]);
  saveWatchRows([], storage);
  assert.deepEqual(loadWatchRows([], storage), []);
});

test("stale layout cannot restore missing products or reorder or conceal changed listings", () => {
  const storage = memoryStorage();
  saveWatchRows([btc, first, eth, second, cnh], storage);
  assert.deepEqual(loadWatchRows([eth, cnh], storage), [first, eth, second, cnh]);
  const changed = loadWatchRows([cnh, btc, pinned], storage);
  assert.deepEqual(changed, [cnh, first, expanded, btc, pinned]);
  assert.deepEqual(visibleWatchRows(changed), changed);
});

test("invalid headers, duplicate IDs, bad versions and denied storage never drop quotes", () => {
  const keys = [btc, eth];
  for (const raw of [null, "", "{", "null", "[]", '{"rows":[]}', '{"version":2,"rows":[]}']) {
    assert.deepEqual(loadWatchRows(keys, { getItem: () => raw }), keys);
  }
  const rows = [first, btc, { ...second, id: first.id }, { ...third, name: "\n " },
    { ...second, collapsed: "yes" }, { ...third, id: btc }, null, btc, 1, eth];
  const storage = { getItem: () => JSON.stringify({ version: 1, rows }) };
  assert.deepEqual(loadWatchRows(keys, storage), [first, btc, eth]);
  const brokenBoundary = [second, btc, { ...third, name: "" }, eth];
  assert.deepEqual(loadWatchRows(keys, {
    getItem: () => JSON.stringify({ version: 1, rows: brokenBoundary }),
  }), [expanded, btc, eth]);
  const denied = () => { throw new Error("access denied"); };
  assert.deepEqual(loadWatchRows(keys, { getItem: denied }), keys);
  assert.doesNotThrow(() => saveWatchRows([first, btc], { setItem: denied }));
});

test("new headers split at the chosen listing, support empty sections and have distinct IDs and names", () => {
  const rows = addSection([btc, eth], eth);
  const one = { ...first, name: "新板块" };
  assert.deepEqual(rows, [btc, one, eth]);
  const split = addSection(rows, one.id);
  const two = { ...expanded, name: "新板块 2" };
  assert.deepEqual(split, [btc, two, one, eth]);
  assert.deepEqual(addSection(split, null), [btc, two, one, eth, { ...third, name: "新板块 3" }]);
  assert.deepEqual(addSection([], null), [one]);
  assert.deepEqual(addSection(rows, "missing"), rows);
  assert.equal(sectionName("  自选\u0000\n股票\t "), "自选股票");
  assert.equal(sectionName("  \r\n \t "), "");
  assert.equal(sectionName("📈".repeat(70)), "📈".repeat(60));
});

test("header and quote additions append before the next divider and retain insertion order on reload", () => {
  const rows = [first, btc, second, cnh];
  const added = insertWatchProduct(rows, eth, first.id);
  assert.deepEqual(added, [first, btc, eth, second, cnh]);
  const expected = [first, btc, eth, pinned, second, cnh];
  for (const anchor of [first.id, btc, eth]) {
    const next = insertWatchProduct(added, pinned, anchor);
    assert.deepEqual(next, expected);
    const storage = memoryStorage();
    saveWatchRows(next, storage);
    assert.deepEqual(loadWatchRows([btc, eth, pinned, cnh], storage), expected);
  }
});

test("additions respect empty, ungrouped and folded sections and reveal only the destination", () => {
  assert.deepEqual(insertWatchProduct([first, second, cnh], btc, first.id), [first, btc, second, cnh]);
  assert.deepEqual(insertWatchProduct([btc, eth, second, cnh], pinned, btc), [btc, eth, pinned, second, cnh]);
  const folded = { ...first, collapsed: true };
  const rows = [folded, btc, second, cnh];
  assert.deepEqual(insertWatchProduct(rows, pinned, folded.id), [first, btc, pinned, second, cnh]);
  assert.deepEqual(insertWatchProduct(rows, pinned, second.id), [folded, btc, expanded, cnh, pinned]);
  for (const anchor of [null, "missing"]) {
    assert.deepEqual(insertWatchProduct(rows, eth, anchor), [folded, btc, expanded, cnh, eth]);
  }
  assert.deepEqual(insertWatchProduct(rows, cnh, btc), rows);
  assert.deepEqual(insertWatchProduct([], btc, null), [btc]);
  assert.equal(second.collapsed, true);
});

test("quote drops distinguish before a header from first inside, including collapsed and empty groups", () => {
  const rows = [btc, first, pinned, eth, second, cnh, third];
  assert.deepEqual(moveWatchRow(rows, btc, second.id, false), [first, pinned, eth, btc, second, cnh, third]);
  assert.deepEqual(moveWatchRow(rows, btc, second.id, true), [first, pinned, eth, expanded, btc, cnh, third]);
  assert.deepEqual(moveWatchRow(rows, btc, third.id, false), [first, pinned, eth, expanded, cnh, btc, third]);
  assert.deepEqual(moveWatchRow(rows, btc, third.id, true), [first, pinned, eth, second, cnh, third, btc]);
  assert.deepEqual(moveWatchRow(rows, eth, btc, false), [eth, btc, first, pinned, second, cnh, third]);
  assert.deepEqual(moveWatchRow(rows, eth, pinned, true), rows);
  assert.deepEqual(moveWatchRow(rows, btc, "missing", false), rows);
  assert.equal(second.collapsed, true);
});

test("a divider can land directly above or below any quote, including its own and ungrouped quotes", () => {
  const rows = [pinned, first, btc, eth, second, cnh, third];
  const split = [pinned, btc, first, eth, second, cnh, third];
  assert.deepEqual(moveWatchRow(rows, first.id, eth, false), split);
  assert.deepEqual(moveWatchRow(rows, first.id, btc, true), split);
  assert.deepEqual(moveWatchRow(rows, first.id, eth, true), [pinned, btc, eth, first, second, cnh, third]);
  assert.deepEqual(moveWatchRow(rows, third.id, pinned, false), [third, pinned, first, btc, eth, second, cnh]);
  assert.deepEqual(moveWatchRow(rows, third.id, pinned, true), [pinned, third, first, btc, eth, second, cnh]);
  assert.deepEqual(moveWatchRow(rows, third.id, btc, true), [pinned, first, btc, third, eth, second, cnh]);
  assert.deepEqual(moveWatchRow([first, btc, eth], first.id, eth, true), [btc, eth, first]);
  assert.deepEqual(moveWatchRow(rows, first.id, btc, false), rows);
  assert.deepEqual(moveWatchRow(rows, first.id, first.id, true), rows);
  const storage = memoryStorage();
  saveWatchRows(split, storage);
  assert.deepEqual(loadWatchRows([pinned, btc, eth, cnh], storage), split);
});

test("moving a divider keeps visible quotes visible and preserves unrelated folded groups", () => {
  const rows = [first, btc, second, cnh, third, eth, pinned];
  assert.deepEqual(moveWatchRow(rows, first.id, second.id, true), [btc, second, cnh, first, third, eth, pinned]);
  assert.deepEqual(moveWatchRow(rows, first.id, third.id, true), [btc, second, cnh, third, first, eth, pinned]);
  assert.deepEqual(moveWatchRow(rows, second.id, btc, false), [first, expanded, btc, cnh, third, eth, pinned]);
  assert.deepEqual(moveWatchRow(rows, third.id, eth, true), [first, btc, expanded, cnh, eth, third, pinned]);
  assert.deepEqual(moveWatchRow(rows, second.id, pinned, true), [first, btc, cnh, third, eth, pinned, second]);
  assert.equal(second.collapsed, true);
});

test("keyboard steps move a divider by one visible row and retain quote stepping", () => {
  const rows = [first, btc, second, cnh, third, eth];
  assert.deepEqual(stepWatchRow(rows, btc, -1), [btc, first, second, cnh, third, eth]);
  assert.deepEqual(stepWatchRow(rows, btc, 1), [first, expanded, btc, cnh, third, eth]);
  assert.deepEqual(stepWatchRow(rows, eth, -1), [first, btc, expanded, cnh, eth, third]);
  assert.deepEqual(stepWatchRow(rows, first.id, 1), [btc, first, second, cnh, third, eth]);
  assert.deepEqual(stepWatchRow(rows, second.id, 1), [first, btc, cnh, third, expanded, eth]);
  assert.deepEqual(stepWatchRow(rows, third.id, -1), [first, btc, third, expanded, cnh, eth]);
  assert.deepEqual(stepWatchRow(rows, third.id, 1), [first, btc, expanded, cnh, eth, third]);
  assert.deepEqual(stepWatchRow([btc, first, eth], first.id, -1), [first, btc, eth]);
  assert.deepEqual(stepWatchRow(rows, first.id, -1), rows);
  assert.deepEqual(stepWatchRow([btc, first], first.id, 1), [btc, first]);
  assert.deepEqual(stepWatchRow(rows, eth, 1), rows);
  assert.deepEqual(stepWatchRow([btc, eth], eth, -1), [eth, btc]);
});

test("large layouts preserve every title and quote across a reload", () => {
  const keys = Array.from({ length: 1000 }, (_, i) => "COIN" + i + "-USD");
  const rows: WatchRow[] = keys.flatMap(key => [{ ...first, id: "section:" + key }, key]);
  const storage = memoryStorage();
  saveWatchRows(rows, storage);
  assert.deepEqual(loadWatchRows(keys, storage).map(rowKey), rows.map(rowKey));
});

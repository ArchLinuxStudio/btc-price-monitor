import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { setImmediate } from "node:timers/promises";
import { drawingJournalPrefix, drawingStorageKey } from "../src/chart-drawings.ts";
import { CLOUD_REPORT_KEY, CLOUD_REQUEST_KEY, readCloudReport } from "../src/drawing-cloud-client.ts";
import { setupDrawingSyncSettings } from "../src/drawing-sync-settings.ts";
import { startDrawingSyncWorker } from "../src/drawing-sync-worker.ts";

// Simulate only the storage notifications shared by the settings and monitor windows.
function fixture(t: TestContext, enabled = true) {
  t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
  const values = new Map<string, string>();
  const storage = {
    get length() { return values.size; },
    key: (index: number) => [...values.keys()][index] ?? null,
    getItem: (key: string) => values.get(key) ?? null,
    removeItem: (key: string) => values.delete(key),
    setItem(key: string, value: string) {
      if (values.get(key) === value) return;
      values.set(key, value);
      if (key === CLOUD_REQUEST_KEY || key === CLOUD_REPORT_KEY) notify(key, value);
    },
  };
  const win = Object.assign(new EventTarget(), { localStorage: storage, setTimeout, clearTimeout, setInterval });
  function notify(key: string, newValue: string | null = null) {
    win.dispatchEvent(Object.assign(new Event("storage"), { key, newValue, storageArea: storage }));
  }
  const toggle = Object.assign(new EventTarget(), { checked: false, disabled: true });
  const sync = Object.assign(new EventTarget(), { hidden: true });
  const status = { textContent: "", classList: { toggle() {} } };
  const elements: Record<string, unknown> = {
    "#drawing-sync-page": { hidden: false }, "#drawing-sync-toggle": toggle,
    "#drawing-sync-status": status, "#drawing-sync-now": sync,
  };
  const doc = Object.assign(new EventTarget(), {
    querySelector: (id: string) => elements[id],
    querySelectorAll: () => [],
  });
  for (const [name, value] of Object.entries({ window: win, document: doc, localStorage: storage })) {
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const remote = { pulls: 0, beforePull: async (): Promise<void> => {} };
  async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
    if (command === "set_drawing_sync_enabled") enabled = args?.enabled === true;
    if (command === "get_drawing_sync_config" || command === "set_drawing_sync_enabled") {
      return { enabled, repoId: "15" } as T;
    }
    if (command !== "pull_drawing_cloud") throw new Error("unexpected command " + command);
    remote.pulls++;
    await remote.beforePull();
    return { revision: null, content: null } as T;
  }
  setupDrawingSyncSettings(invoke);
  startDrawingSyncWorker(invoke);
  win.dispatchEvent(new Event("focus"));
  async function tick(delay = 0) {
    t.mock.timers.tick(delay);
    await setImmediate();
  }
  return { win, toggle, sync, status, notify, remote, tick, values };
}

test("enabling sync pulls immediately, manual sync repeats, and opting out stops cloud access", async t => {
  const { toggle, sync, status, remote, tick, values } = fixture(t, false);
  await tick();
  assert.equal(remote.pulls, 0);
  assert.equal(toggle.disabled, false);
  toggle.checked = true;
  toggle.dispatchEvent(new Event("change"));
  await setImmediate();
  await tick();
  assert.equal(remote.pulls, 1);
  assert.equal(toggle.checked, true);
  assert.equal(sync.hidden, false);
  assert.match(status.textContent, /上次同步成功/);
  assert.deepEqual(Object.keys(JSON.parse(values.get(CLOUD_REPORT_KEY)!)).sort(), ["at", "message", "phase", "repoId"]);
  sync.dispatchEvent(new Event("click"));
  await tick();
  assert.equal(remote.pulls, 2);
  toggle.checked = false;
  toggle.dispatchEvent(new Event("change"));
  await setImmediate();
  await tick();
  await tick(300_000);
  await tick(500);
  assert.equal(sync.hidden, true);
  assert.equal(remote.pulls, 2);
  assert.equal(readCloudReport()?.phase, "off");
});

test("startup, reconnect, grouped local edits and idle polling all pull automatically", async t => {
  const { win, notify, remote, status, tick } = fixture(t);
  remote.beforePull = async () => { throw new Error("网络暂时不可用"); };
  await tick();
  assert.equal(remote.pulls, 1);
  assert.equal(status.textContent, "网络暂时不可用");
  remote.beforePull = async () => {};
  win.dispatchEvent(new Event("online"));
  await tick(500);
  assert.equal(remote.pulls, 2);
  assert.match(status.textContent, /上次同步成功/);
  const key = drawingStorageKey("BTC-USD", "coinbase");
  notify(key);
  notify(drawingJournalPrefix("15") + key);
  await tick(3000);
  assert.equal(remote.pulls, 3);
  notify(CLOUD_REQUEST_KEY, JSON.stringify({ action: "restore", repoId: "15", id: "old" }));
  await tick();
  assert.equal(remote.pulls, 3);
  await tick(300_000);
  await tick(500);
  assert.equal(remote.pulls, 4);
});

test("requests during an active pull coalesce into one follow-up", async t => {
  const { remote, sync, tick } = fixture(t);
  let release!: () => void;
  const blocked = new Promise<void>(resolve => { release = resolve; });
  remote.beforePull = () => blocked;
  await tick();
  assert.equal(readCloudReport()?.phase, "syncing");
  sync.dispatchEvent(new Event("click"));
  await tick();
  sync.dispatchEvent(new Event("click"));
  await tick();
  assert.equal(remote.pulls, 1);
  release();
  await setImmediate();
  await tick(500);
  assert.equal(remote.pulls, 2);
  assert.equal(readCloudReport()?.phase, "saved");
});

test("repeated revision changes get one delayed retry and no manual resolution prompt", async t => {
  const { remote, status, tick, sync } = fixture(t);
  remote.beforePull = async () => { throw new Error("CLOUD_CONFLICT"); };
  await tick();
  const firstAttempts = remote.pulls;
  assert.ok(firstAttempts > 0);
  assert.equal(readCloudReport()?.phase, "pending");
  assert.doesNotMatch(status.textContent, /CLOUD_CONFLICT|冲突|副本/);
  await tick(30_000);
  assert.equal(remote.pulls, firstAttempts * 2);
  await tick(30_000);
  assert.equal(remote.pulls, firstAttempts * 2);
  remote.beforePull = async () => {};
  sync.dispatchEvent(new Event("click"));
  await tick();
  assert.equal(readCloudReport()?.phase, "saved");
});

import assert from "node:assert/strict";
import test from "node:test";
import { setupGameCompatibility } from "../src/game-compat.ts";
import { AutostartSettings, type AutostartState } from "../src/settings-state.ts";

function deferred<T>(): {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (reason?: unknown) => void;
} {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}

test("game settings require the visible Windows tab and a confirmed scan result", async t => {
  class Element extends EventTarget {
    hidden = false;
    disabled = false;
    textContent = "";
    value = "";
    classList = { toggle() {} };
    replaceChildren() {}
    setAttribute() {}
    focus() {}
    click(detail = 1) { this.dispatchEvent(Object.assign(new Event("click"), { detail })); }
  }
  const elements = new Map<string, Element>();
  const element = (key: string) => {
    if (!elements.has(key)) elements.set(key, new Element());
    return elements.get(key)!;
  };
  const doc = Object.assign(new EventTarget(), {
    hidden: false, getElementById: element, querySelector: (selector: string) => element(selector.replace(/^#/, "")),
  });
  const win = new EventTarget();
  const nav = { userAgent: "test Linux" };
  for (const [name, value] of Object.entries({ document: doc, window: win, navigator: nav, Option: Element })) {
    const before = Object.getOwnPropertyDescriptor(globalThis, name);
    Object.defineProperty(globalThis, name, { configurable: true, value });
    t.after(() => {
      if (before) Object.defineProperty(globalThis, name, before);
      else Reflect.deleteProperty(globalThis, name);
    });
  }
  const game = {
    id: "ticket", exe: "game.exe", name: "Example", mode: "auto", action: "enable",
    apps: ["game.exe", "game64.exe"], original: null, running: true, note: null,
  };
  const writes: unknown[] = [];
  let reads = 0;
  let fail = false;
  async function invoke<T>(command: string, args?: Record<string, unknown>): Promise<T> {
    if (command === "get_game_compatibility") reads++;
    else {
      assert.equal(command, "set_game_compatibility");
      writes.push(args);
    }
    if (fail) throw "配置已更改";
    return { games: [game], message: null } as T;
  }
  setupGameCompatibility(invoke)();
  assert.equal(reads, 0);
  nav.userAgent = "Windows NT 10.0";
  const panel = element("game-page");
  panel.hidden = true;
  const show = setupGameCompatibility(invoke);
  show();
  win.dispatchEvent(new Event("focus"));
  assert.equal(reads, 0);
  panel.hidden = false;
  show();
  await Promise.resolve();
  assert.equal(reads, 1);
  const button = element("game-action");
  button.click();
  assert.match(element("game-scope").textContent, /game64\.exe/);
  assert.match(element("game-question").textContent, /闪烁、撕裂或卡顿/);
  button.click(2);
  element("game-cancel").click();
  button.click();
  win.dispatchEvent(new Event("blur"));
  assert.ok(element("game-confirm").hidden);
  assert.deepEqual(writes, []);
  button.click();
  button.click();
  button.click();
  await Promise.resolve();
  assert.deepEqual(writes, [{ id: "ticket", action: "enable" }]);
  fail = true;
  element("game-refresh").click();
  await Promise.resolve();
  assert.equal(element("game-status").textContent, "配置已更改");
  assert.equal(button.hidden, true);
  button.click();
  assert.equal(writes.length, 1);
});

test("initialization and refresh read the system without enabling autostart", async () => {
  let enabled = false;
  const writes: boolean[] = [];
  const settings = new AutostartSettings({
    getEnabled: async () => enabled,
    setEnabled: async (value) => { writes.push(value); return value; },
  }, () => {});

  assert.equal(settings.getState().enabled, null);
  await settings.setEnabled(true);
  await settings.refresh();
  assert.equal(settings.getState().enabled, false);
  assert.equal(settings.getState().phase, "ready");
  enabled = true;
  await settings.refresh();
  assert.equal(settings.getState().enabled, true);
  assert.deepEqual(writes, []);
});

test("failed reads keep state unknown and can be retried", async () => {
  let fail = true;
  const settings = new AutostartSettings({
    getEnabled: async () => {
      if (fail) throw new Error("unavailable");
      return false;
    },
    setEnabled: async (value) => value,
  }, () => {});

  await settings.refresh();
  assert.equal(settings.getState().enabled, null);
  assert.equal(settings.getState().phase, "error");
  assert.match(settings.getState().message, /读取/);
  assert.doesNotMatch(settings.getState().message, /unavailable/);
  fail = false;
  await settings.refresh();
  assert.equal(settings.getState().enabled, false);
  assert.equal(settings.getState().phase, "ready");
});

test("a conflicting login task explains where to check it and leaves the switch unknown", async () => {
  const settings = new AutostartSettings({
    getEnabled: async () => { throw new Error("AUTOSTART_TASK_CONFLICT"); },
    setEnabled: async (value) => value,
  }, () => {});

  await settings.refresh();
  assert.equal(settings.getState().enabled, null);
  assert.equal(settings.getState().phase, "error");
  assert.match(settings.getState().message, /任务计划程序.*同名任务/);
});

test("enabling and disabling wait for native confirmation before changing the toggle", async () => {
  const enable = deferred<boolean>();
  const writes: boolean[] = [];
  const updates: AutostartState[] = [];
  const settings = new AutostartSettings({
    getEnabled: async () => false,
    setEnabled: async (value) => {
      writes.push(value);
      return value ? enable.promise : false;
    },
  }, (state) => updates.push(state));

  await settings.refresh();
  const saving = settings.setEnabled(true);
  assert.equal(settings.getState().phase, "saving");
  assert.equal(settings.getState().enabled, false);
  enable.resolve(true);
  await saving;
  assert.equal(settings.getState().enabled, true);
  assert.match(settings.getState().message, /已开启/);
  await settings.setEnabled(false);
  assert.equal(settings.getState().enabled, false);
  assert.match(settings.getState().message, /已关闭/);
  assert.deepEqual(writes, [true, false]);
  assert.equal(updates.filter((state) => state.phase === "saving").length, 2);
});

test("failed writes read the actual state back instead of leaving an optimistic value", async () => {
  let reads = 0;
  const settings = new AutostartSettings({
    getEnabled: async () => { reads += 1; return false; },
    setEnabled: async () => { throw new Error("permission denied"); },
  }, () => {});

  await settings.refresh();
  await settings.setEnabled(true);
  assert.equal(reads, 2);
  assert.equal(settings.getState().enabled, false);
  assert.equal(settings.getState().phase, "error");
  assert.match(settings.getState().message, /当前状态/);
  assert.doesNotMatch(settings.getState().message, /permission denied/);
});

test("a repair error recommends reinstalling on the same drive and uses the system readback", async () => {
  let reads = 0;
  const settings = new AutostartSettings({
    getEnabled: async () => ++reads > 1,
    setEnabled: async () => { throw "AUTOSTART_REPAIR"; },
  }, () => {});

  await settings.refresh();
  await settings.setEnabled(true);
  assert.equal(settings.getState().enabled, true);
  assert.equal(settings.getState().phase, "error");
  assert.match(settings.getState().message, /新版安装包.*重新安装.*无需换盘/);
});

test("a failed readback can explain an unknown write failure without exposing native details", async () => {
  let failRead = false;
  const settings = new AutostartSettings({
    getEnabled: async () => {
      if (failRead) throw "AUTOSTART_ACCESS";
      return false;
    },
    setEnabled: async () => {
      failRead = true;
      throw new Error("AUTOSTART_REPAIR: private path");
    },
  }, () => {});

  await settings.refresh();
  await settings.setEnabled(true);
  assert.equal(settings.getState().enabled, null);
  assert.equal(settings.getState().phase, "error");
  assert.match(settings.getState().message, /权限不足.*管理员/);
  assert.doesNotMatch(settings.getState().message, /private path|AUTOSTART/);
});

test("a partial native failure uses the readback value rather than a stale rollback", async () => {
  let enabled = false;
  const settings = new AutostartSettings({
    getEnabled: async () => enabled,
    setEnabled: async (value) => {
      enabled = value;
      throw new Error("readback failed after write");
    },
  }, () => {});

  await settings.refresh();
  await settings.setEnabled(true);
  assert.equal(settings.getState().enabled, true);
  assert.equal(settings.getState().phase, "error");
});

test("when write and readback both fail, further writes wait for a successful refresh", async () => {
  let failRead = false;
  let writes = 0;
  const settings = new AutostartSettings({
    getEnabled: async () => {
      if (failRead) throw new Error("state unavailable");
      return true;
    },
    setEnabled: async () => {
      writes += 1;
      failRead = true;
      throw new Error("write failed");
    },
  }, () => {});

  await settings.refresh();
  await settings.setEnabled(false);
  assert.equal(settings.getState().enabled, null);
  assert.equal(settings.getState().phase, "error");
  await settings.setEnabled(false);
  assert.equal(writes, 1);
  failRead = false;
  await settings.refresh();
  assert.equal(settings.getState().enabled, true);
  assert.equal(settings.getState().phase, "ready");
});

test("a native readback differing from the requested setting is not reported as success", async () => {
  const settings = new AutostartSettings({
    getEnabled: async () => false,
    setEnabled: async () => false,
  }, () => {});

  await settings.refresh();
  await settings.setEnabled(true);
  assert.equal(settings.getState().enabled, false);
  assert.equal(settings.getState().phase, "error");
  assert.match(settings.getState().message, /未生效/);
});

test("focus refreshes and rapid toggle attempts cannot overlap a read or write", async () => {
  const initial = deferred<boolean>();
  const write = deferred<boolean>();
  let reads = 0;
  const writes: boolean[] = [];
  const settings = new AutostartSettings({
    getEnabled: async () => { reads += 1; return initial.promise; },
    setEnabled: async (value) => { writes.push(value); return write.promise; },
  }, () => {});

  const reading = settings.refresh();
  await settings.refresh();
  await settings.setEnabled(true);
  assert.equal(reads, 1);
  assert.deepEqual(writes, []);
  initial.resolve(false);
  await reading;
  const saving = settings.setEnabled(true);
  await settings.setEnabled(true);
  await settings.setEnabled(false);
  await settings.refresh();
  assert.equal(reads, 1);
  assert.deepEqual(writes, [true]);
  write.resolve(true);
  await saving;
  assert.equal(settings.getState().enabled, true);
  assert.equal(settings.getState().phase, "ready");
});

test("an invalid native response cannot be interpreted as a confirmed disabled state", async () => {
  const settings = new AutostartSettings({
    getEnabled: async () => undefined as unknown as boolean,
    setEnabled: async (value) => value,
  }, () => {});

  await settings.refresh();
  assert.equal(settings.getState().enabled, null);
  assert.equal(settings.getState().phase, "error");
});

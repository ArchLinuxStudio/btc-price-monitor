import { DrawingSync } from "./drawing-sync.js";
import { DRAWING_STORAGE_PREFIX, drawingJournalPrefix } from "./chart-drawing-store.js";
import {
  CLOUD_REPORT_KEY, CLOUD_REQUEST_KEY, cloudError, type CloudReport,
  type DrawingCloudConfig,
} from "./drawing-cloud-client.js";

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

/** The persistent monitor window is the only caller of GitHub read/write commands. */
export function startDrawingSyncWorker(invoke: Invoke): void {
  let storage: Storage;
  try { storage = window.localStorage; } catch { return; }
  let enabled = false;
  let repoId: string | null = null;
  let timer: number | undefined;
  let scheduledAt = 0;
  let running = false;
  let rerun = false;
  let retriedRevision = false;
  const engine = new DrawingSync({
    storage,
    remote: {
      async config() {
        const config = await invoke<DrawingCloudConfig>("get_drawing_sync_config");
        enabled = config.enabled;
        repoId = config.repoId;
        return config;
      },
      pull: id => {
        publish("syncing", "正在与 GitHub 同步…");
        return invoke("pull_drawing_cloud", {repoId: id});
      },
      push: (id, revision, content) => invoke("push_drawing_cloud", {repoId: id, revision, content}),
    },
  });

  function publish(phase: CloudReport["phase"], message: string): void {
    const report: CloudReport = {phase, repoId, at: Date.now(), message};
    try { storage.setItem(CLOUD_REPORT_KEY, JSON.stringify(report)); } catch { /* Local storage unavailable. */ }
  }

  async function run(): Promise<void> {
    if (running) { rerun = true; return; }
    running = true;
    try {
      const result = await engine.run();
      retriedRevision = false;
      enabled = result.enabled;
      repoId = result.repoId;
      if (!enabled) publish("off", "");
      else if (result.pending) {
        publish("pending", "本机有新改动，正在等待下一次同步。");
        schedule(3000);
      } else publish("saved", "已同步");
    } catch (error) {
      // After the engine's immediate retry, allow one delayed attempt. Persistent
      // contention then waits for a normal trigger or the next periodic pull.
      if (String(error).includes("CLOUD_CONFLICT")) {
        publish("pending", "正在等待下一次自动同步。");
        if (!retriedRevision) schedule(30_000);
        retriedRevision = true;
      } else publish("error", cloudError(error));
    } finally {
      running = false;
      if (rerun) { rerun = false; schedule(500); }
    }
  }

  function schedule(delay: number): void {
    const due = performance.now() + delay;
    if (timer !== undefined) {
      if (scheduledAt <= due) return;
      window.clearTimeout(timer);
    }
    scheduledAt = due;
    timer = window.setTimeout(() => { timer = undefined; void run(); }, delay);
  }

  window.addEventListener("storage", event => {
    if (event.storageArea !== storage) return;
    if (enabled && (event.key?.startsWith(DRAWING_STORAGE_PREFIX)
      || (repoId && event.key?.startsWith(drawingJournalPrefix(repoId))))) schedule(3000);
    if (event.key !== CLOUD_REQUEST_KEY || !event.newValue) return;
    try {
      if (JSON.parse(event.newValue)?.action === "sync") schedule(0);
    } catch { /* Ignore invalid cross-window requests. */ }
  });
  window.addEventListener("online", () => { if (enabled) schedule(500); });
  // Receive edits made on another device even when this chart is idle.
  window.setInterval(() => schedule(500), 300_000);
  schedule(0);
}

import { DrawingSync } from "./drawing-sync.js";
import { DRAWING_STORAGE_PREFIX, drawingJournalPrefix } from "./chart-drawings.js";
import {
  CLOUD_REPORT_KEY, CLOUD_REQUEST_KEY, cloudError, type CloudReport, type CloudRequest,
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
  let running = false;
  let rerun = false;
  let restore: Extract<CloudRequest, {action: "restore"}> | undefined;
  let conflicts: CloudReport["conflicts"] = [];
  const engine = new DrawingSync({
    storage,
    remote: {
      async config() {
        const config = await invoke<DrawingCloudConfig>("get_drawing_sync_config");
        enabled = config.enabled;
        if (!enabled || config.repoId !== repoId) conflicts = [];
        repoId = config.repoId;
        return config;
      },
      pull: id => invoke("pull_drawing_cloud", {repoId: id}),
      push: (id, revision, content) => invoke("push_drawing_cloud", {repoId: id, revision, content}),
    },
  });

  function publish(phase: CloudReport["phase"], message: string): void {
    const report: CloudReport = {phase, repoId, at: Date.now(), message, conflicts};
    try { storage.setItem(CLOUD_REPORT_KEY, JSON.stringify(report)); } catch { /* Local storage unavailable. */ }
  }

  async function run(): Promise<void> {
    if (running) { rerun = true; return; }
    running = true;
    const requestedRestore = restore;
    restore = undefined;
    try {
      if (enabled) publish("syncing", "正在与 GitHub 同步…");
      const result = requestedRestore
        ? await engine.restoreConflict(requestedRestore.repoId, requestedRestore.id)
        : await engine.run();
      enabled = result.enabled;
      repoId = result.repoId;
      conflicts = result.conflicts;
      if (!enabled) publish("off", "");
      else if (result.pending) {
        publish("pending", "本机有新改动，正在等待下一次同步。");
        schedule(3000);
      } else publish("saved", "已同步");
    } catch (error) {
      publish("error", cloudError(error));
    } finally {
      running = false;
      if (rerun || restore) { rerun = false; schedule(500); }
    }
  }

  function schedule(delay: number): void {
    if (timer !== undefined) {
      if (delay >= 3000) return;
      window.clearTimeout(timer);
    }
    timer = window.setTimeout(() => { timer = undefined; void run(); }, delay);
  }

  window.addEventListener("storage", event => {
    if (event.storageArea !== storage) return;
    if (enabled && (event.key?.startsWith(DRAWING_STORAGE_PREFIX)
      || (repoId && event.key?.startsWith(drawingJournalPrefix(repoId))))) schedule(3000);
    if (event.key !== CLOUD_REQUEST_KEY || !event.newValue) return;
    try {
      const request = JSON.parse(event.newValue);
      if (request.action === "restore" && typeof request.repoId === "string" && typeof request.id === "string") {
        restore = {action: "restore", repoId: request.repoId, id: request.id};
      } else if (request.action !== "sync") return;
      schedule(0);
    } catch { /* Ignore invalid cross-window requests. */ }
  });
  window.addEventListener("online", () => { if (enabled) schedule(500); });
  // Pull periodically even without edits, so a second device can restore changes.
  window.setInterval(() => schedule(500), 300_000);
  schedule(0);
}

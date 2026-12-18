import {
  CLOUD_REPORT_KEY, cloudError, readCloudReport, requestDrawingSync,
  type CloudReport, type DrawingCloudConfig,
} from "./drawing-cloud-client.js";

type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

export function setupDrawingSyncSettings(invoke: Invoke): void {
  const tabs = document.querySelectorAll<HTMLButtonElement>(".settings-pages button");
  const panel = document.querySelector<HTMLElement>("#drawing-sync-page")!;
  const toggle = document.querySelector<HTMLInputElement>("#drawing-sync-toggle")!;
  const status = document.querySelector<HTMLElement>("#drawing-sync-status")!;
  const sync = document.querySelector<HTMLButtonElement>("#drawing-sync-now")!;
  let config: DrawingCloudConfig | null = null;
  let changing = false;
  let generation = 0;
  let requestedAt = 0;
  let feedback = "";

  function render(): void {
    const latest = readCloudReport();
    const report: CloudReport | null = config?.enabled && latest?.repoId === config.repoId ? latest : null;
    const pending = requestedAt > (report?.at ?? 0);
    toggle.checked = config?.enabled === true;
    toggle.disabled = changing || !config;
    sync.hidden = changing || (!!config && !config.enabled);
    sync.textContent = config ? "立即同步" : "重新读取";
    status.classList.toggle("is-error", Boolean(feedback || (!pending && report?.phase === "error")));
    if (feedback) status.textContent = feedback;
    else if (changing) status.textContent = "正在更新同步设置…";
    else if (!config) status.textContent = "正在读取同步设置…";
    else if (!config.enabled) status.textContent = "已关闭。画线继续保存在本机。";
    else if (pending || !report || report.phase === "off") status.textContent = "等待同步…";
    else if (report.phase === "saved") status.textContent = "上次同步成功 · " + new Date(report.at).toLocaleString();
    else status.textContent = report.message;
  }

  function notifyWorker(): void {
    try {
      requestedAt = Date.now();
      requestDrawingSync();
      feedback = "";
    } catch { feedback = "本机存储不可用，无法通知同步。"; }
  }

  async function refresh(): Promise<void> {
    if (changing || panel.hidden) return;
    const current = ++generation;
    try {
      const result = await invoke<DrawingCloudConfig>("get_drawing_sync_config");
      if (current !== generation) return;
      config = result;
      feedback = "";
    } catch (error) {
      if (current !== generation) return;
      config = null;
      feedback = cloudError(error);
    }
    render();
  }

  toggle.addEventListener("change", async () => {
    if (!config || changing) return;
    const enabled = toggle.checked;
    generation++;
    changing = true;
    feedback = "";
    render();
    try {
      config = await invoke<DrawingCloudConfig>("set_drawing_sync_enabled", {enabled});
      notifyWorker();
    } catch (error) { feedback = cloudError(error); }
    finally { changing = false; render(); }
  });
  tabs.forEach(tab => tab.addEventListener("click", () => {
    for (const button of tabs) {
      const active = tab === button;
      button.setAttribute("aria-pressed", String(active));
      document.getElementById(button.getAttribute("aria-controls")!)!.hidden = !active;
    }
    if (!panel.hidden) { render(); void refresh(); }
  }));
  sync.addEventListener("click", () => {
    if (!config) void refresh();
    else if (config.enabled) { notifyWorker(); render(); }
  });
  window.addEventListener("storage", e => { if (e.key === CLOUD_REPORT_KEY && !panel.hidden) render(); });
  window.addEventListener("focus", () => void refresh());
  document.addEventListener("visibilitychange", () => { if (!document.hidden) void refresh(); });
}

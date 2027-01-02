import {
  formatFanRpm,
  formatNetworkRate,
  formatTemperature,
  formatUsage,
  MetricIndicators,
  SystemMetricsPoller,
} from "./system-metrics.js";
import type { MetricKey, SystemMetrics } from "./system-metrics.js";
import type { MonitorElements } from "./monitor-elements.js";
import { getTauriInvoke } from "./monitor-window.js";

type MetricElements = Pick<MonitorElements,
  "systemUpload" | "uploadRate" | "systemDownload" | "downloadRate"
  | "systemCpu" | "cpuUsage" | "cpuTemperature" | "systemMemory" | "memoryUsage" | "memoryTemperature"
  | "systemGpu" | "gpuUsage" | "gpuTemperature" | "systemCpuFan" | "cpuFanRpm" | "systemGpuFan" | "gpuFanRpm"
>;

export function createSystemMetricsPoller(elements: MetricElements): SystemMetricsPoller {
  const metricIndicators = new MetricIndicators();

  function renderSystemMetrics(metrics: SystemMetrics | null): void {
    function reading(element: HTMLElement, key: MetricKey, format: (value: number | null) => string): string {
      const state = metricIndicators.state(key, metrics);
      const formatted = format(metrics?.[key] ?? null);
      element.textContent = format === formatNetworkRate ? formatted.replace(" ", "") : formatted;
      element.dataset.state = state;
      if (state === "lost") return "读数中断";
      if (state === "missing") return "暂无数据";
      if (state === "warning") return `${formatted}，偏高`;
      if (state === "critical") return `${formatted}，请注意`;
      return formatted;
    }

    const upload = reading(elements.uploadRate, "uploadBytesPerSecond", formatNetworkRate);
    const download = reading(elements.downloadRate, "downloadBytesPerSecond", formatNetworkRate);
    elements.systemUpload.setAttribute("aria-label", `本机上传速率 ${upload}`);
    elements.systemDownload.setAttribute("aria-label", `本机下载速率 ${download}`);

    const hardware = [
      ["cpu", "CPU", elements.systemCpu, elements.cpuUsage, elements.cpuTemperature],
      ["memory", "内存", elements.systemMemory, elements.memoryUsage, elements.memoryTemperature],
      ["gpu", "显卡", elements.systemGpu, elements.gpuUsage, elements.gpuTemperature],
    ] as const;
    for (const [key, name, group, usage, temperature] of hardware) {
      const percent = reading(usage, `${key}UsagePercent`, formatUsage);
      const degrees = reading(temperature, `${key}TemperatureC`, formatTemperature);
      group.setAttribute("aria-label", `${name}使用率 ${percent}，温度 ${degrees}`);
    }

    const cpuFan = reading(elements.cpuFanRpm, "cpuFanRpm", formatFanRpm);
    const gpuFan = reading(elements.gpuFanRpm, "gpuFanRpm", formatFanRpm);
    elements.systemCpuFan.setAttribute("aria-label", `CPU 风扇转速 ${cpuFan}`);
    elements.systemGpuFan.setAttribute("aria-label", `显卡风扇转速 ${gpuFan}`);
  }

  return new SystemMetricsPoller({
    read: async () => {
      const invoke = getTauriInvoke();
      return invoke ? invoke("get_system_metrics") : null;
    },
    onChange: renderSystemMetrics,
  });
}

interface StockSession {
  start: number;
  end: number;
  reason: string | null;
}

function currentSession(value: unknown, now: number): value is StockSession {
  if (!value || typeof value !== "object") return false;
  const { start, end, reason } = value as Partial<StockSession>;
  return typeof start === "number" && Number.isSafeInteger(start) && start <= now
    && typeof end === "number" && Number.isSafeInteger(end) && now < end
    && (reason === null || (typeof reason === "string" && reason.length > 0));
}

export function createUsSessionIndicator(
  { usSession: light, usSessionHint: hint }: Pick<MonitorElements, "usSession" | "usSessionHint">,
  read = async (): Promise<unknown> => getTauriInvoke()?.("get_us_stock_session"),
) {
  const doc = light.ownerDocument;
  let session: StockSession | null = null;
  let pending = false;
  let inspecting = false;

  function dismissOutside(event: PointerEvent) {
    if (event.target !== light || event.buttons) hide();
  }
  function show() {
    inspecting = true;
    hint.hidden = !session?.reason;
    doc.addEventListener("pointermove", dismissOutside, true);
  }
  function hide() {
    inspecting = false;
    hint.hidden = true;
    doc.removeEventListener("pointermove", dismissOutside, true);
  }
  light.addEventListener("pointerenter", event => {
    if (event.pointerType !== "touch" && !event.buttons) show();
  });
  light.addEventListener("pointerleave", hide);
  // WebView activation can restore the first tab stop after a title-bar click.
  // Only a Tab released on the lamp represents deliberate keyboard navigation.
  light.addEventListener("keyup", event => {
    if (event.key === "Tab" && !event.altKey && !event.ctrlKey && !event.metaKey) show();
  });
  light.addEventListener("blur", hide);
  doc.addEventListener("pointerdown", hide, true);
  doc.addEventListener("pointercancel", hide, true);
  doc.defaultView?.addEventListener("blur", hide);
  doc.addEventListener("keydown", event => {
    if (event.key === "Escape") hide();
  });

  // The clock already ticks on second boundaries. Read the calendar only on
  // first use, a session change or a clock correction outside the cached range.
  async function refresh(now: number): Promise<void> {
    if (pending || (session && session.start <= now && now < session.end)) return;
    pending = true;
    try {
      const value = await read();
      session = currentSession(value, Date.now()) ? value : null;
    } catch {
      session = null;
    } finally {
      pending = false;
    }
    light.dataset.state = !session ? "unknown" : session.reason ? "closed" : "open";
    light.textContent = !session ? "—" : session.reason ? "休市" : "开市";
    hint.textContent = session?.reason ?? "";
    light.setAttribute("aria-label", !session ? "美股开盘状态暂不可用"
      : session.reason ? `美股常规时段未开盘，${session.reason}` : "美股常规时段已开盘");
    hint.hidden = !inspecting || !session?.reason;
  }
  return { refresh, hide };
}

export function startWatchlistClock(
  elements: Pick<MonitorElements, "watchlistClock" | "watchlistDate" | "usSession" | "usSessionHint">,
  refreshQuoteTime: () => void,
): void {
  const indicator = createUsSessionIndicator(elements);
  let clockTimer: number | undefined;
  function tickWatchlistClock(): void {
    window.clearTimeout(clockTimer);
    if (document.hidden) return indicator.hide();
    const now = new Date();
    void indicator.refresh(now.getTime());
    const time = now.toTimeString().slice(0, 8);
    elements.watchlistClock.textContent = time;
    elements.watchlistClock.setAttribute("aria-label", `本地时间 ${time}`);
    const month = String(now.getMonth() + 1).padStart(2, "0");
    const day = String(now.getDate()).padStart(2, "0");
    const weekday = "日一二三四五六"[now.getDay()];
    const date = `${now.getFullYear()}-${month}-${day}`;
    if (elements.watchlistDate.dateTime !== date) {
      elements.watchlistDate.dateTime = date;
      elements.watchlistDate.textContent = `${month}/${day}/周${weekday}`;
      elements.watchlistDate.setAttribute("aria-label", `${month}月${day}日，星期${weekday}`);
    }
    refreshQuoteTime();
    clockTimer = window.setTimeout(tickWatchlistClock, 1_000 - now.getMilliseconds());
  }

  document.addEventListener("visibilitychange", tickWatchlistClock);
  tickWatchlistClock();
}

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

export function startWatchlistClock(
  elements: Pick<MonitorElements, "watchlistClock" | "watchlistDate">,
  refreshQuoteTime: () => void,
): void {
  let clockTimer: number | undefined;
  function tickWatchlistClock(): void {
    window.clearTimeout(clockTimer);
    if (document.hidden) return;
    const now = new Date();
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

import {
  CHART_TIME_ZONES,
  CHART_TIME_ZONE_STORAGE_KEY,
  DEFAULT_CHART_TIME_ZONE,
  createChartTimeFormatter,
  resolveChartTimeZone,
} from "./chart-timezone.js";

function readTimeZone(): string {
  try {
    return resolveChartTimeZone(localStorage.getItem(CHART_TIME_ZONE_STORAGE_KEY));
  } catch {
    return DEFAULT_CHART_TIME_ZONE;
  }
}

export function createChartClock(onDisplayChange: () => void, onTick: (now: number) => void) {
  const clock = document.querySelector<HTMLTimeElement>("#chart-clock")!;
  const offset = document.querySelector<HTMLElement>("#chart-timezone-offset")!;
  const picker = document.querySelector<HTMLSelectElement>("#chart-timezone")!;
  for (const { id, label } of CHART_TIME_ZONES) {
    picker.add(new Option(label, id));
  }
  picker.value = readTimeZone();
  let formatter = createChartTimeFormatter(picker.value);
  let timer: number | undefined;
  let pixelRatio = window.devicePixelRatio;

  function stop(): void {
    window.clearTimeout(timer);
    timer = undefined;
  }

  function tick(): void {
    stop();
    if (document.hidden) return;
    // Some WebViews change density without firing resize or resolution events.
    // Reuse the visible clock tick as a fallback without another polling timer.
    if (pixelRatio !== window.devicePixelRatio) {
      pixelRatio = window.devicePixelRatio;
      onDisplayChange();
    }
    const now = Date.now();
    onTick(now);
    clock.textContent = formatter.clock(now);
    offset.textContent = `(${formatter.offset(now)})`;
    timer = window.setTimeout(tick, 1000 - (now % 1000));
  }

  picker.addEventListener("change", () => {
    formatter = createChartTimeFormatter(picker.value);
    try {
      localStorage.setItem(CHART_TIME_ZONE_STORAGE_KEY, picker.value);
    } catch {
      // This chart can still use the selection when persistent storage is unavailable.
    }
    tick();
    onDisplayChange();
  });
  document.addEventListener("visibilitychange", tick);
  window.addEventListener("pagehide", stop);
  window.addEventListener("pageshow", tick);
  tick();

  return { get formatter() { return formatter; } };
}

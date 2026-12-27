import type { CandleInterval, CandleIntervalOption } from "./candle-intervals.js";

/** Shared positioning and keyboard behavior for disclosures in the chart chrome. */
export function bindChartMenu(toggle: HTMLButtonElement, panel: HTMLElement, side: "below" | "right") {
  function close(restoreFocus = false): void {
    if (panel.hidden) return;
    panel.hidden = true;
    toggle.setAttribute("aria-expanded", "false");
    if (restoreFocus) toggle.focus({ preventScroll: true });
  }

  function position(): void {
    if (panel.hidden) return;
    const anchor = toggle.getBoundingClientRect();
    const margin = 5;
    const top = side === "right" ? anchor.top : anchor.bottom + margin;
    const left = side === "right" ? anchor.right + margin : anchor.left;
    const availableHeight = window.innerHeight - (side === "right" ? margin : top) - margin;
    panel.style.maxHeight = Math.max(32, availableHeight) + "px";
    panel.style.top = Math.max(margin, Math.min(top, window.innerHeight - panel.offsetHeight - margin)) + "px";
    panel.style.left = Math.max(margin, Math.min(left, window.innerWidth - panel.offsetWidth - margin)) + "px";
  }

  function open(): void {
    if (toggle.disabled) return;
    panel.hidden = false;
    toggle.setAttribute("aria-expanded", "true");
    position();
    (panel.querySelector<HTMLButtonElement>('button:enabled[aria-pressed="true"]')
      ?? panel.querySelector<HTMLButtonElement>("button:enabled"))?.focus();
  }

  toggle.addEventListener("click", () => panel.hidden ? open() : close());
  toggle.addEventListener("keydown", event => {
    if (event.key !== "ArrowDown" && !(side === "right" && event.key === "ArrowRight")) return;
    event.preventDefault();
    open();
  });
  panel.addEventListener("keydown", event => {
    const items = Array.from(panel.querySelectorAll<HTMLButtonElement>("button:enabled"));
    const index = items.findIndex(button => button === event.target);
    if (index < 0) return;
    let next: number;
    switch (event.key) {
      case "ArrowDown": next = (index + 1) % items.length; break;
      case "ArrowUp": next = (index + items.length - 1) % items.length; break;
      case "Home": next = 0; break;
      case "End": next = items.length - 1; break;
      default: return;
    }
    event.preventDefault();
    items[next].focus();
  });
  const dismissOutside = (event: Event): void => {
    if (event.target instanceof Node && !panel.contains(event.target) && !toggle.contains(event.target)) close();
  };
  document.addEventListener("pointerdown", dismissOutside, true);
  document.addEventListener("focusin", dismissOutside);
  window.addEventListener("keydown", event => {
    if (!panel.hidden && event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      close(true);
    }
  }, true);
  window.addEventListener("resize", position);
  toggle.closest("nav")?.addEventListener("scroll", position);
  window.addEventListener("blur", () => close());
  return { close };
}

export function bindChartTheme(button: HTMLButtonElement, redraw: () => void): void {
  const key = "crypto-top.chart-theme.v1";
  let theme: "dark" | "light" = "dark";
  try { if (localStorage.getItem(key) === "light") theme = "light"; } catch { /* Use the default palette. */ }
  function apply(): void {
    document.documentElement.dataset.theme = theme;
    button.setAttribute("aria-label", theme === "light" ? "切换到深色主题" : "切换到浅色主题");
  }
  apply();
  button.addEventListener("click", () => {
    theme = theme === "light" ? "dark" : "light";
    apply();
    try { localStorage.setItem(key, theme); } catch { /* Session only. */ }
    redraw();
  });
}

export function createChartToolbar(
  selectInterval: (value: CandleInterval) => void,
  selectStyle: (style: "candles" | "line") => void,
  redraw: () => void,
) {
  bindChartTheme(document.querySelector<HTMLButtonElement>("#chart-theme-toggle")!, redraw);
  const intervalToggle = document.querySelector<HTMLButtonElement>("#interval-menu-toggle")!;
  const intervalPanel = document.querySelector<HTMLElement>("#interval-options")!;
  const currentInterval = document.querySelector<HTMLElement>("#current-menu-interval")!;
  const intervalMenu = bindChartMenu(intervalToggle, intervalPanel, "below");
  const quick = Array.from(document.querySelectorAll<HTMLButtonElement>("#interval-toolbar [data-interval]"));
  const styleToggle = document.querySelector<HTMLButtonElement>("#chart-style-toggle")!;
  const stylePanel = document.querySelector<HTMLElement>("#chart-style-options")!;
  const styleMenu = bindChartMenu(styleToggle, stylePanel, "below");
  const styleButtons = stylePanel.querySelectorAll<HTMLButtonElement>("[data-chart-style]");
  for (const button of styleButtons) {
    button.addEventListener("click", () => {
      const style = button.dataset.chartStyle;
      if (style !== "line" && style !== "candles") return;
      for (const item of styleButtons) item.setAttribute("aria-pressed", String(item === button));
      styleToggle.replaceChildren(...Array.from(button.children, element => element.cloneNode(true)));
      styleToggle.setAttribute("aria-label", "图表类型：" + button.textContent?.trim());
      styleMenu.close(true);
      selectStyle(style);
    });
  }

  bindChartMenu(document.querySelector<HTMLButtonElement>("#chart-display-toggle")!,
    document.querySelector<HTMLElement>("#chart-display-options")!, "below");

  const grid = { horizontal: true, vertical: true };
  for (const axis of ["horizontal", "vertical"] as const) {
    const button = document.querySelector<HTMLButtonElement>(`#toggle-${axis}-grid`)!;
    const key = `crypto-top.chart-grid.${axis}.v1`;
    try { grid[axis] = localStorage.getItem(key) !== "off"; } catch { /* Use the visible grid by default. */ }
    button.setAttribute("aria-pressed", String(grid[axis]));
    button.addEventListener("click", () => {
      grid[axis] = !grid[axis];
      button.setAttribute("aria-pressed", String(grid[axis]));
      try { localStorage.setItem(key, grid[axis] ? "on" : "off"); } catch { /* The chart can still redraw. */ }
      redraw();
    });
  }

  const ohlcToggle = document.querySelector<HTMLButtonElement>("#toggle-ohlc")!;
  const volumeToggle = document.querySelector<HTMLButtonElement>("#toggle-volume")!;
  const volumeKey = "crypto-top.chart-volume.v1";
  let volumeVisible = true;
  try { volumeVisible = localStorage.getItem(volumeKey) !== "off"; } catch { /* Optional preference. */ }
  volumeToggle.setAttribute("aria-pressed", String(volumeVisible));
  volumeToggle.addEventListener("click", () => {
    volumeVisible = !volumeVisible;
    volumeToggle.setAttribute("aria-pressed", String(volumeVisible));
    try { localStorage.setItem(volumeKey, volumeVisible ? "on" : "off"); } catch { /* Keep the session preference. */ }
    redraw();
  });
  const stage = document.querySelector<HTMLElement>("#chart-stage")!;
  ohlcToggle.addEventListener("click", () => {
    const hidden = stage.classList.toggle("hide-ohlc");
    ohlcToggle.setAttribute("aria-pressed", String(!hidden));
    redraw();
  });

  return {
    grid,
    get volumeVisible() { return !volumeToggle.hidden && volumeVisible; },
    setVolumeAvailable(available: boolean): void {
      volumeToggle.hidden = !available;
      volumeToggle.disabled = !available;
    },
    setIntervals(supported: readonly CandleIntervalOption[], selected: CandleInterval): void {
      intervalMenu.close();
      intervalToggle.disabled = supported.length === 0;
      currentInterval.textContent = supported.length && !quick.some(button => button.dataset.interval === selected)
        ? selected : "";
      const fragment = document.createDocumentFragment();
      let lastGroup = "";
      for (const { value, label } of supported) {
        const group = value.endsWith("m") ? "分钟" : value.endsWith("h") ? "小时" : "天和周";
        if (lastGroup !== group) {
          const heading = document.createElement("div");
          heading.className = "tool-popup-heading";
          heading.textContent = group;
          fragment.append(heading);
          lastGroup = group;
        }
        const button = document.createElement("button");
        button.type = "button";
        button.dataset.menuInterval = value;
        button.textContent = label.replace("分", "分钟");
        button.setAttribute("aria-pressed", String(value === selected));
        button.addEventListener("click", () => {
          intervalMenu.close(true);
          selectInterval(value);
        });
        fragment.append(button);
      }
      intervalPanel.replaceChildren(fragment);
    },
  };
}

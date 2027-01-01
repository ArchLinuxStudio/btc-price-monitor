import { chartIntervalLabel, type CandleInterval, type CandleIntervalOption } from "./candle-intervals.js";
import { isChartStyle, type ChartStyle } from "./chart-style.js";
import { bindIntervalFavorites, createIntervalFavorites } from "./chart-interval-favorites.js";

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
    if (!(event.target instanceof HTMLButtonElement)) return;
    // Up and down stay in the same column of a two-button row.
    const row = event.target.closest(".drawing-favorite-row, .interval-favorite-row");
    if (row && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
      event.preventDefault();
      row.querySelector<HTMLButtonElement>(event.key === "ArrowRight" ? "button:last-child" : "button:first-child")?.focus();
      return;
    }
    const star = "[data-favorite-toggle], [data-favorite-interval]";
    const starColumn = event.target.matches(star);
    const items = Array.from(panel.querySelectorAll<HTMLButtonElement>("button:enabled"))
      .filter(item => item.matches(star) === starColumn);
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

export function bindChartStyle(
  toggle: HTMLButtonElement,
  buttons: readonly HTMLButtonElement[],
  selectStyle: (style: ChartStyle) => void,
  closeMenu: (restoreFocus: boolean) => void,
): void {
  const key = "crypto-top.chart-style.v1";
  let saved: string | null = null;
  try { saved = localStorage.getItem(key); } catch { /* Start with the default candles. */ }
  for (const button of buttons) {
    const style = button.dataset.chartStyle;
    if (!isChartStyle(style)) continue;
    const apply = () => {
      for (const item of buttons) item.setAttribute("aria-pressed", String(item === button));
      toggle.replaceChildren(...Array.from(button.children, element => element.cloneNode(true)));
      toggle.setAttribute("aria-label", "图表类型：" + button.textContent?.trim());
      selectStyle(style);
    };
    if (style === saved && style !== "candles") apply();
    button.addEventListener("click", () => {
      closeMenu(true);
      apply();
      try { localStorage.setItem(key, style); } catch { /* Session only. */ }
    });
  }
}

export function createChartToolbar(
  selectInterval: (value: CandleInterval) => void,
  selectStyle: (style: ChartStyle) => void,
  redraw: () => void,
) {
  bindChartTheme(document.querySelector<HTMLButtonElement>("#chart-theme-toggle")!, redraw);
  const intervalToggle = document.querySelector<HTMLButtonElement>("#interval-menu-toggle")!;
  const intervalPanel = document.querySelector<HTMLElement>("#interval-options")!;
  const currentInterval = document.querySelector<HTMLElement>("#current-menu-interval")!;
  const intervalMenu = bindChartMenu(intervalToggle, intervalPanel, "below");
  const favoritesFor = createIntervalFavorites();
  const styleToggle = document.querySelector<HTMLButtonElement>("#chart-style-toggle")!;
  const stylePanel = document.querySelector<HTMLElement>("#chart-style-options")!;
  const styleMenu = bindChartMenu(styleToggle, stylePanel, "below");
  const styleButtons = Array.from(stylePanel.querySelectorAll<HTMLButtonElement>("[data-chart-style]"));
  bindChartStyle(styleToggle, styleButtons, selectStyle, styleMenu.close);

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

  function bindVisibility(name: string, fallback: boolean) {
    const toggle = document.querySelector<HTMLButtonElement>("#toggle-" + name)!;
    const key = "crypto-top.chart-" + name + ".v1";
    let enabled = fallback;
    try {
      const stored = localStorage.getItem(key);
      if (stored === "on" || stored === "off") enabled = stored === "on";
    } catch { /* Defaults are usable without local storage. */ }
    toggle.setAttribute("aria-pressed", String(enabled));
    toggle.addEventListener("click", () => {
      enabled = !enabled;
      toggle.setAttribute("aria-pressed", String(enabled));
      try { localStorage.setItem(key, enabled ? "on" : "off"); } catch { /* Session only. */ }
      redraw();
    });
    return { toggle, get visible() { return enabled && !toggle.hidden; } };
  }
  const countdown = bindVisibility("countdown", true);
  const rangeMarks = bindVisibility("range-marks", false);
  const mean = bindVisibility("mean", false);
  const periodBreaks = bindVisibility("period-breaks", false);
  const watermark = bindVisibility("watermark", false);
  const reference = bindVisibility("reference-history", true);
  const ohlcToggle = document.querySelector<HTMLButtonElement>("#toggle-ohlc")!;
  const volume = bindVisibility("volume", true);
  const stage = document.querySelector<HTMLElement>("#chart-stage")!;
  ohlcToggle.addEventListener("click", () => {
    const hidden = stage.classList.toggle("hide-ohlc");
    ohlcToggle.setAttribute("aria-pressed", String(!hidden));
    redraw();
  });

  return {
    grid,
    get referenceHistory() { return reference.visible; },
    setReferenceAvailable(available: boolean): void {
      reference.toggle.hidden = !available;
      reference.toggle.disabled = !available;
    },
    get countdownVisible() { return countdown.visible; },
    get rangeMarksVisible() { return rangeMarks.visible; },
    get meanVisible() { return mean.visible; },
    get periodBreaksVisible() { return periodBreaks.visible; },
    get watermarkVisible() { return watermark.visible; },
    get volumeVisible() { return volume.visible; },
    setVolumeAvailable(available: boolean): void {
      volume.toggle.hidden = !available;
      volume.toggle.disabled = !available;
    },
    setIntervals(supported: readonly CandleIntervalOption[], selected: CandleInterval, quick: readonly HTMLButtonElement[]): void {
      intervalMenu.close();
      intervalToggle.disabled = supported.length === 0;
      intervalToggle.setAttribute("aria-label", supported.length ? "选择 K 线周期，当前 " + chartIntervalLabel(selected) : "选择 K 线周期");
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
      const typeInterval = document.createElement("button");
      typeInterval.id = "type-interval";
      typeInterval.type = "button";
      typeInterval.setAttribute("aria-haspopup", "dialog");
      typeInterval.setAttribute("aria-controls", "quick-interval-dialog");
      typeInterval.textContent = "输入周期";
      fragment.append(typeInterval);
      intervalPanel.replaceChildren(fragment);
      bindIntervalFavorites(intervalPanel, quick, currentInterval, favoritesFor(supported), selected);
    },
  };
}

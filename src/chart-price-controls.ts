import {
  zoomPriceRange, type ChartPriceRange, type PriceScaleMode,
} from "./chart-price-scale.js";
import type { RelativeMode } from "./chart-price-axis.js";

const modeKey = "crypto-top.chart-price-scale.v1";
type AxisMode = PriceScaleMode | RelativeMode;

function loadMode(): AxisMode {
  try {
    const mode = localStorage.getItem(modeKey);
    return mode === "log" || mode === "percent" || mode === "indexed" ? mode : "linear";
  } catch { return "linear"; }
}

export class ChartPriceControls {
  private readonly axis = document.querySelector<HTMLElement>("#price-axis-drag")!;
  private readonly auto = document.querySelector<HTMLButtonElement>("#price-scale-auto")!;
  private readonly log = document.querySelector<HTMLButtonElement>("#price-scale-log")!;
  private readonly percent = document.querySelector<HTMLButtonElement>("#price-scale-percent")!;
  private readonly menu = document.querySelector<HTMLElement>("#price-scale-menu")!;
  private readonly menuAuto = document.querySelector<HTMLButtonElement>("#price-menu-auto")!;
  private readonly menuLinear = document.querySelector<HTMLButtonElement>("#price-menu-linear")!;
  private readonly menuLog = document.querySelector<HTMLButtonElement>("#price-menu-log")!;
  private readonly menuPercent = document.querySelector<HTMLButtonElement>("#price-menu-percent")!;
  private readonly menuIndexed = document.querySelector<HTMLButtonElement>("#price-menu-indexed")!;
  private readonly items = [this.menuAuto, this.menuLinear, this.menuPercent, this.menuIndexed, this.menuLog];
  private drag: { id: number; startY: number; height: number; top: number; range: ChartPriceRange } | null = null;
  private currentMode = loadMode();
  private lockedRange: ChartPriceRange | null = null;

  get mode(): PriceScaleMode { return this.currentMode === "log" ? "log" : "linear"; }
  get relativeMode(): RelativeMode | undefined {
    return this.currentMode === "percent" || this.currentMode === "indexed" ? this.currentMode : undefined;
  }
  get manualRange(): ChartPriceRange | null { return this.lockedRange; }

  constructor(getRendered: () => ChartPriceRange | null, redraw: () => void) {
    this.getRendered = getRendered;
    this.redraw = redraw;
    this.auto.addEventListener("click", () => this.toggleAuto());
    this.log.addEventListener("click", () => this.toggleLog());
    this.percent.addEventListener("click", () => this.togglePercent());
    this.menuAuto.addEventListener("click", () => { this.toggleAuto(); this.closeMenu(true); });
    this.menuLinear.addEventListener("click", () => { this.setMode("linear"); this.closeMenu(true); });
    this.menuLog.addEventListener("click", () => { this.setMode("log"); this.closeMenu(true); });
    this.menuPercent.addEventListener("click", () => { this.setMode("percent"); this.closeMenu(true); });
    this.menuIndexed.addEventListener("click", () => { this.setMode("indexed"); this.closeMenu(true); });
    this.axis.addEventListener("pointerdown", event => {
      const range = this.range();
      if (!range || !event.isPrimary || event.button !== 0) return;
      const { top, height } = this.axis.getBoundingClientRect();
      if (height < 1) return;
      try { this.axis.setPointerCapture(event.pointerId); } catch { return; }
      this.drag = { id: event.pointerId, startY: event.clientY, range, top, height };
      this.axis.focus({ preventScroll: true });
      event.preventDefault();
    });
    this.axis.addEventListener("pointermove", event => {
      const drag = this.drag;
      if (!drag || event.pointerId !== drag.id) return;
      if (event.clientY === drag.startY && !this.lockedRange) return;
      // TradingView scales about the range midpoint, with a soft margin below the axis.
      const bottom = drag.top + drag.height;
      const margin = drag.height * 0.2;
      const factor = (bottom - drag.startY + margin) / (Math.max(0, bottom - event.clientY) + margin);
      this.setManualRange(zoomPriceRange(drag.range, Math.max(0.1, factor)));
    });
    const finishDrag = (event: PointerEvent) => {
      if (this.drag?.id === event.pointerId) this.endDrag();
    };
    this.axis.addEventListener("pointerup", finishDrag);
    this.axis.addEventListener("pointercancel", finishDrag);
    this.axis.addEventListener("lostpointercapture", finishDrag);
    this.axis.addEventListener("dblclick", event => {
      event.preventDefault();
      this.reset();
    });
    this.axis.addEventListener("wheel", event => {
      const range = this.range();
      if (!range || !event.deltaY) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? this.axis.clientHeight : 1;
      const pixels = Math.max(-240, Math.min(240, event.deltaY * unit));
      this.setManualRange(zoomPriceRange(range, Math.exp(pixels * 0.002)));
    }, { passive: false });
    this.axis.addEventListener("contextmenu", event => {
      event.preventDefault();
      this.openMenu(event.clientX, event.clientY);
    });
    this.axis.addEventListener("keydown", event => {
      if (event.key === "ContextMenu" || (event.key === "F10" && event.shiftKey)) {
        event.preventDefault();
        const rect = this.axis.getBoundingClientRect();
        this.openMenu(rect.left, rect.top + rect.height / 2);
        return;
      }
      const range = this.range();
      if (!range || event.altKey || event.ctrlKey || event.metaKey) return;
      if (event.key === "Home") this.reset();
      else if (event.key === "ArrowUp" || event.key === "ArrowDown") {
        this.setManualRange(zoomPriceRange(range, event.key === "ArrowUp" ? 1 / 1.2 : 1.2));
      } else return;
      event.preventDefault();
    });
    this.menu.addEventListener("keydown", event => {
      if (event.key === "Escape" || event.key === "Tab") {
        this.closeMenu(true);
        if (event.key === "Escape") { event.preventDefault(); event.stopPropagation(); }
        return;
      }
      let index = this.items.indexOf(document.activeElement as HTMLButtonElement);
      switch (event.key) {
        case "ArrowDown": index++; break;
        case "ArrowUp": index--; break;
        case "Home": index = 0; break;
        case "End": index = this.items.length - 1; break;
        default: return;
      }
      event.preventDefault();
      this.items[(index + this.items.length) % this.items.length].focus();
    });
    this.menu.addEventListener("contextmenu", event => event.preventDefault());
    const dismissOutside = (event: Event) => {
      if (!this.menu.hidden && event.target instanceof Node && !this.menu.contains(event.target)) {
        this.closeMenu();
      }
    };
    document.addEventListener("pointerdown", dismissOutside, true);
    document.addEventListener("focusin", dismissOutside);
    window.addEventListener("resize", () => this.cancel());
    this.setAvailable(false);
    this.syncButtons();
  }

  private readonly getRendered: () => ChartPriceRange | null;
  private readonly redraw: () => void;

  setAvailable(enabled: boolean): void {
    this.auto.disabled = !enabled;
    this.log.disabled = !enabled;
    this.percent.disabled = !enabled;
    this.axis.tabIndex = enabled ? 0 : -1;
    this.axis.setAttribute("aria-disabled", String(!enabled));
    if (!enabled) this.cancel();
  }

  private range(): ChartPriceRange | null {
    if (this.auto.disabled) return null;
    const range = this.lockedRange ?? this.getRendered();
    return range && range.mode === this.mode ? range : null;
  }

  private syncButtons(): void {
    const auto = String(this.lockedRange === null);
    const log = String(this.mode === "log");
    this.auto.setAttribute("aria-pressed", auto);
    this.log.setAttribute("aria-pressed", log);
    this.menuAuto.setAttribute("aria-checked", auto);
    this.percent.setAttribute("aria-pressed", String(this.currentMode === "percent"));
    this.menuLinear.setAttribute("aria-checked", String(this.currentMode === "linear"));
    this.menuPercent.setAttribute("aria-checked", String(this.currentMode === "percent"));
    this.menuIndexed.setAttribute("aria-checked", String(this.currentMode === "indexed"));
    this.menuLog.setAttribute("aria-checked", log);
  }

  setManualRange(range: ChartPriceRange): void {
    const wasAuto = this.lockedRange === null;
    this.lockedRange = { low: range.low, high: range.high, mode: this.mode };
    if (wasAuto) this.syncButtons();
    this.redraw();
  }

  reset(): void {
    this.endDrag();
    if (!this.lockedRange) return;
    this.lockedRange = null;
    this.syncButtons();
    this.redraw();
  }

  private toggleAuto(): void {
    if (this.lockedRange) this.reset();
    else {
      const range = this.range();
      if (range) this.setManualRange(range);
    }
  }

  toggleLog(): void {
    if (!this.log.disabled) this.setMode(this.mode === "log" ? "linear" : "log");
  }

  togglePercent(): void {
    if (!this.percent.disabled) this.setMode(this.currentMode === "percent" ? "linear" : "percent");
  }

  private setMode(mode: AxisMode): void {
    if (this.currentMode === mode) return;
    this.endDrag();
    this.currentMode = mode;
    if (this.lockedRange) {
      this.lockedRange = mode === "log" && this.lockedRange.low <= 0
        ? null : { ...this.lockedRange, mode: this.mode };
    }
    try { localStorage.setItem(modeKey, mode); } catch { /* Keep the session preference. */ }
    this.syncButtons();
    this.redraw();
  }

  private openMenu(x: number, y: number): void {
    if (this.auto.disabled) return;
    this.endDrag();
    this.menu.hidden = false;
    this.axis.setAttribute("aria-expanded", "true");
    this.menu.style.left = Math.max(2, Math.min(x, window.innerWidth - this.menu.offsetWidth - 2)) + "px";
    this.menu.style.top = Math.max(2, Math.min(y, window.innerHeight - this.menu.offsetHeight - 2)) + "px";
    this.menuAuto.focus({ preventScroll: true });
  }

  private closeMenu(restoreFocus = false): void {
    if (this.menu.hidden) return;
    this.menu.hidden = true;
    this.axis.setAttribute("aria-expanded", "false");
    if (restoreFocus && !this.auto.disabled) this.axis.focus({ preventScroll: true });
  }

  private endDrag(): void {
    const drag = this.drag;
    this.drag = null;
    if (drag && this.axis.hasPointerCapture(drag.id)) this.axis.releasePointerCapture(drag.id);
  }

  cancel(): void {
    this.endDrag();
    this.closeMenu();
  }
}

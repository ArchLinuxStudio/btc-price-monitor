import type { ChartDrawing } from "./chart-drawing-model.js";

// A local chart-wide guard. Changing it must never overwrite an individual lock or sync a market.
const allLockedKey = "crypto-top.chart-lock-all-drawings.v1";

export class DrawingLocks {
  private readonly all = document.querySelector<HTMLButtonElement>("#lock-all-drawings")!;
  private readonly one = document.querySelector<HTMLButtonElement>("#lock-selected-drawing")!;
  private readonly action = document.querySelector<HTMLElement>("#selected-lock-action")!;
  private global = false;

  constructor(onGlobalChange: () => void, onToggleSelected: () => void) {
    this.one.prepend(this.all.querySelector("svg")!.cloneNode(true));
    try { this.global = localStorage.getItem(allLockedKey) === "true"; } catch { /* Session only. */ }
    this.reflectGlobal();
    this.all.addEventListener("click", () => {
      this.global = !this.global;
      try { localStorage.setItem(allLockedKey, String(this.global)); } catch { /* Keep the guard active in memory. */ }
      this.reflectGlobal();
      onGlobalChange();
    });
    this.one.addEventListener("click", onToggleSelected);
  }

  get allLocked(): boolean { return this.global; }

  isLocked(drawing: ChartDrawing): boolean {
    return this.global || drawing.locked === true;
  }

  private reflectGlobal(): void {
    this.all.setAttribute("aria-pressed", String(this.global));
    this.all.setAttribute("aria-label", this.global ? "解除全局锁定" : "锁定所有图形");
  }

  showSelection(drawing?: ChartDrawing): void {
    this.one.hidden = !drawing;
    if (!drawing) return;
    const action = this.global ? "全部已锁定" : drawing.locked ? "解锁" : "锁定";
    if (this.action.textContent !== action) this.action.textContent = action;
    this.one.disabled = this.global;
    this.one.setAttribute("aria-label", this.global ? "请先在左栏解除全局锁定" : action + "选中图形");
    this.one.setAttribute("aria-pressed", String(this.isLocked(drawing)));
  }
}

/** Keep confirmation inside the chart, including on WebViews without native dialog support. */
export class LockedDrawingRemoval {
  private readonly overlay = document.querySelector<HTMLElement>("#locked-delete-overlay")!;
  private readonly description = document.querySelector<HTMLElement>("#locked-delete-details")!;
  private readonly cancel = document.querySelector<HTMLButtonElement>("#locked-delete-cancel")!;
  private readonly confirm = document.querySelector<HTMLButtonElement>("#locked-delete-confirm")!;
  private previous: HTMLElement | null = null;
  private remove: (() => void) | null = null;

  constructor() {
    this.cancel.addEventListener("click", () => this.dismiss(true));
    this.overlay.addEventListener("click", event => {
      if (event.target === this.overlay) this.dismiss(true);
    });
    this.confirm.addEventListener("click", () => {
      const remove = this.remove;
      this.dismiss();
      remove?.();
    });
    document.addEventListener("keydown", event => {
      if (!this.remove) return;
      if (event.key === "Escape" || event.key === "Tab") {
        event.preventDefault();
        if (event.key === "Escape") this.dismiss(true);
        else (document.activeElement === this.cancel ? this.confirm : this.cancel).focus();
      }
      // Allow the focused button's native Enter/Space action, never a chart shortcut.
      event.stopImmediatePropagation();
    }, true);
  }

  open(name: string, remove: () => void): void {
    if (this.remove) return;
    this.previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    this.remove = remove;
    this.description.textContent = "选中的「" + name + "」已锁定。删除后可用撤销恢复。";
    this.overlay.hidden = false;
    this.cancel.focus({ preventScroll: true });
  }

  dismiss(restoreFocus = false): void {
    if (!this.remove) return;
    this.remove = null;
    this.overlay.hidden = true;
    if (restoreFocus) this.previous?.focus({ preventScroll: true });
    this.previous = null;
  }
}

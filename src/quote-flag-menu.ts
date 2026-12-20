import {
  FLAG_COLORS, loadLastFlagColor, loadWatchlistFlags, saveLastFlagColor, saveWatchlistFlags,
  type FlagColor,
} from "./watchlist-flags.js";

const colorNames: Record<FlagColor, string> = {
  red: "红色", blue: "蓝色", green: "绿色", orange: "橙色",
  purple: "紫色", cyan: "青色", pink: "粉色",
};

function menuPosition(anchor: number, size: number, viewport: number): number {
  const inset = 3;
  const position = anchor + size + inset <= viewport ? anchor : anchor - size;
  return Math.max(inset, Math.min(position, viewport - size - inset));
}

const watchActions = ["add-section", "add-symbol", "rename", "delete-section"] as const;
export type WatchMenuAction = typeof watchActions[number];

export function createQuoteFlagMenu(
  menu: HTMLElement,
  status: HTMLElement,
  isMac: boolean,
  onAction: (action: WatchMenuAction, owner: HTMLElement) => void,
) {
  const flags = loadWatchlistFlags();
  let lastColor = loadLastFlagColor();
  let owner: HTMLElement | null = null;
  let items: HTMLButtonElement[] = [];
  const quoteActions = menu.querySelector<HTMLElement>(".quote-actions")!;
  const sectionActions = menu.querySelector<HTMLElement>(".section-actions")!;
  const action = menu.querySelector<HTMLButtonElement>("#quote-flag-toggle")!;
  const actionLabel = action.querySelector<HTMLElement>(".flag-action-label")!;
  const palette = menu.querySelector<HTMLElement>(".flag-palette")!;
  if (isMac) action.querySelector("kbd")!.textContent = "⌥ ↵";

  function paintRow(row: HTMLElement): void {
    const color = flags.get(row.dataset.productKey!);
    if (color) row.dataset.flag = color;
    else delete row.dataset.flag;
    const button = row.querySelector<HTMLButtonElement>(".quote-flag")!;
    button.setAttribute("aria-pressed", String(!!color));
    button.setAttribute("aria-label", color ? `取消${colorNames[color]}标记` : "添加标记");
  }

  function changeFlag(row: HTMLElement, color?: FlagColor): void {
    const key = row.dataset.productKey!;
    if (color) {
      flags.set(key, color);
      if (lastColor !== color) {
        lastColor = color;
        saveLastFlagColor(color);
      }
    } else {
      flags.delete(key);
    }
    saveWatchlistFlags(flags);
    paintRow(row);
    const symbol = row.querySelector(".asset strong")!.textContent;
    const venue = row.querySelector(".quote-venue")!.textContent;
    status.textContent = `${symbol}，${venue}，${color ? `已添加${colorNames[color]}标记` : "已取消标记"}`;
  }

  function toggle(row: HTMLElement): void {
    changeFlag(row, flags.has(row.dataset.productKey!) ? undefined : lastColor);
  }

  function close(restoreFocus = false): void {
    if (!owner) return;
    const row = owner;
    owner = null;
    // On a section, aria-expanded describes the group of symbols below it.
    if (row.matches(".quote-row")) row.setAttribute("aria-expanded", "false");
    menu.hidden = true;
    if (restoreFocus && row.isConnected) row.focus({ preventScroll: true });
  }

  const swatches = FLAG_COLORS.map(color => {
    const button = document.createElement("button");
    button.type = "button";
    button.tabIndex = -1;
    button.dataset.flag = color;
    button.setAttribute("role", "menuitemradio");
    button.setAttribute("aria-label", `${colorNames[color]}标记`);
    const glyph = document.createElement("span");
    glyph.className = "flag-glyph";
    glyph.setAttribute("aria-hidden", "true");
    button.append(glyph);
    button.addEventListener("click", () => {
      if (owner?.matches(".quote-row")) changeFlag(owner, color);
      close(true);
    });
    palette.append(button);
    return button;
  });

  function open(row: HTMLElement, point?: { x: number; y: number }): void {
    close();
    owner = row;
    quoteActions.hidden = !row.matches(".quote-row");
    sectionActions.hidden = !row.matches(".watch-section");
    if (!quoteActions.hidden) {
      row.setAttribute("aria-expanded", "true");
      const color = flags.get(row.dataset.productKey!);
      action.dataset.flag = color ?? lastColor;
      actionLabel.textContent = color ? "取消标记" : "添加标记";
      for (const button of swatches) {
        button.setAttribute("aria-checked", String(button.dataset.flag === color));
      }
    }
    menu.hidden = false;
    items = Array.from(menu.querySelectorAll("button")).filter(button => !button.closest("[hidden]"));
    const bounds = row.getBoundingClientRect();
    menu.style.left = menuPosition(point?.x ?? bounds.left + 8, menu.offsetWidth, window.innerWidth) + "px";
    menu.style.top = menuPosition(point?.y ?? bounds.bottom, menu.offsetHeight, window.innerHeight) + "px";
    items[0].focus({ preventScroll: true });
  }

  for (const command of watchActions) {
    const button = menu.querySelector<HTMLButtonElement>(`[data-action="${command}"]`)!;
    button.addEventListener("click", () => {
      if (!owner || !items.includes(button)) return;
      const row = owner;
      close();
      onAction(command, row);
    });
  }
  action.addEventListener("click", () => {
    if (owner?.matches(".quote-row")) toggle(owner);
    close(true);
  });
  menu.addEventListener("contextmenu", event => event.preventDefault());
  menu.addEventListener("keydown", event => {
    if (event.key === "Tab" || event.key === "Escape") {
      if (event.key === "Escape") event.preventDefault();
      close(true);
      return;
    }
    const active = document.activeElement as HTMLButtonElement;
    let index = items.indexOf(active);
    // Up/down move between rows. Left/right still visit each flag color.
    if (palette.contains(active)) {
      if (event.key === "ArrowDown") index = items.indexOf(swatches[swatches.length - 1]);
      if (event.key === "ArrowUp") index = items.indexOf(swatches[0]);
    }
    let next: number;
    switch (event.key) {
      case "Home": next = 0; break;
      case "End": next = items.length - 1; break;
      case "ArrowDown":
      case "ArrowRight": next = (index + 1) % items.length; break;
      case "ArrowUp":
      case "ArrowLeft": next = (index - 1 + items.length) % items.length; break;
      default: return;
    }
    event.preventDefault();
    items[next].focus({ preventScroll: true });
  });

  // Dismissing the menu must not also open a chart, toggle a section or add a symbol.
  let dismissedOn: Element | null = null;
  document.addEventListener("pointerdown", event => {
    dismissedOn = null;
    if (!owner || !(event.target instanceof Element) || menu.contains(event.target)) return;
    if (event.button === 0) dismissedOn = event.target.closest(".quote-row, .watch-section, #empty-watchlist");
    close();
  }, true);
  document.addEventListener("click", event => {
    if (dismissedOn && event.detail > 0 && event.target instanceof Node && dismissedOn.contains(event.target)) {
      event.preventDefault();
      event.stopPropagation();
    }
    dismissedOn = null;
  }, true);
  document.addEventListener("focusin", event => {
    if (owner && event.target instanceof Node && !menu.contains(event.target)) close();
  });

  return { paintRow, toggle, open, close };
}

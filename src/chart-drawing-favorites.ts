import { button, element } from "./chart-dialog-elements.js";
import { isRecord, type DrawingTool } from "./chart-drawing-model.js";
import { toolNames } from "./chart-drawing-tools.js";

const storageKey = "crypto-top.chart-drawing-favorites.v1";
const origin = { x: 0.5, y: 1 };
type Position = typeof origin;
interface Favorites extends Position {
  tools: DrawingTool[];
  visible: boolean;
}

function fraction(value: unknown, fallback: number): number {
  return typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.min(1, value)) : fallback;
}

export function parseDrawingFavorites(raw: string | null): Favorites {
  const defaults = { ...origin, tools: [], visible: true };
  if (!raw) return defaults;
  let data: unknown;
  try { data = JSON.parse(raw); } catch { return defaults; }
  if (!isRecord(data) || !Array.isArray(data.tools)) return defaults;
  const tools = new Set<DrawingTool>();
  for (const tool of data.tools) {
    if (typeof tool === "string" && Object.prototype.hasOwnProperty.call(toolNames, tool)) tools.add(tool as DrawingTool);
  }
  return {
    tools: [...tools], visible: data.visible !== false,
    x: fraction(data.x, origin.x), y: fraction(data.y, origin.y),
  };
}

export function toggleDrawingFavorite(state: Favorites, tool: DrawingTool): Favorites {
  return state.tools.includes(tool)
    ? { ...state, tools: state.tools.filter(item => item !== tool) }
    : { ...state, visible: true, tools: [...state.tools, tool] };
}

// Fractions of available travel keep the grip reachable on resize and when the row grows.
export function moveFavorites(from: Position, dx: number, dy: number, width: number, height: number): Position {
  return {
    x: width > 0 ? fraction(from.x + dx / width, from.x) : from.x,
    y: height > 0 ? fraction(from.y + dy / height, from.y) : from.y,
  };
}

function bindGrip(bounds: HTMLElement, bar: HTMLElement, initial: Position, save: (position: Position) => void) {
  let position = initial;
  let drag: { id: number; left: number; top: number } | null = null;
  const grip = element("button", "drawing-favorites-grip");
  grip.type = "button";
  grip.setAttribute("aria-label", "拖动或用方向键移动收藏栏，双击或按回车复位");
  bar.prepend(grip);

  function place(point: Position): void {
    bar.style.setProperty("--favorites-x", point.x * 100 + "%");
    bar.style.setProperty("--favorites-y", point.y * 100 + "%");
  }
  function offset(dx: number, dy: number): Position {
    return moveFavorites(position, dx, dy, bounds.clientWidth - bar.offsetWidth, bounds.clientHeight - bar.offsetHeight);
  }
  function commit(point: Position): void {
    position = point;
    place(point);
    save(point);
  }
  place(position);
  grip.addEventListener("pointerdown", event => {
    if (!event.isPrimary || event.button !== 0 || drag) return;
    grip.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, left: event.clientX, top: event.clientY };
  });
  grip.addEventListener("pointermove", event => {
    if (drag?.id === event.pointerId) place(offset(event.clientX - drag.left, event.clientY - drag.top));
  });
  grip.addEventListener("pointerup", event => {
    if (drag?.id !== event.pointerId) return;
    commit(offset(event.clientX - drag.left, event.clientY - drag.top));
    drag = null;
  });
  grip.addEventListener("lostpointercapture", () => {
    drag = null;
    place(position);
  });
  grip.addEventListener("click", event => {
    if (event.detail === 0 || event.detail === 2) commit(origin);
  });
  grip.addEventListener("keydown", event => {
    if (drag || event.ctrlKey || event.metaKey || event.altKey) return;
    const dx = event.key === "ArrowLeft" ? -12 : event.key === "ArrowRight" ? 12 : 0;
    const dy = event.key === "ArrowUp" ? -12 : event.key === "ArrowDown" ? 12 : 0;
    if (!dx && !dy) return;
    event.preventDefault();
    commit(offset(dx, dy));
  });
}

export function bindDrawingFavorites() {
  const toggle = document.querySelector<HTMLButtonElement>("#toggle-drawing-favorites")!;
  const bounds = element("div", "drawing-favorites-bounds");
  const bar = element("div");
  bar.id = "drawing-favorites";
  bar.setAttribute("role", "group");
  bar.setAttribute("aria-label", "收藏绘图工具");
  const row = element("div", "drawing-favorites-tools");
  row.addEventListener("wheel", event => {
    if (event.deltaX || event.ctrlKey || event.shiftKey || row.scrollWidth <= row.clientWidth) return;
    event.preventDefault();
    const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? row.clientWidth : 1;
    row.scrollLeft += event.deltaY * unit;
  }, { passive: false });
  bar.append(row);
  bounds.append(bar);
  document.querySelector("#chart-stage")!.append(bounds);

  let raw = null;
  try { raw = localStorage.getItem(storageKey); } catch { /* Start empty. */ }
  let state = parseDrawingFavorites(raw);
  let enabled = false;
  function save(): void {
    try { localStorage.setItem(storageKey, JSON.stringify(state)); } catch { /* Session only. */ }
  }
  bindGrip(bounds, bar, state, point => {
    state.x = point.x;
    state.y = point.y;
    save();
  });
  const sources = new Map<DrawingTool, HTMLButtonElement>();
  const stars = new Map<DrawingTool, HTMLButtonElement>();
  const shortcuts = new Map<DrawingTool, HTMLButtonElement>();

  function visibility(): void {
    toggle.disabled = !enabled || !state.tools.length;
    const visible = state.visible && state.tools.length > 0;
    toggle.setAttribute("aria-pressed", String(visible));
    toggle.setAttribute("aria-label", (visible ? "隐藏" : "显示") + "收藏绘图工具栏");
    bar.hidden = !enabled || !visible;
  }
  function reflect(): void {
    for (const [tool, shortcut] of shortcuts) {
      const source = sources.get(tool)!;
      if (shortcut.disabled !== source.disabled) shortcut.disabled = source.disabled;
      const pressed = source.getAttribute("aria-pressed") ?? "false";
      if (shortcut.getAttribute("aria-pressed") !== pressed) shortcut.setAttribute("aria-pressed", pressed);
    }
  }
  const observer = new MutationObserver(reflect);
  function render(): void {
    observer.disconnect();
    shortcuts.clear();
    for (const [tool, star] of stars) {
      const favorite = state.tools.includes(tool);
      star.setAttribute("aria-checked", String(favorite));
      star.setAttribute("aria-label", (favorite ? "取消收藏 " : "收藏 ") + toolNames[tool]);
    }
    for (const tool of state.tools) {
      const source = sources.get(tool)!;
      const shortcut = button("", () => source.click());
      shortcut.dataset.favoriteTool = tool;
      shortcut.setAttribute("aria-label", toolNames[tool]);
      shortcut.append(source.querySelector("svg")!.cloneNode(true));
      shortcuts.set(tool, shortcut);
      observer.observe(source, { attributeFilter: ["aria-pressed", "disabled"] });
    }
    row.replaceChildren(...shortcuts.values());
    reflect();
    visibility();
  }

  // Keep one real tool button per type. Shortcuts use its click path, including
  // updating the group's last choice and restoring focus to the canvas.
  for (const source of document.querySelectorAll<HTMLButtonElement>(".chart-tool-rail [data-drawing-tool]")) {
    const tool = source.dataset.drawingTool as DrawingTool;
    const wrapper = element("div", "drawing-favorite-row");
    const star = button("", () => {
      state = toggleDrawingFavorite(state, tool);
      render();
      if (state.tools.includes(tool)) row.scrollLeft = row.scrollWidth;
      save();
    });
    star.dataset.favoriteToggle = tool;
    star.setAttribute("role", "checkbox");
    star.append(toggle.querySelector("svg")!.cloneNode(true));
    if (tool === "text") source.classList.add("rail-primary");
    source.replaceWith(wrapper);
    wrapper.append(source, star);
    stars.set(tool, star);
    sources.set(tool, source);
  }
  toggle.addEventListener("click", () => {
    state.visible = !state.visible;
    visibility();
    save();
  });
  render();
  return {
    setEnabled(ready: boolean): void {
      enabled = ready;
      for (const star of stars.values()) star.disabled = !ready;
      visibility();
    },
  };
}

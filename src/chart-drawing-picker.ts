import { bindChartMenu } from "./chart-toolbar.js";
import { bindDrawingFavorites } from "./chart-drawing-favorites.js";

function bindDrawingGroup(group: HTMLElement) {
  const primary = group.querySelector<HTMLButtonElement>(".rail-primary")!;
  const toggle = group.querySelector<HTMLButtonElement>(".rail-toggle")!;
  const panel = group.querySelector<HTMLElement>(".chart-tool-popup")!;
  const menu = bindChartMenu(toggle, panel, "right");
  let current = panel.querySelector<HTMLButtonElement>("button[data-default-tool]")
    ?? panel.querySelector<HTMLButtonElement>("button[data-drawing-tool]")!;

  function reflectSelection(): void {
    const pressed = current.getAttribute("aria-pressed") ?? "false";
    if (primary.getAttribute("aria-pressed") !== pressed) primary.setAttribute("aria-pressed", pressed);
  }

  // Remember the last choice even after drawing, Escape or a market switch clears its pressed state.
  const observer = new MutationObserver(reflectSelection);
  function showCurrentTool(): void {
    primary.replaceChildren(current.querySelector("svg")!.cloneNode(true));
    primary.setAttribute("aria-label", current.getAttribute("aria-label")!);
    primary.dataset.currentTool = current.dataset.drawingTool!;
    observer.disconnect();
    observer.observe(current, { attributes: true, attributeFilter: ["aria-pressed"] });
    reflectSelection();
  }
  showCurrentTool();
  panel.addEventListener("click", event => {
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button[data-drawing-tool]") : null;
    if (!button || button.disabled) return;
    if (current !== button) {
      current = button;
      showCurrentTool();
    }
    menu.close();
  });
  primary.addEventListener("click", () => current.click());

  return {
    setEnabled(enabled: boolean): void {
      primary.disabled = !enabled;
      toggle.disabled = !enabled;
      if (!enabled) menu.close();
    },
  };
}

export function createDrawingPicker() {
  const groups = Array.from(document.querySelectorAll<HTMLElement>(".chart-tool-rail .rail-split"), bindDrawingGroup);
  const favorites = bindDrawingFavorites();
  return {
    setEnabled(enabled: boolean): void {
      favorites.setEnabled(enabled);
      for (const group of groups) group.setEnabled(enabled);
    },
  };
}

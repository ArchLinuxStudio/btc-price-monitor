import { bindChartMenu } from "./chart-toolbar.js";

export function createDrawingPicker() {
  const primary = document.querySelector<HTMLButtonElement>("#last-line-tool")!;
  const toggle = document.querySelector<HTMLButtonElement>("#more-drawing-tools")!;
  const panel = document.querySelector<HTMLElement>("#drawing-tool-options")!;
  const menu = bindChartMenu(toggle, panel, "right");
  let current = panel.querySelector<HTMLButtonElement>('button[data-drawing-tool="trend"]')!;

  function reflectSelection(): void {
    primary.setAttribute("aria-pressed", current.getAttribute("aria-pressed") ?? "false");
  }

  panel.addEventListener("click", event => {
    const button = event.target instanceof Element ? event.target.closest<HTMLButtonElement>("button[data-drawing-tool]") : null;
    if (!button || button.disabled) return;
    if (current !== button) {
      current = button;
      primary.replaceChildren(button.querySelector("svg")!.cloneNode(true));
      primary.setAttribute("aria-label", button.getAttribute("aria-label")!);
    }
    menu.close();
    reflectSelection();
  });
  primary.addEventListener("click", () => current.click());
  // The editor also deselects the tool after drawing, on Escape and when switching markets.
  new MutationObserver(reflectSelection).observe(panel, {
    subtree: true, attributes: true, attributeFilter: ["aria-pressed"],
  });

  return {
    setEnabled(enabled: boolean): void {
      primary.disabled = !enabled;
      toggle.disabled = !enabled;
      if (!enabled) menu.close();
    },
  };
}

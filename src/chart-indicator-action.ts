const paths = {
  hide: "M2 12Q12-3 22 12 12 27 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  show: "M3 3l18 18M5 8q-2 2-3 4 6 9 14 6M9 6q7-3 13 6l-3 4M10 10a3 3 0 0 0 4 4",
  edit: "M9 4l1-2h4l1 2 2 1 2 .2 2 3.4-1 2v3l1 2-2 3.4-2 .2-2 1-1 2h-4l-1-2-2-1-2-.2-2-3.4 1-2v-3l-1-2 2-3.4 2-.2ZM16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0",
  remove: "M5 5l14 14M19 5 5 19",
  more: "M4 12a1 1 0 1 1 2 0 1 1 0 1 1-2 0M11 12a1 1 0 1 1 2 0 1 1 0 1 1-2 0M18 12a1 1 0 1 1 2 0 1 1 0 1 1-2 0",
};

export function indicatorAction(type: keyof typeof paths, label: string, run: () => void) {
  const button = document.createElement("button");
  button.type = "button";
  button.dataset.indicatorAction = type;
  button.setAttribute("aria-label", label);
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 24 24");
  svg.setAttribute("aria-hidden", "true");
  const path = document.createElementNS(svg.namespaceURI, "path");
  path.setAttribute("d", paths[type]);
  svg.append(path);
  button.append(svg);
  button.addEventListener("click", run);
  return button;
}

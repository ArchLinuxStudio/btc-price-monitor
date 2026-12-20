import { sectionName, type WatchSection } from "./watchlist-sections.js";

export function createSectionView(template: HTMLTemplateElement, section: WatchSection, size: number): HTMLElement {
  const header = template.content.firstElementChild!.cloneNode(true) as HTMLElement;
  header.dataset.sectionId = section.id;
  header.querySelector(".section-count")!.textContent = String(size);
  header.querySelector(".section-toggle")!.setAttribute("aria-expanded", String(!section.collapsed));
  labelSection(header, section, size);
  return header;
}

function labelSection(header: HTMLElement, section: WatchSection, size: number): void {
  header.querySelector(".section-name")!.textContent = section.name;
  header.setAttribute("aria-label", `板块 ${section.name}，${size} 个品种，已${section.collapsed ? "折叠" : "展开"}`);
  header.querySelector(".section-toggle")!.setAttribute("aria-label", `${section.collapsed ? "展开" : "折叠"} ${section.name}`);
  header.querySelector(".section-add")!.setAttribute("aria-label", `向 ${section.name} 添加品种`);
}

export function editSectionName(header: HTMLElement, section: WatchSection, commit: (name: string) => void): void {
  if (header.classList.contains("is-editing")) return;
  const input = document.createElement("input");
  input.type = "text";
  input.className = "section-editor";
  input.value = section.name;
  input.dir = "auto";
  input.autocomplete = "off";
  input.spellcheck = false;
  input.setAttribute("aria-label", "板块名称");
  header.draggable = false;
  header.classList.add("is-editing");
  header.append(input);
  let finished = false;
  function finish(save: boolean, focus: boolean): void {
    if (finished) return;
    finished = true;
    const name = sectionName(input.value);
    if (save && name && name !== section.name) {
      commit(name);
      const size = Number(header.querySelector(".section-count")!.textContent);
      labelSection(header, { ...section, name }, size);
    }
    input.remove();
    header.classList.remove("is-editing");
    header.draggable = true;
    if (focus) header.focus({ preventScroll: true });
  }
  input.addEventListener("blur", () => finish(true, false));
  input.addEventListener("keydown", event => {
    event.stopPropagation();
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Enter" || event.key === "Escape") {
      event.preventDefault();
      finish(event.key === "Enter", true);
    }
  });
  input.focus();
  input.select();
}

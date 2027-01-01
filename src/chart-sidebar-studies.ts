import { indicatorAction } from "./chart-indicator-action.js";
import { INDICATORS, indicatorCaption, type Indicator, type IndicatorSeries } from "./chart-indicator-model.js";
import { formatIndicatorValue, macdColor } from "./chart-indicator-painter.js";
import { button, element } from "./chart-dialog-elements.js";

export interface SidebarIndicators {
  getItems(): readonly Indicator[];
  edit(item: Indicator): void;
  toggle(item: Indicator): void;
  remove(item: Indicator): void;
  getSolo(): string | null;
  solo(item: Indicator): void;
  duplicate(item: Indicator): Indicator | undefined;
  move(item: Indicator, by: -1 | 1): void;
}

function disclosure(caption: string) {
  const section = document.createElement("details");
  section.open = true;
  section.className = "sidebar-study";
  const summary = document.createElement("summary");
  summary.textContent = caption;
  section.append(summary);
  return { section, summary };
}

function colorDot(color: string) {
  const dot = document.createElement("i");
  dot.className = "sidebar-study-color";
  dot.setAttribute("aria-hidden", "true");
  dot.style.backgroundColor = color;
  return dot;
}

export function studyLines(item: Indicator) {
  const lines = INDICATORS[item.kind].lines.map(({ name }, line) => ({
    name: item.kind === "VEGAS" ? "EMA " + item.params[line] : name,
    line,
  }));
  if (item.kind === "MACD") lines.push({ name: "柱状图", line: 2 });
  if (item.filterHidden) lines.shift();
  return lines;
}

function studyFields(item: Indicator) {
  const { section } = disclosure(indicatorCaption(item));
  const fields = document.createElement("dl");
  fields.className = "sidebar-fields";
  section.append(fields);
  const cells = studyLines(item).map(({ line, name }) => {
    const row = document.createElement("div");
    const label = document.createElement("dt");
    const dot = colorDot(item.colors[line] ?? "var(--chart-muted)");
    label.append(dot, name);
    const value = document.createElement("dd");
    row.append(label, value);
    fields.append(row);
    return { line, value, dot };
  });
  return { item, section, cells };
}

/** Reuse the disclosure groups while the crosshair moves or new bars arrive. */
export function createStudyData(data: HTMLElement) {
  const values = document.createElement("div");
  values.id = "sidebar-indicator-values";
  data.append(values);
  let rows: ReturnType<typeof studyFields>[] = [];
  return (series: readonly IndicatorSeries[], index: number | null, digits?: number) => {
    if (rows.length !== series.length || rows.some((row, i) => row.item !== series[i].item)) {
      const previous = new Map(rows.map(row => [row.item, row]));
      rows = series.map(({ item }) => previous.get(item) ?? studyFields(item));
      values.replaceChildren(...rows.map(row => row.section));
    }
    rows.forEach(({ item, cells }, i) => {
      for (const { line, value, dot } of cells) {
        const samples = series[i].values[line];
        const sample = index === null ? NaN : samples[index];
        const text = formatIndicatorValue(sample, item.kind, digits);
        if (value.textContent !== text) value.textContent = text;
        if (item.kind === "MACD" && line === 2) {
          dot.style.backgroundColor = index === null || !Number.isFinite(sample)
            ? "var(--chart-muted)" : macdColor(sample, samples[index - 1]);
        }
      }
    });
  };
}

function studyObject(item: Indicator, controls: SidebarIndicators, expanded: boolean, toggleMore: () => void) {
  const row = document.createElement("li");
  row.dataset.studyId = item.id;
  const solo = controls.getSolo();
  const muted = item.hidden || (!!solo && solo !== item.id);
  row.dataset.muted = String(muted);
  const caption = indicatorCaption(item);
  const name = document.createElement("span");
  name.className = "sidebar-study-label";
  const description = document.createElement("small");
  description.textContent = item.hidden ? "已隐藏" : solo ? solo === item.id ? "单独查看中" : "暂时隐藏"
    : INDICATORS[item.kind].pane ? "副图" : "主图";
  name.append(colorDot(item.colors[item.filterHidden ? 1 : 0]), caption, description);
  row.append(name);
  for (const action of ["toggle", "edit", "remove", "more"] as const) {
    const icon = action === "toggle" ? muted ? "show" : "hide" : action;
    const label = { show: "显示", hide: "隐藏", edit: "设置", remove: "移除", more: "更多操作" }[icon];
    const control = indicatorAction(icon, label + " " + caption, action === "more" ? toggleMore : () => controls[action](item));
    delete control.dataset.indicatorAction;
    control.dataset.studyAction = action;
    if (action === "more") {
      control.setAttribute("aria-expanded", String(expanded));
      control.setAttribute("aria-controls", "study-actions-" + item.id);
    }
    row.append(control);
  }
  return row;
}

/** The controller edits its array in place and replaces changed entries by identity. */
export function createStudyObjects(objects: HTMLElement, controls: SidebarIndicators, fallback: HTMLElement) {
  const { section, summary } = disclosure("指标");
  section.hidden = true;
  const list = document.createElement("ul");
  list.id = "sidebar-indicator-list";
  list.setAttribute("aria-label", "图表上的指标");
  const status = element("div", "sr-only");
  status.setAttribute("role", "status");
  section.append(list, status);
  objects.prepend(section);
  let shown: readonly Indicator[] = [];
  let expanded: string | null = null;
  let shownSolo: string | null = null;
  let copiedId: string | undefined;

  function expand(id: string | null) {
    expanded = id;
    for (const row of list.querySelectorAll<HTMLElement>("li")) {
      const open = row.dataset.studyId === id;
      row.querySelector('[data-study-action="more"]')!.setAttribute("aria-expanded", String(open));
      row.querySelector<HTMLElement>(".study-actions")!.hidden = !open;
    }
  }
  list.addEventListener("keydown", event => {
    if (event.key !== "Escape" || !expanded) return;
    event.preventDefault();
    event.stopPropagation();
    const toggle = list.querySelector<HTMLButtonElement>('[data-study-action="more"][aria-expanded="true"]');
    expand(null);
    toggle?.focus();
  });

  function makeRow(item: Indicator, index: number) {
    const row = studyObject(item, controls, expanded === item.id, () => expand(item.id === expanded ? null : item.id));
    const actions = element("div", "study-actions");
    actions.id = "study-actions-" + item.id;
    actions.hidden = expanded !== item.id;
    const caption = indicatorCaption(item);
    function add(action: string, label: string, disabled: boolean, run: () => void) {
      const control = button(label, run);
      control.dataset.studyAction = action;
      control.setAttribute("aria-label", label + " " + caption);
      control.disabled = disabled;
      actions.append(control);
    }
    function move(by: -1 | 1) {
      controls.move(item, by);
      const position = controls.getItems().indexOf(item) + 1;
      status.textContent = caption + " 已移至第 " + position + " 项";
    }
    add("up", "上移", index === 0, () => move(-1));
    add("down", "下移", index === shown.length - 1, () => move(1));
    add("duplicate", "复制", false, () => {
      const copy = controls.duplicate(item);
      if (!copy) return;
      expanded = copiedId = copy.id;
      status.textContent = "已在下方复制 " + caption;
    });
    add("solo", shownSolo === item.id ? "还原指标" : "单独查看", item.hidden, () => controls.solo(item));
    row.append(actions);
    return row;
  }
  return () => {
    const items = controls.getItems();
    if (shownSolo === controls.getSolo() && items.length === shown.length && shown.every((item, i) => item === items[i])) return;
    const active = document.activeElement;
    const focused = active instanceof HTMLButtonElement && list.contains(active) ? active : null;
    const id = focused?.closest<HTMLElement>("li")?.dataset.studyId;
    const prior = shown.findIndex(item => item.id === id);
    const focusSummary = active === summary;
    shown = items.slice();
    shownSolo = controls.getSolo();
    if (expanded && !items.some(item => item.id === expanded)) expanded = null;
    summary.textContent = "指标 (" + items.length + ")";
    section.hidden = !items.length;
    list.replaceChildren(...items.map(makeRow));
    if (focused) {
      const next = items.findIndex(item => item.id === (copiedId ?? id));
      const row = list.children[next >= 0 ? next : Math.min(prior, items.length - 1)];
      const action = next < 0 || copiedId ? "edit" : focused.dataset.studyAction;
      const button = row?.querySelector<HTMLButtonElement>(`[data-study-action="${action}"]:enabled`);
      (button ?? row?.querySelector<HTMLButtonElement>('[data-study-action="more"]') ?? fallback).focus();
    } else if (focusSummary && section.hidden) fallback.focus();
    copiedId = undefined;
  };
}

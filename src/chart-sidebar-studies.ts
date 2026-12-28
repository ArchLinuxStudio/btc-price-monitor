import { indicatorAction } from "./chart-indicator-action.js";
import { INDICATORS, indicatorCaption, type Indicator, type IndicatorSeries } from "./chart-indicator-model.js";
import { formatIndicatorValue, macdColor } from "./chart-indicator-painter.js";

export interface SidebarIndicators {
  getItems(): readonly Indicator[];
  edit(item: Indicator): void;
  toggle(item: Indicator): void;
  remove(item: Indicator): void;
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

function studyObject(item: Indicator, controls: SidebarIndicators) {
  const row = document.createElement("li");
  row.dataset.studyId = item.id;
  row.dataset.muted = String(item.hidden);
  const caption = indicatorCaption(item);
  const name = document.createElement("span");
  name.className = "sidebar-study-label";
  const description = document.createElement("small");
  description.textContent = item.hidden ? "已隐藏" : INDICATORS[item.kind].pane ? "副图" : "主图";
  name.append(colorDot(item.colors[item.filterHidden ? 1 : 0]), caption, description);
  row.append(name);
  for (const action of ["toggle", "edit", "remove"] as const) {
    const icon = action === "toggle" ? item.hidden ? "show" : "hide" : action;
    const label = { show: "显示", hide: "隐藏", edit: "设置", remove: "移除" }[icon];
    const button = indicatorAction(icon, label + " " + caption, () => controls[action](item));
    delete button.dataset.indicatorAction;
    button.dataset.studyAction = action;
    row.append(button);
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
  section.append(list);
  objects.prepend(section);
  let shown: readonly Indicator[] = [];
  return () => {
    const items = controls.getItems();
    if (items.length === shown.length && shown.every((item, i) => item === items[i])) return;
    const active = document.activeElement;
    const focused = active instanceof HTMLButtonElement && list.contains(active) ? active : null;
    const id = focused?.parentElement?.dataset.studyId;
    const prior = shown.findIndex(item => item.id === id);
    const focusSummary = active === summary;
    shown = items.slice();
    summary.textContent = "指标 (" + items.length + ")";
    section.hidden = !items.length;
    list.replaceChildren(...items.map(item => studyObject(item, controls)));
    if (focused) {
      const next = items.findIndex(item => item.id === id);
      const row = list.children[next >= 0 ? next : Math.min(prior, items.length - 1)];
      const action = next < 0 ? "edit" : focused.dataset.studyAction;
      const button = row?.querySelector<HTMLButtonElement>(`[data-study-action="${action}"]`);
      (button ?? fallback).focus();
    } else if (focusSummary && section.hidden) fallback.focus();
  };
}

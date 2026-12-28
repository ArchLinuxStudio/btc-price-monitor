import {
  defaultIndicator, indicatorParameterConflict, INDICATORS, INDICATOR_KINDS, INDICATOR_SOURCES,
  type Indicator, type IndicatorKind,
} from "./chart-indicator-model.js";
import { button, element, icon } from "./chart-dialog-elements.js";
import { createTemplateLibrary, type TemplateActions } from "./chart-indicator-templates.js";
import { showTemplatePanel } from "./chart-template-panel.js";

interface IndicatorDialogOptions extends TemplateActions {
  isFavorite: (kind: IndicatorKind) => boolean;
  toggleFavorite: (kind: IndicatorKind) => void;
  add: (kind: IndicatorKind) => void;
  update: (item: Indicator) => void;
}

const star = "M12 2.5 15 9l7 .8-5.2 4.9 1.4 7L12 18l-6.2 3.7 1.4-7L2 9.8 9 9Z";
const cross = "M5 5l14 14M19 5 5 19";

function picker(panel: HTMLElement, options: IndicatorDialogOptions) {
  const field = element("div", "indicator-search");
  const search = element("input");
  search.id = "indicator-search";
  search.placeholder = "搜索";
  search.setAttribute("aria-label", "搜索指标");
  search.autocomplete = "off";
  search.spellcheck = false;
  const clear = button("", () => { search.value = ""; search.focus(); filter(); });
  clear.append(icon(cross));
  clear.setAttribute("aria-label", "清空搜索");
  field.append(icon("M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6"), search, clear);

  const body = element("div", "indicator-library");
  const nav = element("nav");
  nav.setAttribute("aria-label", "指标分类");
  let favorites = false, group = "";
  const saved = button("收藏", () => { favorites = true; group = ""; filter(); });
  saved.prepend(icon(star));
  const builtIn = button("技术指标", () => { favorites = false; group = ""; filter(); });
  builtIn.prepend(icon("M3 19V5m0 14h18M6 15l5-6 4 3 6-8"));
  nav.append(saved, builtIn);
  const results = element("div", "indicator-results");
  const groups = element("div", "indicator-groups");
  const categories = ["", ...new Set(INDICATOR_KINDS.map(kind => INDICATORS[kind].group))];
  const tabs = categories.map(category => button(category || "全部", () => { group = category; filter(); }));
  groups.append(...tabs);
  const heading = element("div", "indicator-columns");
  heading.append(element("span", "", "指标名称"), element("span", "", "位置"));
  const list = element("div", "indicator-list");
  const empty = element("p", "indicator-empty");
  empty.setAttribute("role", "status");
  results.append(groups, heading, list, empty);
  body.append(nav, results);
  panel.append(field, body);

  const rows = INDICATOR_KINDS.map(kind => {
    const def = INDICATORS[kind];
    const row = element("div", "indicator-row");
    const favorite = button("", () => {
      options.toggleFavorite(kind);
      refresh();
      if (favorites) { filter(); search.focus(); }
    }, "indicator-star");
    favorite.dataset.favoriteIndicator = kind;
    favorite.append(icon(star));
    const add = button("", () => { options.add(kind); refresh(); }, "indicator-add");
    add.dataset.addIndicator = kind;
    add.setAttribute("aria-label", "添加 " + def.name + " " + kind);
    const count = element("span", "indicator-count");
    count.setAttribute("aria-live", "polite");
    add.append(element("span", "indicator-name", def.name), element("span", "indicator-code", kind),
      count, element("span", "indicator-position", def.pane ? "副图" : "主图"));
    row.append(favorite, add);
    list.append(row);

    function refresh() {
      const selected = options.isFavorite(kind);
      favorite.setAttribute("aria-pressed", String(selected));
      favorite.setAttribute("aria-label", (selected ? "取消收藏 " : "收藏 ") + def.name);
      const n = options.getIndicators().filter(item => item.kind === kind).length;
      count.textContent = n ? "已添加" + (n > 1 ? " × " + n : "") : "";
    }
    refresh();
    const alias = def.name.replace("移动平均线", "均线");
    const keywords = [kind, def.name, alias, def.english, def.aliases].join(" ").toLowerCase();
    return { kind, row, add, keywords };
  });

  function filter() {
    saved.setAttribute("aria-pressed", String(favorites));
    builtIn.setAttribute("aria-pressed", String(!favorites));
    tabs.forEach((tab, i) => tab.setAttribute("aria-pressed", String(categories[i] === group)));
    const words = search.value.toLowerCase().trim().split(/\s+/);
    clear.hidden = !search.value;
    for (const { kind, row, keywords } of rows) {
      row.hidden = (favorites && !options.isFavorite(kind)) || (!!group && INDICATORS[kind].group !== group)
        || !words.every(word => keywords.includes(word));
    }
    empty.hidden = rows.some(({ row }) => !row.hidden);
    empty.textContent = favorites && !INDICATOR_KINDS.some(options.isFavorite)
      ? "点击指标旁的星标即可收藏" : "未找到匹配的指标";
    list.scrollTop = 0;
  }
  filter();
  search.addEventListener("input", filter);
  function navigate(event: KeyboardEvent) {
    if (event.isComposing || event.keyCode === 229) return;
    const matches = rows.filter(({ row }) => !row.hidden);
    if (event.target === search && event.key === "Enter") {
      event.preventDefault();
      if (!event.repeat) matches[0]?.add.click();
      return;
    }
    if (event.key !== "ArrowDown" && event.key !== "ArrowUp") return;
    const current = matches.findIndex(({ add }) => add === event.target);
    if (current < 0 && event.target !== search) return;
    event.preventDefault();
    const next = event.key === "ArrowDown" ? current + 1 : (current < 0 ? matches.length : current) - 1;
    (matches[next]?.add ?? search).focus();
  }
  search.addEventListener("keydown", navigate);
  list.addEventListener("keydown", navigate);
  search.focus();
}

function settings(panel: HTMLElement, item: Indicator, save: (next: Indicator) => void, close: () => void) {
  const def = INDICATORS[item.kind];
  const form = element("form");
  form.id = "indicator-settings";
  form.noValidate = true;
  const tabs = element("div", "indicator-settings-tabs");
  const inputs = element("div", "indicator-fields"), styles = element("div", "indicator-fields");
  const inputTab = button("输入", () => switchTab(false)), styleTab = button("样式", () => switchTab(true));
  function switchTab(style: boolean) {
    inputTab.setAttribute("aria-pressed", String(!style));
    styleTab.setAttribute("aria-pressed", String(style));
    inputs.hidden = style;
    styles.hidden = !style;
  }
  const hasInputs = def.params.length > 0 || def.source;
  if (hasInputs) tabs.append(inputTab);
  tabs.append(styleTab);
  switchTab(!hasInputs);

  const filter = element("input");
  filter.type = "checkbox";
  const params = def.params.map(({ name, step, min, max }, index) => {
    const label = element("label", "", name);
    const input = element("input");
    input.type = "number";
    input.min = String(min);
    input.max = String(max);
    input.step = String(step);
    input.required = true;
    if (item.kind === "VEGAS" && index === 0) {
      const row = element("div", "indicator-filter");
      label.prepend(filter);
      input.setAttribute("aria-label", "过滤线 EMA 周期");
      row.append(label, input);
      inputs.append(row);
    } else {
      label.append(input);
      inputs.append(label);
    }
    return input;
  });
  const source = element("select");
  if (def.source) {
    const label = element("label", "", "数据源");
    for (const [key, text] of Object.entries(INDICATOR_SOURCES)) source.add(new Option(text, key));
    label.append(source);
    inputs.append(label);
  }
  if (item.kind === "VEGAS") {
    inputs.append(element("p", "indicator-notice", "EMA 从已加载的第一根 K 线开始计算。历史较短时，向前查看更多 K 线会更新长通道。"));
  }
  const colors = def.lines.map(({ name }) => {
    const label = element("label", "", name);
    const period = element("span", "indicator-line-period");
    if (item.kind === "VEGAS") label.append(period);
    const sample = element("span", "indicator-swatch");
    const input = element("input");
    input.type = "color";
    const line = element("span");
    input.addEventListener("input", () => { line.style.backgroundColor = input.value; });
    sample.append(input, line);
    label.append(sample);
    styles.append(label);
    return { input, line, period, label };
  });
  function syncFilter() {
    if (item.kind !== "VEGAS") return;
    if (!filter.checked && !params[0].validity.valid) params[0].value = String(item.params[0]);
    params[0].disabled = !filter.checked;
    colors.forEach(({ label, period }, i) => {
      label.hidden = i === 0 && !filter.checked;
      period.textContent = "EMA " + params[i].value;
    });
  }
  const widths = element("div", "indicator-widths");
  widths.setAttribute("role", "group");
  widths.setAttribute("aria-label", "线宽");
  let width = item.width;
  const choices = [1, 2, 3, 4].map(value => {
    const choice = button("", () => setWidth(value));
    choice.dataset.lineWidth = String(value);
    choice.setAttribute("aria-label", value + " 像素");
    const line = element("span");
    line.style.height = value + "px";
    choice.append(line);
    return choice;
  });
  function setWidth(value: number) {
    width = value;
    choices.forEach((choice, i) => choice.setAttribute("aria-pressed", String(i + 1 === width)));
    colors.forEach(({ line }) => { line.style.height = value + "px"; });
  }
  widths.append(...choices);
  const widthRow = element("div", "indicator-width-row", "线宽");
  widthRow.append(widths);
  styles.append(widthRow);

  const error = element("div", "indicator-error");
  error.setAttribute("role", "alert");
  function clearError() {
    error.textContent = "";
    params.forEach(input => input.removeAttribute("aria-invalid"));
  }
  inputs.addEventListener("input", () => { clearError(); syncFilter(); });
  function fill(value: Indicator) {
    clearError();
    params.forEach((input, i) => { input.value = String(value.params[i]); });
    if (item.kind === "VEGAS") {
      filter.checked = !value.filterHidden;
      syncFilter();
    }
    source.value = value.source;
    colors.forEach(({ input, line }, i) => { input.value = line.style.backgroundColor = value.colors[i]; });
    setWidth(value.width);
  }
  fill(item);
  const footer = element("footer");
  const confirm = element("button", "indicator-confirm", "确认");
  confirm.type = "submit";
  footer.append(button("恢复默认", () => fill(defaultIndicator(item.kind, item.id))), button("取消", close), confirm);
  form.append(tabs, inputs, styles, error, footer);
  form.addEventListener("submit", event => {
    event.preventDefault();
    const values = params.map(input => input.valueAsNumber);
    const invalid = params.findIndex(input => !input.disabled && !input.validity.valid);
    const conflict = indicatorParameterConflict(item.kind, values);
    if (invalid >= 0 || conflict) {
      switchTab(false);
      const index = invalid >= 0 ? invalid : conflict!.index;
      const { name, max, step } = def.params[index];
      error.textContent = invalid < 0 ? conflict!.message
        : name + "应在 " + params[index].min + " 至 " + max + " 之间"
          + (step === 1 ? "，请填写整数" : "，步长为 " + step);
      params[index].setAttribute("aria-invalid", "true");
      params[index].focus();
      return;
    }
    save({ ...item, ...(item.kind === "VEGAS" ? { filterHidden: !filter.checked } : {}),
      params: values, source: def.source ? source.value as Indicator["source"] : item.source,
      colors: colors.map(({ input }) => input.value), width });
    close();
  });
  panel.append(form);
  (params.find(input => !input.disabled) ?? styleTab).focus({ preventScroll: true });
}

/** Use an in-page modal on WebViews that predate HTMLDialogElement.showModal. */
export function createIndicatorDialog(options: IndicatorDialogOptions) {
  const library = createTemplateLibrary();
  const overlay = element("div", "indicator-overlay");
  overlay.hidden = true;
  const panel = element("section");
  panel.id = "indicator-dialog";
  panel.tabIndex = -1;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-labelledby", "indicator-heading");
  overlay.append(panel);
  document.body.append(overlay);
  let previous: HTMLElement | null = null;
  function close() {
    if (overlay.hidden) return;
    overlay.hidden = true;
    panel.replaceChildren();
    previous?.focus({ preventScroll: true });
    previous = null;
  }
  overlay.addEventListener("click", event => { if (event.target === overlay) close(); });
  function guard(event: KeyboardEvent) {
    if (overlay.hidden) return;
    if (event.currentTarget === document && event.target instanceof Node && overlay.contains(event.target)) return;
    event.stopPropagation();
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "Tab") {
      const fields = Array.from(panel.querySelectorAll<HTMLElement>("button:enabled,input:enabled,select:enabled"))
        .filter(node => node.getClientRects().length);
      const first = fields[0], last = fields[fields.length - 1];
      if (!fields.includes(event.target as HTMLElement) || event.target === (event.shiftKey ? first : last)) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      }
    }
  }
  // WebViews may return focus to the document when clicking a noninteractive part of the panel.
  overlay.addEventListener("keydown", guard);
  document.addEventListener("keydown", guard, true);
  function show(item?: Indicator, templates = false) {
    if (overlay.hidden) previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const header = element("header");
    const heading = element("h2", "", item ? item.kind + " · " + INDICATORS[item.kind].name : templates ? "指标模板" : "指标");
    heading.id = "indicator-heading";
    const dismiss = button("", close);
    dismiss.setAttribute("aria-label", "关闭");
    dismiss.append(icon(cross));
    header.append(heading, dismiss);
    panel.className = item ? "indicator-editor" : templates ? "template-picker" : "indicator-picker";
    panel.replaceChildren(header);
    overlay.hidden = false;
    if (item) settings(panel, item, options.update, close);
    else if (templates) showTemplatePanel(panel, library, options, close);
    else picker(panel, options);
  }
  return { open: () => show(), edit: (item: Indicator) => show(item), templates: () => show(undefined, true), close };
}

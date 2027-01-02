import { button, element, icon } from "./chart-dialog-elements.js";
import {
  appearanceColors, appearanceDefaults, candlePalette, candleSchemes, paperSchemes, papers,
  parseAppearanceBook, schemeNames, type AppearanceTheme, type AppearanceTemplate, type ChartAppearance,
} from "./chart-appearance-model.js";

function load(theme: AppearanceTheme) {
  const key = "crypto-top.chart-appearance." + theme + ".v1";
  let raw: string | null = null;
  try { raw = localStorage.getItem(key); } catch { /* Use a session-only palette. */ }
  return { key, ...parseAppearanceBook(raw, theme) };
}

export function createAppearance(redraw: () => void) {
  const root = document.documentElement;
  const books = { dark: load("dark"), light: load("light") };
  const currentTheme = () => root.dataset.theme === "light" ? "light" : "dark";
  let theme: AppearanceTheme = currentTheme();
  let draft: ChartAppearance = { ...books[theme].active };
  let templates: AppearanceTemplate[] = [];
  let opener: HTMLElement | null = null;
  const overlay = element("div", "appearance-overlay");
  overlay.hidden = true;
  const panel = element("section");
  panel.id = "chart-appearance";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-labelledby", "appearance-title");
  const heading = element("header");
  const title = element("h2", "", "图表外观");
  title.id = "appearance-title";
  const badge = element("span");
  const flip = button("", () => {
    const right = overlay.classList.toggle("on-right");
    flip.setAttribute("aria-label", right ? "移到左侧" : "移到右侧");
  });
  flip.id = "appearance-flip";
  flip.setAttribute("aria-label", "移到右侧");
  flip.append(icon("M3 5h18v14H3zM9 5v14m3-7h6m-3-3 3 3-3 3"));
  const dismiss = button("", close);
  dismiss.setAttribute("aria-label", "取消图表外观修改");
  dismiss.append(icon("M6 6l12 12M18 6 6 18"));
  heading.append(title, badge, flip, dismiss);
  const content = element("div", "appearance-body");
  const sync: (() => void)[] = [];
  const status = element("div", "appearance-notice");
  status.setAttribute("role", "status");
  function preview(settings: ChartAppearance) {
    const colors = appearanceColors(theme, settings);
    for (const [name, color] of Object.entries(colors)) root.style.setProperty(name, color);
    root.dataset.appearance = JSON.stringify(settings);
  }

  function update(message = "") {
    for (const refresh of sync) refresh();
    status.textContent = message;
    preview(draft);
    redraw();
  }

  function section(text: string) { content.append(element("h3", "", text)); }
  function control(label: string, field: HTMLElement) {
    const row = element("label", "appearance-row");
    row.append(element("span", "", label), field);
    content.append(row);
  }
  function choices(key: "paper" | "scheme") {
    const row = element("div", "appearance-" + key);
    const ids = key === "paper" ? paperSchemes : candleSchemes;
    for (const id of ids) {
      const item = button("", () => { draft = { ...draft, [key]: id }; update(); });
      item.dataset[key] = id;
      const marker = element("i");
      item.append(marker);
      const caption = element("span");
      item.append(caption);
      sync.push(() => {
        item.setAttribute("aria-pressed", String(draft[key] === id));
        if (key === "paper") {
          const [name, color] = papers[theme][id as ChartAppearance["paper"]];
          marker.style.background = color;
          caption.textContent = name;
        } else {
          const scheme = id as ChartAppearance["scheme"];
          const { up, down } = candlePalette(theme, scheme);
          marker.style.setProperty("--rise", up.candle);
          marker.style.setProperty("--fall", down.candle);
          caption.textContent = schemeNames[scheme];
        }
      });
      row.append(item);
    }
    content.append(row);
  }
  function check(key: "previous" | "border", label: string) {
    const input = element("input");
    input.type = "checkbox";
    input.id = "appearance-" + key;
    input.addEventListener("change", () => { draft[key] = input.checked; update(); });
    sync.push(() => { input.checked = draft[key]; });
    control(label, input);
  }
  function select(key: "wick" | "gridStyle" | "priceStyle" | "crosshairStyle", label: string, items: Record<string, string>) {
    const field = element("select");
    field.id = "appearance-" + key;
    for (const [value, text] of Object.entries(items)) field.append(new Option(text, value));
    field.addEventListener("change", () => { draft = { ...draft, [key]: field.value }; update(); });
    sync.push(() => { field.value = draft[key]; });
    control(label, field);
  }
  function range(key: "gridStrength" | "volumeOpacity", label: string, min: number, max: number) {
    const box = element("span", "appearance-range");
    const field = element("input");
    field.id = "appearance-" + key;
    field.type = "range";
    field.min = String(min);
    field.max = String(max);
    field.step = "5";
    field.setAttribute("aria-label", label);
    const value = element("output");
    box.append(field, value);
    field.addEventListener("input", () => { draft[key] = field.valueAsNumber; update(); });
    sync.push(() => {
      value.textContent = draft[key] + "%";
      field.value = String(draft[key]);
      field.setAttribute("aria-valuetext", value.textContent);
    });
    control(label, box);
  }

  section("画布底色");
  choices("paper");
  section("K 线配色");
  choices("scheme");
  check("previous", "普通蜡烛按前收盘价着色");
  check("border", "突出蜡烛边框");
  select("wick", "上下影线", { match: "跟随实体", neutral: "中性色", hidden: "隐藏" });
  range("volumeOpacity", "成交量不透明度", 5, 100);
  section("网格与辅助线");
  const lines = { dotted: "点线", dashed: "虚线", solid: "实线" };
  select("gridStyle", "网格线型", lines);
  range("gridStrength", "网格深浅", 20, 180);
  select("crosshairStyle", "十字线", lines);
  select("priceStyle", "最新价线", { ...lines, hidden: "隐藏" });
  section("我的外观模板");
  const editor = element("div", "appearance-editor");
  const name = element("input");
  name.id = "appearance-name";
  name.maxLength = 24;
  name.setAttribute("aria-label", "外观模板名称");
  name.placeholder = "输入模板名称";
  name.autocomplete = "off";
  const list = element("div", "appearance-templates");
  function showTemplates() {
    list.replaceChildren();
    for (const item of templates) {
      const row = element("div");
      const use = button(item.name, () => {
        draft = { ...item.settings };
        update("正在预览「" + item.name + "」");
      });
      const remove = button("删除", () => {
        templates = templates.filter(t => t !== item);
        showTemplates();
        status.textContent = "已移除，点「应用」保存修改";
        name.focus();
      });
      remove.setAttribute("aria-label", "删除外观模板 " + item.name);
      row.append(use, remove);
      list.append(row);
    }
  }
  const save = button("添加", () => {
    const label = name.value.trim();
    if (!label || templates.some(item => item.name === label)) {
      status.textContent = label ? "已有同名模板，请换个名称" : "请先输入模板名称";
      name.focus();
      return;
    }
    templates.push({ name: label, settings: { ...draft } });
    name.value = "";
    showTemplates();
    status.textContent = "已添加，点「应用」保存修改";
    content.scrollTop = content.scrollHeight;
  });
  save.id = "appearance-add";
  name.addEventListener("keydown", e => {
    if (!e.isComposing && e.key === "Enter") { e.preventDefault(); save.click(); }
  });
  editor.append(name, save);
  content.append(editor, list);
  const footer = element("footer");
  const reset = button("恢复默认", () => {
    draft = { ...appearanceDefaults(theme) };
    update("已恢复默认外观，保留自定义模板");
  });
  reset.id = "appearance-reset";
  const cancel = button("取消", close);
  cancel.id = "appearance-cancel";
  const apply = button("应用", () => {
    const book = books[theme];
    book.active = { ...draft };
    book.templates = templates.slice();
    const gridDefault = appearanceDefaults(theme).gridStyle;
    try { localStorage.setItem(book.key, JSON.stringify({ active: book.active, templates, gridDefault })); }
    catch {
      status.textContent = "本机存储不可用，外观仅本次生效";
      cancel.textContent = "关闭";
      return;
    }
    close();
  });
  apply.id = "appearance-apply";
  footer.append(reset, cancel, apply);
  panel.append(heading, content, status, footer);
  overlay.append(panel);
  document.body.append(overlay);

  function open() {
    if (!overlay.hidden) return;
    const from = document.activeElement;
    opener = from instanceof HTMLElement && from !== document.body ? from : null;
    const book = books[theme];
    badge.textContent = (theme === "light" ? "浅色" : "深色") + " · 预览";
    cancel.textContent = "取消";
    draft = { ...book.active };
    templates = book.templates.slice();
    name.value = "";
    showTemplates();
    overlay.hidden = false;
    content.scrollTop = 0;
    update();
    dismiss.focus({ preventScroll: true });
  }
  function close() {
    if (overlay.hidden) return;
    overlay.hidden = true;
    preview(books[theme].active);
    redraw();
    (opener?.getClientRects().length ? opener : document.getElementById("chart-display-toggle"))?.focus({ preventScroll: true });
    opener = null;
  }
  overlay.addEventListener("click", e => { if (e.target === overlay) close(); });
  document.addEventListener("keydown", e => {
    if (overlay.hidden || e.isComposing) return;
    if (e.key === "Escape") {
      e.stopPropagation();
      e.preventDefault();
      close();
    } else if (e.key === "Tab") {
      const inside = e.target instanceof Node && panel.contains(e.target);
      if (!inside || e.target === (e.shiftKey ? flip : apply)) {
        e.preventDefault();
        (e.shiftKey ? apply : flip).focus();
      }
    }
  }, true);
  overlay.addEventListener("keydown", e => e.stopPropagation());
  document.getElementById("chart-theme-toggle")!.addEventListener("click", () => {
    theme = currentTheme();
    preview(books[theme].active);
    redraw();
  });
  preview(books[theme].active);
  return { open, close };
}

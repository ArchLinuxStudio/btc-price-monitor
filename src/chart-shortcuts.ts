import { button, element, icon } from "./chart-dialog-elements.js";

type Shortcut = readonly [action: string, ...keys: string[]];
type ShortcutSection = { name: string; rows: Shortcut[] };

function sections(mac: boolean): ShortcutSection[] {
  const alt = mac ? "Option" : "Alt", ctrl = mac ? "⌘" : "Ctrl";
  return [
    { name: "图表导航", rows: [
      ["搜索自选品种", ctrl + "+K"],
      ["实时图切换到下一个自选", "空格"],
      ["实时图切换到上一个自选", "Shift+空格"],
      ["放大或缩小图表", "+", "-", "滚轮"],
      ["左右平移", "←", "→", "Shift+滚轮", "触控板横滑"],
      ["查看已加载的最早行情", "Home"],
      ["回到最新行情", "End"],
      ["重置视图", alt + "+R", "0", "双击时间轴"],
      ["跳转到日期", alt + "+G"],
      ["输入周期，数字表示分钟", "15", "4H", "D", "W"],
      ["打开指标列表", "/"],
      ["图表外观、配色与模板", alt + "+O"],
      ["图表快照，复制或保存 PNG", alt + "+S"],
      ["打开或收起 K 线形态筛选", alt + "+J"],
      ["价格分布 · 成交量与时间 TPO", alt + "+B"],
      ["从此处统计价格分布或设定终点", "右击交易 K 线"],
      ["关键价位 · 前期高低收与枢轴点", alt + "+K"],
      ["打开主图菜单，复制价格或 K 线", "右击主图", "Shift+F10"],
      ["以此收盘价比较涨跌", "右击 K 线"],
      ["从此处锚定 VWAP", "右击有成交量的 K 线"],
    ] },
    { name: "坐标轴", rows: [
      ["拖动时间轴缩放", "向左放大", "向右缩小"],
      ["切换百分比刻度", alt + "+P"],
      ["切换对数刻度", alt + "+L"],
      ["在价格轴上拉伸或压缩", "↑", "↓", "滚轮", "上下拖动"],
      ["在价格轴上恢复自动缩放", "双击", "Home"],
      ["打开价格轴菜单", "右击价格轴", "Shift+F10"],
      ["调整副图高度", "拖动分隔线", "双击分隔线复位"],
    ] },
    { name: "绘图与测量", rows: [
      ["在指针处画水平线", alt + "+H"],
      ["在指针处画垂直线", alt + "+V"],
      ["在指针处添加固定十字线", alt + "+C"],
      ["在主图空白处临时测量", "Shift+拖动"],
      ["画直线时按 45° 吸附", "按住 Shift"],
      ["放置或调整端点时临时切换磁吸", "按住 " + ctrl],
      ["复制未锁定的图形", ctrl + "+拖动主体"],
      ["路径或多段线退回一点", "Backspace"],
      ["完成已有两点的路径或多段线", "Enter", "双击", "右击", "Esc"],
      ["添加或编辑文字注释", "双击空白处", "双击文字"],
      ["文字注释换行", "Shift+Enter"],
      ["保存文字注释", "Enter"],
      ["删除选中图形", "Delete", "Backspace"],
      ["撤销绘图编辑", ctrl + "+Z"],
      ["重做绘图编辑", ctrl + "+Shift+Z", "Ctrl+Y"],
      ["显示或隐藏全部绘图", "Ctrl+" + alt + "+H"],
    ] },
    { name: "回放", rows: [
      ["从指定位置开始回放", "右击已收盘的 K 线"],
      ["模拟练习与战绩，实时图从最近 100 根开始", alt + "+T"],
      ["从指定位置开始模拟练习", "右击已收盘的交易 K 线"],
      ["填入模拟止损或止盈价格", "回放中右击主图"],
      ["播放或暂停", "空格"],
      ["按所选步长回退", "Shift+←"],
      ["按所选步长前进", "Shift+→"],
      ["退出回放", "Esc"],
    ] },
    { name: "窗口", rows: [
      ["打开快捷键与手势", "?", "Shift+/"],
      ["进入或退出全屏", "F11"],
      ["取消操作，空闲时退出全屏或关闭图表", "Esc"],
    ] },
  ];
}

function searchable(text: string): string {
  return text.normalize("NFKC").toLowerCase().replace(/\s*\+\s*/g, "+")
    .replace(/option|⌥/g, "alt").replace(/command|cmd|⌘/g, "ctrl")
    .replace(/arrowleft/g, "←").replace(/arrowright/g, "→").replace(/spacebar|\bspace\b/g, "空格");
}

export function findChartShortcuts(query: string, mac: boolean, group = ""): ShortcutSection[] {
  const terms = searchable(query.trim()).split(/\s+/);
  return sections(mac).filter(section => !group || section.name === group).map(({ name, rows }) => ({
    name,
    rows: rows.filter(row => {
      const text = searchable(name + " " + row.join(" "));
      return terms.every(term => text.includes(term));
    }),
  })).filter(section => section.rows.length);
}

export function isShortcutGuideKey(event: Pick<KeyboardEvent, "key" | "keyCode" | "isComposing" | "code" | "shiftKey"
  | "repeat" | "defaultPrevented" | "altKey" | "ctrlKey" | "metaKey">): boolean {
  const question = event.key === "?" || event.key === "？" || (event.shiftKey && event.code === "Slash" && event.key === "/");
  return question && !event.defaultPrevented && !event.repeat
    && !event.isComposing && event.keyCode !== 229 && !event.altKey && !event.ctrlKey && !event.metaKey;
}

export function createChartShortcuts() {
  const mac = /Mac/i.test(navigator.platform);
  const trigger = document.querySelector<HTMLButtonElement>("#show-chart-shortcuts")!;
  const settings = document.querySelector<HTMLButtonElement>("#chart-display-toggle")!;
  const canvas = document.querySelector<HTMLElement>("#candle-canvas")!;
  const overlay = element("div", "chart-shortcuts-overlay");
  overlay.hidden = true;
  const panel = element("section");
  panel.id = "chart-shortcuts";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-labelledby", "chart-shortcut-heading");
  const header = element("header");
  const heading = element("h2", "", "快捷键与手势");
  heading.id = "chart-shortcut-heading";
  const dismiss = button("", close);
  dismiss.setAttribute("aria-label", "关闭快捷键与手势");
  dismiss.append(icon("M5 5l14 14M19 5 5 19"));
  header.append(heading, dismiss);

  const search = element("div", "chart-shortcut-search");
  const input = element("input");
  input.id = "chart-shortcut-search";
  input.placeholder = "搜索操作或按键，如「测量」或 Shift";
  input.maxLength = 100;
  input.autocomplete = "off";
  input.spellcheck = false;
  input.setAttribute("aria-label", "搜索操作或按键");
  const clear = button("", () => { input.value = ""; render(); input.focus(); });
  clear.setAttribute("aria-label", "清空搜索");
  clear.append(icon("M6 6l12 12M6 18L18 6"));
  search.append(icon("M17 10a7 7 0 1 1-14 0 7 7 0 1 1 14 0Zm-2 5 6 6"), input, clear);

  let group = "";
  const groups = element("div", "chart-shortcut-groups");
  groups.setAttribute("role", "group");
  groups.setAttribute("aria-label", "快捷键分类");
  const filters = ["", ...sections(mac).map(section => section.name)].map(name => {
    const tab = button(name || "全部", () => { group = name; render(); });
    groups.append(tab);
    return { name, tab };
  });
  const results = element("div", "chart-shortcut-list");
  results.tabIndex = 0;
  results.setAttribute("role", "region");
  results.setAttribute("aria-label", "快捷键列表");
  const total = element("span");
  total.setAttribute("role", "status");
  const footer = element("footer");
  footer.append(element("span", "", "使用方向键或回放快捷键前，先点一下图表"), total);
  panel.append(header, search, groups, results, footer);
  overlay.append(panel);
  document.body.append(overlay);

  function render() {
    clear.hidden = !input.value;
    for (const { name, tab } of filters) tab.setAttribute("aria-pressed", String(group === name));
    const fragment = document.createDocumentFragment();
    let count = 0;
    for (const { name, rows } of findChartShortcuts(input.value, mac, group)) {
      const list = element("dl");
      for (const [action, ...keys] of rows) {
        const choices = element("dd");
        choices.append(...keys.map(key => element("kbd", "", key)));
        list.append(element("dt", "", action), choices);
      }
      count += rows.length;
      fragment.append(element("h3", "", name), list);
    }
    if (!count) fragment.append(element("p", "", group ? "此分类没有匹配项，试试「全部」" : "没有匹配的快捷键或手势"));
    total.textContent = count + " 项";
    results.replaceChildren(fragment);
    results.scrollTop = 0;
  }

  let previous: HTMLElement | null = null;
  function open(opener: Element | null) {
    if (!overlay.hidden) return;
    previous = opener instanceof HTMLElement && opener !== document.body ? opener : canvas;
    input.value = group = "";
    render();
    overlay.hidden = false;
    input.focus({ preventScroll: true });
  }
  function close() {
    if (overlay.hidden) return;
    overlay.hidden = true;
    (previous?.getClientRects().length ? previous : canvas).focus({ preventScroll: true });
    previous = null;
  }

  trigger.addEventListener("click", () => open(settings));
  overlay.addEventListener("click", event => { if (event.target === overlay) close(); });
  input.addEventListener("input", render);
  // A click on noninteractive text can return focus to the document on WebKit.
  function guard(event: KeyboardEvent) {
    if (overlay.hidden) return;
    if (event.currentTarget === document && event.target instanceof Node && overlay.contains(event.target)) return;
    event.stopPropagation();
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "Tab") {
      if (!(event.target instanceof Node) || !panel.contains(event.target) || event.target === (event.shiftKey ? dismiss : results)) {
        event.preventDefault();
        (event.shiftKey ? results : dismiss).focus();
      }
    } else if (event.target === input && (event.key === "PageDown" || event.key === "PageUp")) {
      event.preventDefault();
      results.scrollTop += results.clientHeight * (event.key === "PageDown" ? 1 : -1);
    }
  }
  overlay.addEventListener("keydown", guard);
  document.addEventListener("keydown", guard, true);
  function handleKey(event: KeyboardEvent): boolean {
    if (!isShortcutGuideKey(event) || !overlay.hidden) return false;
    if (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable],[role="textbox"]')) return false;
    const busy = '[role="dialog"],[role="alertdialog"],[role="menu"],.chart-tool-popup,#drawing-text-editor';
    if (Array.from(document.querySelectorAll(busy)).some(node => node.getClientRects().length)) return false;
    event.preventDefault();
    open(document.activeElement);
    return true;
  }
  return { close, handleKey };
}

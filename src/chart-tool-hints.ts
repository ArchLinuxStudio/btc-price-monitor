import type { DrawingTool } from "./chart-drawing-model.js";

const descriptions: Record<DrawingTool, string> = {
  trend: "点选两端，按住 Shift 可沿 45° 吸附",
  ray: "点选两点，从起点穿过第二点延伸",
  extended: "点选两点，直线向两端延伸",
  horizontal: "单击标记一个价位",
  "horizontal-ray": "从选定的价位水平向右延伸",
  vertical: "单击标记一个时间点",
  "cross-line": "单击固定时间和价格",
  channel: "先选两点确定方向，再选第三点确定宽度",
  pitchfork: "先点中线起点，再选两侧转折点",
  fibonacci: "点选走势的起点和终点，查看回撤价位",
  "fib-extension": "依次点选趋势起点、趋势终点和回调终点",
  "fib-time-zone": "点选两个时间点，按斐波那契数列标出时间线",
  "trend-fib-time": "先选两点确定时长，再选第三点作为推算起点",
  rectangle: "点选两个对角，标出一个区域",
  triangle: "依次点选三个顶点，标出三角区域",
  arrow: "从起点拖到要指向的位置",
  "arrow-marker": "从起点拖到目标位置，画出实心箭头",
  "arrow-up": "单击要标记的位置，箭头向上指向该点",
  "arrow-down": "单击要标记的位置，箭头向下指向该点",
  "rotated-rectangle": "先选中轴两端，再点选一侧确定矩形半宽",
  path: "逐点连接，按住 Shift 可沿 45° 吸附，双击终点完成带箭头的路径",
  polyline: "逐点连接，按住 Shift 可沿 45° 吸附，点起点闭合或双击完成",
  arc: "先选起点和终点，再点选一侧确定弧高",
  "double-curve": "点选两端，拖动两个控制点调整弯曲方向",
  circle: "先点圆心，再点圆周上的一点确定半径",
  ellipse: "先选轴线两端，再选第三点确定宽度",
  curve: "先选起点和终点，再点选曲线经过的位置",
  brush: "按住拖动自由绘制，松开完成一笔",
  highlighter: "按住拖动，用半透明粗线标出重点，松开完成",
  text: "单击添加文字，双击已有注释可编辑",
  range: "点选起止位置保存测量。在空白处按住 Shift 拖动可临时测量",
  "price-range": "点选两个价位，测量价差和涨跌幅",
  "date-range": "点选起止时间，查看经过的时长和 K 线间隔数",
};

const shortcuts: Partial<Record<DrawingTool, string>> = { horizontal: "Alt+H", vertical: "Alt+V", "cross-line": "Alt+C" };

function describe(button: HTMLButtonElement): [string, string, string?] {
  const name = button.getAttribute("aria-label")!;
  const tool = (button.dataset.currentTool ?? button.dataset.drawingTool) as DrawingTool | undefined;
  if (tool) return [name, descriptions[tool], shortcuts[tool]];
  if (button.dataset.favoriteToggle) return [name, "在图表上快速使用常用工具"];
  const pressed = button.getAttribute("aria-pressed") === "true";
  switch (button.id) {
    case "toggle-crosshair":
      return pressed ? ["隐藏十字光标", "保留图上已绘制的固定十字线"] : [name, "跟随指针查看时间和价格"];
    case "drawing-magnet":
      return [name, "点击切换弱磁吸、强磁吸和关闭。按住 Ctrl 或 ⌘ 临时切换，吸附到开高低收。"];
    case "stay-in-drawing":
      return [name, "完成后继续使用同一工具，按 Esc 退出绘制"];
    case "toggle-drawing-favorites":
      return [name, "点绘图菜单或文字工具旁的星标加入收藏，拖动工具栏可调整位置"];
    case "lock-all-drawings":
      return [name, pressed ? "单独锁定的图形仍保持锁定" : "防止拖动图表时误移图形"];
    case "hide-all-drawings":
      return [name, pressed ? "选择绘图工具或对象树中的图形也可恢复显示" : "暂时隐藏绘图，保留指标和十字光标", "Ctrl+Alt+H"];
    case "delete-drawing":
      return [name, button.disabled ? "请先在图上或对象树中选中图形" : "删除后可通过撤销恢复", "Delete"];
    case "more-drawing-tools":
      return [name, "选择直线、射线、通道或干草叉"];
    case "more-fib-tools":
      return [name, "选择回撤、趋势扩展或时间分析工具"];
    case "more-shape-tools":
      return [name, "选择画笔、箭头、路径或几何图形"];
    case "more-range-tools":
      return [name, "选择测量工具，也可在图上按住 Shift 拖动临时测量"];
    default:
      return [name, ""];
  }
}

/** Share one noninteractive hint between the drawing rail and its open menu. */
export function bindChartToolHints(): void {
  const rail = document.querySelector<HTMLElement>(".chart-tool-rail")!;
  const hint = document.querySelector<HTMLElement>("#chart-tool-hint")!;
  let current: HTMLButtonElement | null = null;
  let timer: number | undefined;
  let keyboard = true;

  function hide(): void {
    window.clearTimeout(timer);
    current?.removeAttribute("aria-describedby");
    current = null;
    hint.hidden = true;
    document.removeEventListener("pointermove", hide);
  }

  function show(button: HTMLButtonElement): void {
    const menu = button.closest(".chart-tool-popup");
    if (!button.getClientRects().length || (!menu && rail.querySelector(".chart-tool-popup:not([hidden])"))) {
      hide();
      return;
    }
    const [name, description, shortcut] = describe(button);
    const heading = document.createElement("strong");
    heading.textContent = name;
    if (shortcut) {
      const key = document.createElement("kbd");
      key.textContent = shortcut;
      heading.append(key);
    }
    hint.replaceChildren(heading, description);
    button.setAttribute("aria-describedby", hint.id);
    const anchor = button.getBoundingClientRect();
    const center = anchor.top + anchor.height / 2;
    const left = (menu ?? rail).getBoundingClientRect().right + 10;
    hint.style.left = left + "px";
    hint.style.maxWidth = Math.min(250, window.innerWidth - left - 6) + "px";
    hint.hidden = false;
    const height = hint.offsetHeight;
    const top = Math.max(6, Math.min(center - height / 2, window.innerHeight - height - 6));
    hint.style.top = top + "px";
    hint.style.setProperty("--hint-arrow", center - top + "px");
  }

  for (const button of rail.querySelectorAll("button")) {
    button.addEventListener("pointerenter", event => {
      if (event.pointerType === "touch" || event.buttons) return;
      hide();
      current = button;
      timer = window.setTimeout(() => show(button), 350);
    });
    button.addEventListener("focus", () => {
      if (!keyboard) return;
      hide();
      current = button;
      show(button);
      document.addEventListener("pointermove", hide);
    });
    const leave = () => { if (current === button) hide(); };
    button.addEventListener("pointerleave", leave);
    button.addEventListener("blur", leave);
  }
  window.addEventListener("pointerdown", () => { keyboard = false; hide(); }, true);
  window.addEventListener("keydown", event => {
    keyboard = true;
    if (event.key !== "Escape" || !current) return;
    const visible = !hint.hidden;
    hide();
    if (!visible) return;
    event.preventDefault();
    event.stopPropagation();
  }, true);
  document.addEventListener("focusin", event => {
    if (current && event.target !== current) hide();
  });
  rail.addEventListener("click", hide, true);
  rail.addEventListener("scroll", event => {
    // Keyboard focus can scroll a long drawing menu after its focus event.
    if (keyboard && current && current === document.activeElement && event.target instanceof HTMLElement) {
      const button = current.getBoundingClientRect();
      const viewport = event.target.getBoundingClientRect();
      if (button.bottom > viewport.top && button.top < viewport.bottom) {
        show(current);
        return;
      }
    }
    hide();
  }, true);
  window.addEventListener("blur", hide);
  window.addEventListener("resize", hide);
  document.addEventListener("visibilitychange", hide);
}

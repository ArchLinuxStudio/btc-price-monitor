import { drawingAnchorCount, isMultiPoint, type DrawingTool } from "./chart-drawing-model.js";

export const toolNames: Readonly<Record<DrawingTool, string>> = {
  text: "文字注释",
  "cross-line": "固定十字线", arrow: "箭头", triangle: "三角形",
  "arrow-marker": "箭头标记", "arrow-up": "向上箭头", "arrow-down": "向下箭头",
  "rotated-rectangle": "旋转矩形", path: "路径", polyline: "多段线", arc: "圆弧", "double-curve": "双曲线",
  pitchfork: "安德鲁干草叉", "fib-extension": "趋势斐波那契扩展",
  "fib-time-zone": "斐波那契时间周期", "trend-fib-time": "趋势斐波那契时间",
  "price-range": "价格范围", "date-range": "日期范围",
  circle: "圆形", ellipse: "椭圆", curve: "曲线", brush: "画笔", highlighter: "荧光笔",
  trend: "趋势线", horizontal: "水平线", vertical: "垂直线", rectangle: "矩形", fibonacci: "斐波那契回撤",
  "horizontal-ray": "水平射线", ray: "射线", extended: "延长线", channel: "平行通道", range: "日期和价格范围",
};

export const angleTools: ReadonlySet<DrawingTool> = new Set<DrawingTool>([
  "trend", "ray", "extended", "channel", "arrow", "arrow-marker", "rotated-rectangle",
]);
const threePointSteps: Partial<Record<DrawingTool, readonly [string, string, string]>> = {
  channel: ["点选通道起点", "点选基线终点", "点选另一侧边界，确定宽度"],
  triangle: ["点选第一个顶点", "点选第二个顶点", "点选第三个顶点，闭合三角形"],
  pitchfork: ["点选中线起点", "点选一个转折点", "点选另一侧转折点，确定中线方向"],
  "fib-extension": ["点选趋势起点", "点选不同价位的趋势终点", "点选回调终点，向右绘制扩展位"],
  "trend-fib-time": ["点选趋势起点", "点选另一根 K 线确定时间跨度", "点选第三点，从这里开始投射"],
  ellipse: ["点选轴线起点", "点选轴线终点", "点选轴线外的位置确定宽度"],
  curve: ["点选起点", "点选终点", "点选曲线经过的位置"],
  "rotated-rectangle": ["点选中轴起点", "点选中轴终点", "点选中轴一侧，确定矩形半宽"],
  arc: ["点选起点", "点选终点", "在连线一侧点选，确定弧高"],
};
const twoPointSteps: Partial<Record<DrawingTool, readonly [string, string]>> = {
  "double-curve": ["点选起点", "点选终点，完成后可拖动两个控制点"],
  "fib-time-zone": ["点选周期起点", "点选另一根 K 线确定一个周期"],
  "date-range": ["点选起始时间", "点选另一根 K 线测量时长"],
  "price-range": ["点选起始价格", "点选另一价位测量涨跌幅"],
  circle: ["点选圆心", "点选圆周确定半径"],
};

export function placementHint(tool: DrawingTool, placed: number): string {
  if (isMultiPoint(tool)) {
    const close = tool === "polyline" && placed >= 3 ? " · 点起点闭合" : "";
    const finish = placed < 2 ? "Esc 取消" : "双击、右击、Enter 或 Esc 完成" + close;
    return toolNames[tool] + (placed ? " · 逐点连接 · Backspace 退一点" : " · 点选起点") + " · " + finish;
  }
  let step = "点选位置";
  const steps = threePointSteps[tool] ?? twoPointSteps[tool];
  if (steps) {
    step = steps[placed];
  } else if (drawingAnchorCount(tool) === 2) {
    step = placed ? "点选终点" : "点选起点，再点终点";
  }
  if (angleTools.has(tool) && placed < 2) step += " · Shift 按 45° 吸附";
  return toolNames[tool] + " · " + step + " · Esc 取消";
}

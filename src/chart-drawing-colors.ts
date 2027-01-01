import type { DrawingTool } from "./chart-drawing-model.js";

export interface DrawingColors {
  readonly tools: Readonly<Record<DrawingTool, string>>;
  readonly rangeDown: string;
  readonly pitchforkCenter: string;
  readonly rangeLabel: string;
  readonly rangeOpacity: number;
  readonly shapeOpacity: number;
  readonly channelOpacity: number;
  readonly rectangleOpacity: number;
  readonly label: string;
  readonly labelText: string;
  readonly markerText: string;
  readonly selection: string;
  readonly handle: string;
  readonly note: string;
  readonly selectedNote: string;
}

const blue = "#2962ff";
const purple = "#a02bb4";
const levelGray = "#808080";
const dark: DrawingColors = {
  tools: {
    trend: blue, ray: blue, extended: blue, arrow: blue,
    horizontal: blue, "horizontal-ray": blue, vertical: blue, "cross-line": blue,
    channel: blue, pitchfork: blue, triangle: "#089981", rectangle: purple,
    circle: "#ff9800", ellipse: "#f23645", curve: blue, brush: "#00bcd4", highlighter: "#f23645",
    "arrow-marker": "#1e53e5", "arrow-up": "#089981", "arrow-down": "#cc2f3c", "rotated-rectangle": "#4caf50",
    path: blue, polyline: "#00bcd4", arc: "#e91e63", "double-curve": "#7e57c2",
    fibonacci: levelGray, "fib-extension": levelGray, "fib-time-zone": levelGray, "trend-fib-time": levelGray,
    range: blue, "price-range": blue, "date-range": blue, text: "#91b3ff",
  },
  rangeDown: "#f23645",
  pitchforkCenter: "#f23645",
  rangeLabel: "#222222",
  rangeOpacity: 0.15,
  shapeOpacity: 0.2,
  channelOpacity: 0.2,
  rectangleOpacity: 0.2,
  label: "#000000",
  labelText: "#ffffff",
  markerText: "#ffffff",
  selection: "#1e53e5",
  handle: "#000000",
  note: "#00000080",
  selectedNote: "#22222280",
};

const light: DrawingColors = {
  tools: {
    trend: "#2962ff", ray: "#1860c5", extended: "#4859cf", arrow: "#a44808",
    horizontal: "#9f5a00", "horizontal-ray": "#9f5a00", vertical: "#59637a", "cross-line": "#006d92",
    channel: "#096da2", pitchfork: "#2168bf", triangle: "#7644bc", rectangle: "#693dc1",
    circle: "#953ba9", ellipse: "#6550be", curve: "#067485", brush: "#1e60cb", highlighter: "#d28000",
    "arrow-marker": "#1e53e5", "arrow-up": "#089981", "arrow-down": "#cc2f3c", "rotated-rectangle": "#388e3c",
    path: blue, polyline: "#008697", arc: "#e91e63", "double-curve": "#673ab7",
    fibonacci: "#006e65", "fib-extension": "#006b56", "fib-time-zone": "#006b83", "trend-fib-time": "#643db8",
    range: "#007559", "price-range": "#007559", "date-range": "#1b56bd", text: "#153b7d",
  },
  rangeDown: "#c42642",
  pitchforkCenter: "#2168bf",
  rangeLabel: "#f5f8ff",
  rangeOpacity: 0.12,
  shapeOpacity: 0.1,
  channelOpacity: 0.12,
  rectangleOpacity: 0,
  label: "#f5f8ff",
  labelText: "#172135",
  markerText: "#ffffff",
  selection: "#2962ff",
  handle: "#ffffff",
  note: "#f6f9ff80",
  selectedNote: "#e0ebff80",
};

export function drawingColors(theme: string | undefined): DrawingColors {
  return theme === "light" ? light : dark;
}

// Key by the displayed ratio. Clipping or reversing a drawing can change the visible level order.
const priceLevels: Readonly<Record<string, string>> = {
  "23.6%": "#f23645", "38.2%": "#ff9800", "50%": "#4caf50", "61.8%": "#089981",
  "78.6%": "#00bcd4", "161.8%": blue, "261.8%": "#f23645",
};
const timeLevels: Readonly<Record<string, string>> = {
  "0.382": "#f23645", "0.618": "#4caf50", "1": "#089981", "2": blue, "2.618": purple,
};

export function fibLevelColor(colors: DrawingColors, tool: DrawingTool, label: string, text = false): string {
  if (colors === light) return colors.tools[tool];
  const color = tool === "fib-time-zone" ? (label === "0" ? levelGray : blue)
    : tool === "trend-fib-time" ? timeLevels[label] : priceLevels[label.split(" ", 1)[0]];
  // Keep small labels at 4.5:1 on black even where the stroke itself is darker.
  return text && (color === blue || color === purple) ? levelGray : color ?? levelGray;
}

import type { DrawingTool } from "./chart-drawing-model.js";

export interface DrawingColors {
  readonly tools: Readonly<Record<DrawingTool, string>>;
  readonly rangeDown: string;
  readonly label: string;
  readonly labelText: string;
  readonly markerText: string;
  readonly selection: string;
  readonly handle: string;
  readonly note: string;
  readonly selectedNote: string;
}

const dark: DrawingColors = {
  tools: {
    trend: "#76a8ff", ray: "#83b6ff", extended: "#91a2ff", arrow: "#ffb765",
    horizontal: "#f2bc55", "horizontal-ray": "#f2bc55", vertical: "#bbc3d3", "cross-line": "#59c5e8",
    channel: "#68bee8", pitchfork: "#78b5fc", triangle: "#b598ff", rectangle: "#ad94f1",
    circle: "#da98f8", ellipse: "#b1a2ff", curve: "#6cd8e3", brush: "#80b5ff", highlighter: "#ffdb4c",
    fibonacci: "#68cfc2", "fib-extension": "#63ddba", "fib-time-zone": "#67d5e8", "trend-fib-time": "#b7a6ff",
    range: "#58d4ad", "price-range": "#58d4ad", "date-range": "#80afff", text: "#b1d1ff",
  },
  rangeDown: "#ff797f",
  label: "#1e2639",
  labelText: "#f2f4f8",
  markerText: "#0c2031",
  selection: "#82b1ff",
  handle: "#131722",
  note: "rgba(24, 32, 50, .94)",
  selectedNote: "#21385e",
};

const light: DrawingColors = {
  tools: {
    trend: "#2962ff", ray: "#1860c5", extended: "#4859cf", arrow: "#a44808",
    horizontal: "#9f5a00", "horizontal-ray": "#9f5a00", vertical: "#59637a", "cross-line": "#006d92",
    channel: "#096da2", pitchfork: "#2168bf", triangle: "#7644bc", rectangle: "#693dc1",
    circle: "#953ba9", ellipse: "#6550be", curve: "#067485", brush: "#1e60cb", highlighter: "#d28000",
    fibonacci: "#006e65", "fib-extension": "#006b56", "fib-time-zone": "#006b83", "trend-fib-time": "#643db8",
    range: "#007559", "price-range": "#007559", "date-range": "#1b56bd", text: "#16438c",
  },
  rangeDown: "#c42642",
  label: "#f5f8ff",
  labelText: "#172135",
  markerText: "#ffffff",
  selection: "#2962ff",
  handle: "#ffffff",
  note: "rgba(246, 249, 255, .94)",
  selectedNote: "#e0ebff",
};

export function drawingColors(theme: string | undefined): DrawingColors {
  return theme === "light" ? light : dark;
}

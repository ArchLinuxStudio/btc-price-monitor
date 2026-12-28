const anchorCounts = {
  trend: 2, horizontal: 1, vertical: 1, rectangle: 2, fibonacci: 2,
  "horizontal-ray": 1, ray: 2, extended: 2, channel: 3, range: 2, text: 1,
  "cross-line": 1, arrow: 2, triangle: 3, pitchfork: 3, "fib-extension": 3,
  "fib-time-zone": 2, "trend-fib-time": 3, "price-range": 2, "date-range": 2,
  circle: 2, ellipse: 3, curve: 3, brush: 1, highlighter: 1,
  "arrow-marker": 2, "arrow-up": 1, "arrow-down": 1, "rotated-rectangle": 3,
  path: 1, polyline: 1, arc: 3, "double-curve": 4,
} as const;

export type DrawingTool = keyof typeof anchorCounts;

/** Count of named anchors. Freehand and multi-point tools store the rest in points. */
export function drawingAnchorCount(tool: DrawingTool): 1 | 2 | 3 | 4 {
  return anchorCounts[tool];
}

export function isRangeTool(tool: DrawingTool): boolean {
  return tool === "range" || tool === "price-range" || tool === "date-range";
}

export function isFibTimeTool(tool: DrawingTool): boolean {
  return tool === "fib-time-zone" || tool === "trend-fib-time";
}

export function isFreehand(tool: unknown): tool is "brush" | "highlighter" {
  return tool === "brush" || tool === "highlighter";
}

export function isMultiPoint(tool: unknown): tool is "path" | "polyline" {
  return tool === "path" || tool === "polyline";
}

export function isArrowMark(tool: DrawingTool): boolean {
  return tool === "arrow-marker" || tool === "arrow-up" || tool === "arrow-down";
}

export function isPathTool(tool: DrawingTool): boolean {
  return isFreehand(tool) || isMultiPoint(tool) || isArrowMark(tool)
    || tool === "circle" || tool === "ellipse" || tool === "curve"
    || tool === "rotated-rectangle" || tool === "arc" || tool === "double-curve";
}

export const STROKE_POINT_LIMIT = 512;

export interface DrawingAnchor {
  readonly time: number;
  readonly price: number;
}

export interface ChartDrawing {
  readonly tool: DrawingTool;
  readonly start: DrawingAnchor;
  readonly end?: DrawingAnchor;
  readonly third?: DrawingAnchor;
  readonly fourth?: DrawingAnchor;
  /** Samples or vertices after start. Closed polylines repeat start at the end. */
  readonly points?: readonly DrawingAnchor[];
  readonly text?: string;
  readonly locked?: boolean;
}

export function isClosedPolyline(drawing: ChartDrawing): boolean {
  const { tool, start, points } = drawing;
  if (tool !== "polyline" || !points || points.length < 3) return false;
  const last = points[points.length - 1];
  return last.time === start.time && last.price === start.price;
}

export const DRAWING_TEXT_LIMIT = 500;

/** Keep Unicode code points intact and use LF for every line break. */
export function normalizeDrawingText(value: string): string {
  const clean = value.replace(/\r\n?|\u2028|\u2029/g, "\n").replace(/\t/g, " ")
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f-\u009f\ud800-\udfff]/gu, "").trim();
  return Array.from(clean).slice(0, DRAWING_TEXT_LIMIT).join("").trimEnd();
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function isAnchor(value: unknown): value is DrawingAnchor {
  return isRecord(value) && Object.keys(value).every(key => key === "time" || key === "price")
    && typeof value.time === "number" && Number.isSafeInteger(value.time)
    && value.time >= 0 && value.time <= 8.64e15 && typeof value.price === "number"
    && Number.isFinite(value.price) && value.price >= 0;
}

export function isDrawing(value: unknown): value is ChartDrawing {
  if (!isRecord(value) || !isAnchor(value.start)) return false;
  if ("locked" in value && typeof value.locked !== "boolean") return false;
  if (isFreehand(value.tool) || isMultiPoint(value.tool)) {
    return Object.keys(value).every(key => key === "tool" || key === "start" || key === "points" || key === "locked")
      && Array.isArray(value.points) && value.points.length > 0 && value.points.length <= STROKE_POINT_LIMIT
      && value.points.every(isAnchor);
  }
  if (value.tool === "text") {
    return Object.keys(value).every(key => key === "tool" || key === "start" || key === "text" || key === "locked")
      && typeof value.text === "string" && value.text.length > 0 && value.text.length <= DRAWING_TEXT_LIMIT * 2
      && value.text === normalizeDrawingText(value.text);
  }
  if (!Object.keys(value).every(key => key === "tool" || key === "start" || key === "end"
    || key === "third" || key === "fourth" || key === "locked")) return false;
  if (typeof value.tool !== "string" || !Object.prototype.hasOwnProperty.call(anchorCounts, value.tool)) return false;
  const count = drawingAnchorCount(value.tool as DrawingTool);
  return (count >= 2 ? isAnchor(value.end) : value.end === undefined)
    && (count >= 3 ? isAnchor(value.third) : value.third === undefined)
    && (count === 4 ? isAnchor(value.fourth) : value.fourth === undefined);
}

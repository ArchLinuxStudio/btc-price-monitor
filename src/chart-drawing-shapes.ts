import type { ChartPoint } from "./chart-crosshair.js";

// Target a quarter CSS pixel of chord error. Limit work when a drawing is zoomed far offscreen.
const tolerance = 0.25;
const maxSegments = 512;

function finite(point: ChartPoint): boolean {
  return Number.isFinite(point.x) && Number.isFinite(point.y);
}

/** Shared screen-space path for the canvas stroke, fill and hit testing. */
export function shapePath(tool: string, start: ChartPoint, end: ChartPoint, third?: ChartPoint): ChartPoint[] {
  if (tool !== "circle" && tool !== "ellipse" && tool !== "curve") return [];
  const dx = end.x - start.x, dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  if (!length || !Number.isFinite(length)) return [];
  const mid = { x: start.x + dx / 2, y: start.y + dy / 2 };
  const nx = dy / length, ny = -dx / length;
  let width = length;
  if (tool !== "circle") {
    if (!third) return [start, end];
    // The signed perpendicular distance sets the second radius, independent of drift along the axis.
    width = (third.x - start.x) * nx + (third.y - start.y) * ny;
    if (!Number.isFinite(width) || Math.abs(width) < 1e-8) return [];
    if (tool === "curve") {
      // Offset the chord by 4t(1-t) so the curve passes through the third handle at t = 1/2.
      const bx = third.x - mid.x, by = third.y - mid.y;
      const steps = Math.min(maxSegments, 2 * Math.ceil(Math.sqrt(Math.hypot(bx, by) / tolerance) / 2));
      const path = [start];
      for (let i = 1; i < steps; i++) {
        const t = i / steps, bend = 4 * t * (1 - t);
        path.push(i * 2 === steps ? third : {
          x: start.x + dx * t + bx * bend, y: start.y + dy * t + by * bend,
        });
      }
      path.push(end);
      return path.every(finite) ? path : [];
    }
  }

  const circle = tool === "circle";
  const center = circle ? start : mid;
  const first = circle ? end : start;
  const radius = circle ? length : length / 2;
  // A multiple of four samples both ends of each axis, even on very small shapes.
  const count = 2 * Math.PI * Math.sqrt(Math.max(radius, Math.abs(width)) / (8 * tolerance));
  const steps = Math.min(maxSegments, Math.max(16, 4 * Math.ceil(count / 4)));
  const path = [first];
  for (let i = 1; i < steps; i++) {
    if (!circle && i * 2 === steps) {
      path.push(end);
      continue;
    }
    const angle = 2 * Math.PI * i / steps;
    const along = Math.cos(angle), across = width * Math.sin(angle);
    path.push({
      x: center.x + (first.x - center.x) * along + nx * across,
      y: center.y + (first.y - center.y) * along + ny * across,
    });
  }
  path.push(first);
  return path.every(finite) ? path : [];
}

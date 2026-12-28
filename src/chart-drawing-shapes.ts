import type { ChartPoint } from "./chart-crosshair.js";

// Target a quarter CSS pixel of chord error. Limit work when a drawing is zoomed far offscreen.
const tolerance = 0.25;
const maxSegments = 512;

function finite(point: ChartPoint): boolean {
  return Number.isFinite(point.x) && Number.isFinite(point.y);
}

/** Keep the mark size in CSS pixels and put its point exactly at the specified quote. */
export function arrowOutline(tip: ChartPoint, tail: ChartPoint, fixed: boolean): ChartPoint[] {
  const dx = tail.x - tip.x, dy = tail.y - tip.y;
  const length = Math.hypot(dx, dy);
  if (!length || !Number.isFinite(length)) return [];
  const head = fixed ? 10 : Math.min(28, length * 0.55);
  const wing = fixed ? 9 : head * 0.7;
  const shaft = wing * 0.4;
  const point = (along: number, across: number) => ({
    x: tip.x + along * (dx / length) - across * (dy / length),
    y: tip.y + along * (dy / length) + across * (dx / length),
  });
  return [tip, point(head, wing), point(head, shaft), point(length, shaft),
    point(length, -shaft), point(head, -shaft), point(head, -wing), tip];
}

function doubleCurve(a: ChartPoint, b: ChartPoint, c: ChartPoint, d: ChartPoint): ChartPoint[] {
  if (!finite(c) || !finite(d)) return [];
  // Bound chord error using the larger of the cubic's two endpoint second derivatives.
  const bend = Math.max(Math.hypot(a.x - 2 * c.x + d.x, a.y - 2 * c.y + d.y),
    Math.hypot(c.x - 2 * d.x + b.x, c.y - 2 * d.y + b.y));
  const steps = Math.min(maxSegments, Math.max(4, Math.ceil(Math.sqrt(6 * bend / (8 * tolerance)))));
  const path = [a];
  for (let i = 1; i < steps; i++) {
    const t = i / steps, s = 1 - t;
    path.push({
      x: s ** 3 * a.x + 3 * s * s * t * c.x + 3 * s * t * t * d.x + t ** 3 * b.x,
      y: s ** 3 * a.y + 3 * s * s * t * c.y + 3 * s * t * t * d.y + t ** 3 * b.y,
    });
  }
  path.push(b);
  return path.every(finite) ? path : [];
}

/** Circular segment from a chord and its signed height, including arcs over 180°. */
function arcPath(start: ChartPoint, end: ChartPoint, mid: ChartPoint, nx: number, ny: number,
  length: number, width: number): ChartPoint[] {
  const height = Math.abs(width);
  const radius = height / 2 + length * length / (8 * height);
  const halfAngle = 2 * Math.atan2(height, length / 2);
  const steps = Math.min(maxSegments, 2 * Math.ceil(halfAngle * Math.sqrt(radius / (8 * tolerance))));
  const path = [start];
  for (let i = 1; i < steps; i++) {
    const angle = (2 * i / steps - 1) * halfAngle;
    const along = radius * Math.sin(angle);
    const across = width - Math.sign(width) * 2 * radius * Math.sin(angle / 2) ** 2;
    path.push({ x: mid.x - ny * along + nx * across, y: mid.y + nx * along + ny * across });
  }
  path.push(end);
  return path.every(finite) ? path : [];
}

/** Shared screen-space path for the canvas stroke, fill and hit testing. */
export function shapePath(
  tool: string, start: ChartPoint, end: ChartPoint, third?: ChartPoint, fourth?: ChartPoint,
): ChartPoint[] {
  if (tool !== "circle" && tool !== "ellipse" && tool !== "curve" && tool !== "double-curve"
    && tool !== "arc" && tool !== "rotated-rectangle") return [];
  const dx = end.x - start.x, dy = end.y - start.y;
  const length = Math.hypot(dx, dy);
  if (!length || !Number.isFinite(length)) return [];
  const mid = { x: start.x + dx / 2, y: start.y + dy / 2 };
  const nx = dy / length, ny = -dx / length;
  let width = length;
  if (tool !== "circle") {
    if (!third) return [start, end];
    if (tool === "double-curve") return fourth ? doubleCurve(start, end, third, fourth) : [start, end];
    // The signed perpendicular distance sets the second radius, independent of drift along the axis.
    width = (third.x - start.x) * nx + (third.y - start.y) * ny;
    if (!Number.isFinite(width) || Math.abs(width) < 1e-8) return [];
    if (tool === "arc") return arcPath(start, end, mid, nx, ny, length, width);
    if (tool === "rotated-rectangle") {
      const offset = (p: ChartPoint, amount: number) => ({ x: p.x + amount * nx, y: p.y + amount * ny });
      const first = offset(start, width);
      const path = [first, offset(end, width), offset(end, -width), offset(start, -width), first];
      return path.every(finite) ? path : [];
    }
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

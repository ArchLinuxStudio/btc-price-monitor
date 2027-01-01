const chartStyles = [
  "candles", "hollow", "bars", "high-low", "line", "line-markers", "step-line", "area",
] as const;

export type ChartStyle = typeof chartStyles[number];

export function isChartStyle(value: unknown): value is ChartStyle {
  return chartStyles.some(style => style === value);
}

export function isClosingSeries(style: ChartStyle): boolean {
  return style === "line" || style === "area" || style === "line-markers" || style === "step-line";
}

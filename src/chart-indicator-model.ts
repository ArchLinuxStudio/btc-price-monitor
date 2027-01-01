export const INDICATOR_KINDS = [
  "VEGAS", "SMA", "EMA", "WMA", "HMA", "VWMA", "BB", "DC", "KC",
  "RSI", "MACD", "KDJ", "STOCH", "STOCHRSI", "CCI", "ATR", "OBV",
  "DMI", "WR", "ROC",
] as const;
export type IndicatorKind = typeof INDICATOR_KINDS[number];

export const INDICATOR_SOURCES = {
  close: "收盘价", open: "开盘价", high: "最高价", low: "最低价",
  hl2: "(高 + 低) / 2", hlc3: "(高 + 低 + 收) / 3", ohlc4: "(开 + 高 + 低 + 收) / 4",
} as const;
export type IndicatorSource = keyof typeof INDICATOR_SOURCES;

export interface Indicator {
  readonly id: string;
  readonly kind: IndicatorKind;
  readonly params: readonly number[];
  readonly source: IndicatorSource;
  readonly colors: readonly string[];
  readonly width: number;
  readonly hidden: boolean;
  /** Remember the editable EMA period even when the Vegas filter is off. */
  readonly filterHidden?: boolean;
}

export interface IndicatorSeries {
  readonly item: Indicator;
  readonly values: readonly (readonly number[])[];
}

export interface IndicatorPane {
  readonly series: IndicatorSeries;
  readonly top: number;
  readonly height: number;
}

export interface IndicatorDefinition {
  readonly name: string;
  readonly english: string;
  readonly aliases?: string;
  readonly defaultSource?: IndicatorSource;
  readonly group: string;
  readonly pane: boolean;
  readonly source: boolean;
  readonly params: readonly { readonly name: string; readonly initial: number; readonly min: number; readonly max: number; readonly step: number }[];
  readonly lines: readonly { readonly name: string; readonly color: string }[];
}

const length = (initial: number, name = "长度") => ({ name, initial, min: 1, max: 5000, step: 1 });
const line = (name: string, color: string) => ({ name, color });
const average = { group: "趋势", pane: false, source: true, params: [length(9)] };
const multiplier = (name: string) => ({ name, initial: 2, min: 0.1, max: 50, step: 0.1 });
export const INDICATORS: Readonly<Record<IndicatorKind, IndicatorDefinition>> = {
  VEGAS: {
    name: "维加斯双通道", english: "Vegas Double Tunnel", aliases: "vegas双通道 维加斯隧道 Vegas Tunnel 维加斯通道",
    group: "趋势", pane: false, source: true,
    params: [length(12, "过滤线 EMA"), length(144, "短通道 EMA 1"), length(169, "短通道 EMA 2"),
      length(576, "长通道 EMA 1"), length(676, "长通道 EMA 2")],
    lines: [line("过滤线", "#ffab00"), line("短通道 1", "#2196f3"), line("短通道 2", "#2979ff"),
      line("长通道 1", "#e040fb"), line("长通道 2", "#ab47bc")],
  },
  SMA: { ...average, name: "简单移动平均线", english: "Simple Moving Average", lines: [line("SMA", "#2962ff")] },
  EMA: { ...average, name: "指数移动平均线", english: "Exponential Moving Average", lines: [line("EMA", "#ff9800")] },
  WMA: { ...average, name: "加权移动平均线", english: "Weighted Moving Average", lines: [line("WMA", "#00bcd4")] },
  HMA: {
    ...average, name: "赫尔移动平均线", english: "Hull Moving Average", aliases: "霍尔均线 赫尔平均线",
    lines: [line("HMA", "#ef8c23")],
  },
  VWMA: {
    name: "成交量加权移动平均线", english: "Volume Weighted Moving Average", group: "成交量", pane: false, source: true,
    params: [length(20)], lines: [line("VWMA", "#00bfa5")],
  },
  BB: {
    name: "布林带", english: "Bollinger Bands", group: "波动率", pane: false, source: true,
    params: [length(20), multiplier("标准差倍数")],
    lines: [line("中轨", "#2962ff"), line("上轨", "#f23645"), line("下轨", "#089981")],
  },
  DC: {
    name: "唐奇安通道", english: "Donchian Channels", aliases: "唐氏通道 唐契安通道", group: "波动率", pane: false, source: false,
    params: [length(20)], lines: [line("中轨", "#ff6d00"), line("上轨", "#2962ff"), line("下轨", "#2962ff")],
  },
  KC: {
    name: "肯特纳通道", english: "Keltner Channels", aliases: "凯尔特纳通道 肯特纳带", group: "波动率", pane: false, source: true,
    params: [length(20, "EMA 长度"), multiplier("ATR 倍数"), length(10, "ATR 长度")],
    lines: [line("中轨", "#00bfa5"), line("上轨", "#26a69a"), line("下轨", "#26a69a")],
  },
  RSI: {
    name: "相对强弱指数", english: "Relative Strength Index", group: "动量", pane: true, source: true,
    params: [length(14, "RSI 长度"), length(14, "均线长度")],
    lines: [line("RSI", "#7e57c2"), line("RSI 均线", "#fbc02d")],
  },
  MACD: {
    name: "平滑异同移动平均线", english: "Moving Average Convergence Divergence", group: "动量", pane: true, source: true,
    params: [length(12, "快线长度"), length(26, "慢线长度"), length(9, "信号平滑")],
    lines: [line("MACD", "#2962ff"), line("信号线", "#ff6d00")],
  },
  STOCH: {
    name: "随机指标", english: "Stochastic", group: "动量", pane: true, source: false,
    params: [length(14, "%K 长度"), length(3, "%K 平滑"), length(3, "%D 平滑")],
    lines: [line("%K", "#2962ff"), line("%D", "#ff6d00")],
  },
  KDJ: {
    name: "随机摆动指标", english: "KDJ Random Index", aliases: "随机指标", group: "动量", pane: true, source: false,
    params: [length(9, "RSV 长度"), length(3, "K 平滑"), length(3, "D 平滑")],
    lines: [line("K", "#2962ff"), line("D", "#ff9800"), line("J", "#e040fb")],
  },
  STOCHRSI: {
    name: "随机 RSI", english: "Stochastic RSI", aliases: "随机相对强弱指数 随机RSI Stoch RSI",
    group: "动量", pane: true, source: true,
    params: [length(14, "RSI 长度"), length(14, "随机指标长度"), length(3, "%K 平滑"), length(3, "%D 平滑")],
    lines: [line("%K", "#2962ff"), line("%D", "#ff6d00")],
  },
  CCI: {
    name: "顺势指标", english: "Commodity Channel Index", aliases: "商品通道指数", group: "动量", pane: true,
    source: true, defaultSource: "hlc3", params: [length(20)], lines: [line("CCI", "#2962ff")],
  },
  ATR: {
    name: "平均真实波幅", english: "Average True Range", group: "波动率", pane: true, source: false,
    params: [length(14)], lines: [line("ATR", "#ef5350")],
  },
  OBV: {
    name: "能量潮", english: "On Balance Volume", aliases: "累积能量线 平衡成交量", group: "成交量", pane: true,
    source: false, params: [], lines: [line("OBV", "#26a69a")],
  },
  DMI: {
    name: "趋向指标", english: "Directional Movement Index", aliases: "动向指数 平均趋向指数 ADX +DI -DI",
    group: "趋势", pane: true, source: false, params: [length(14, "DI 长度"), length(14, "ADX 平滑")],
    lines: [line("ADX", "#e040fb"), line("+DI", "#089981"), line("−DI", "#f23645")],
  },
  WR: {
    name: "威廉指标", english: "Williams %R", aliases: "W%R 威廉指数 威廉百分比 WILLR",
    group: "动量", pane: true, source: true, params: [length(14)], lines: [line("%R", "#7e57c2")],
  },
  ROC: {
    name: "变动率", english: "Rate of Change", aliases: "变化率 价格变动率",
    group: "动量", pane: true, source: true, params: [length(9)], lines: [line("ROC", "#2962ff")],
  },
};

export function defaultIndicator(kind: IndicatorKind, id: string): Indicator {
  const definition = INDICATORS[kind];
  return {
    id, kind, params: definition.params.map(p => p.initial), source: definition.defaultSource ?? "close",
    colors: definition.lines.map(l => l.color), width: 1, hidden: false,
  };
}

export function indicatorParameterConflict(kind: IndicatorKind, values: readonly number[]) {
  if (kind === "MACD" && values[0] >= values[1]) return { index: 0, message: "快线周期必须小于慢线周期" };
  if (kind === "VEGAS") {
    if (values[1] === values[2]) return { index: 2, message: "短通道的两个 EMA 周期不能相同" };
    if (values[3] === values[4]) return { index: 4, message: "长通道的两个 EMA 周期不能相同" };
  }
  return null;
}

export function indicatorCaption({ kind, params, source, filterHidden }: Indicator): string {
  const periods = kind === "VEGAS"
    ? [filterHidden ? "" : params[0], params[1] + "/" + params[2], params[3] + "/" + params[4]]
    : params;
  return [kind, ...periods, source === "close" ? "" : source].filter(Boolean).join(" ");
}

function isKind(value: unknown): value is IndicatorKind {
  return typeof value === "string" && INDICATOR_KINDS.some(kind => kind === value);
}

function isIndicator(value: unknown): value is Indicator {
  if (!value || typeof value !== "object") return false;
  const { id, kind, source, params, colors, width, hidden } = value as Partial<Indicator>;
  if (!isKind(kind) || typeof id !== "string" || !/^[\w-]{1,64}$/.test(id)) return false;
  const def = INDICATORS[kind];
  return typeof hidden === "boolean" && typeof width === "number" && Number.isInteger(width) && width >= 1 && width <= 4
    && typeof source === "string" && Object.prototype.hasOwnProperty.call(INDICATOR_SOURCES, source) && (def.source || source === "close")
    && Array.isArray(colors) && colors.length === def.lines.length
    && colors.every(c => typeof c === "string" && /^#[a-f\d]{6}$/i.test(c))
    && Array.isArray(params) && params.length === def.params.length
    && def.params.every(({ min, max, step }, index) => {
      const n = params[index];
      return Number.isFinite(n) && n >= min && n <= max && Math.abs(n / step - Math.round(n / step)) < 1e-8;
    }) && !indicatorParameterConflict(kind, params);
}

export const INDICATOR_KEY = "crypto-top.chart-indicators.v1";

/** A broken entry should not discard other studies, or transfer data between markets. */
export function parseIndicatorPreferences(raw: string | null): { items: Indicator[]; favorites: IndicatorKind[] } {
  const items: Indicator[] = [];
  const ids = new Set<string>();
  let value;
  try { value = raw && JSON.parse(raw); } catch { value = null; }
  if (Array.isArray(value?.items)) {
    for (const item of value.items) {
      if (!isIndicator(item) || ids.has(item.id)) continue;
      ids.add(item.id);
      const { id, kind, params, colors, source, width, hidden } = item;
      const filterHidden = kind === "VEGAS" && item.filterHidden === true;
      items.push({ id, kind, params, colors, source, width, hidden, ...(filterHidden ? { filterHidden } : {}) });
    }
  }
  const favorites = new Set<IndicatorKind>();
  if (Array.isArray(value?.favorites)) {
    for (const kind of value.favorites) if (isKind(kind)) favorites.add(kind);
  }
  return { items, favorites: Array.from(favorites) };
}

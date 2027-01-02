/** The pane, candles and guides are independent of price data and series selection. */
export type GuideStyle = "solid" | "dotted" | "dashed";
export type AppearanceTheme = "light" | "dark";
export const candleSchemes = ["classic", "reverse", "ocean", "violet"] as const;
export const paperSchemes = ["default", "pure", "blue", "warm"] as const;
export interface ChartAppearance {
  paper: typeof paperSchemes[number];
  scheme: typeof candleSchemes[number];
  previous: boolean;
  wick: "match" | "neutral" | "hidden";
  border: boolean;
  gridStyle: GuideStyle;
  gridStrength: number;
  crosshairStyle: GuideStyle;
  priceStyle: GuideStyle | "hidden";
  volumeOpacity: number;
}
export interface AppearanceTemplate { name: string; settings: ChartAppearance }
export const defaultAppearance: Readonly<ChartAppearance> = {
  paper: "default", scheme: "classic", previous: false, wick: "match", border: false,
  gridStyle: "solid", gridStrength: 100, crosshairStyle: "dashed", priceStyle: "dotted", volumeOpacity: 50,
};

const lightDefaults: Readonly<ChartAppearance> = { ...defaultAppearance, gridStyle: "dotted" };

export function appearanceDefaults(theme: AppearanceTheme) {
  return theme === "light" ? lightDefaults : defaultAppearance;
}

const guides = ["solid", "dotted", "dashed"] as const;

function oneOf<T extends string>(value: unknown, choices: readonly T[], fallback: T): T {
  return choices.find(item => item === value) ?? fallback;
}

function percent(value: unknown, min: number, max: number, fallback: number) {
  return typeof value === "number" && Number.isInteger(value) && value >= min && value <= max ? value : fallback;
}

function settings(input: unknown, theme: AppearanceTheme): ChartAppearance {
  const v = (input && typeof input === "object" ? input : {}) as Partial<ChartAppearance>;
  const d = appearanceDefaults(theme);
  return {
    paper: oneOf(v.paper, paperSchemes, d.paper),
    scheme: oneOf(v.scheme, candleSchemes, d.scheme),
    wick: oneOf(v.wick, ["match", "neutral", "hidden"] as const, d.wick),
    previous: v.previous === true, border: v.border === true,
    gridStyle: oneOf(v.gridStyle, guides, d.gridStyle),
    crosshairStyle: oneOf(v.crosshairStyle, guides, d.crosshairStyle),
    priceStyle: oneOf(v.priceStyle, [...guides, "hidden"] as const, d.priceStyle),
    gridStrength: percent(v.gridStrength, 20, 180, d.gridStrength),
    volumeOpacity: percent(v.volumeOpacity, 5, 100, d.volumeOpacity),
  };
}

function read(raw?: string | null): unknown {
  try { return raw ? JSON.parse(raw) : null; } catch { return null; }
}

export function parseAppearance(raw?: string | null, theme: AppearanceTheme = "dark"): ChartAppearance {
  return settings(read(raw), theme);
}

export function parseAppearanceBook(raw?: string | null, theme: AppearanceTheme = "dark") {
  const source = read(raw) as { active?: unknown; templates?: unknown; gridDefault?: unknown } | null;
  const templates: AppearanceTemplate[] = [];
  if (Array.isArray(source?.templates)) {
    for (const item of source.templates) {
      const name = typeof item?.name === "string" ? item.name.trim() : "";
      if (!name || name.length > 24 || !item?.settings || typeof item.settings !== "object"
        || templates.some(t => t.name === name)) continue;
      templates.push({ name, settings: settings(item.settings, theme) });
    }
  }
  const active = settings(source?.active, theme);
  // Older books stored the dotted default even when only unrelated settings changed.
  // Leave named templates and choices applied with the new default untouched.
  if (theme === "dark" && source?.gridDefault === undefined && active.gridStyle === "dotted") {
    active.gridStyle = defaultAppearance.gridStyle;
  }
  return { active, templates };
}

export const papers = {
  dark: {
    default: ["炭黑", "#0f0f0f", "#1c1c1c"], pure: ["纯黑", "#000000", "#303030"],
    blue: ["夜蓝", "#0e1320", "#293044"], warm: ["暖黑", "#181108", "#382e24"],
  },
  light: {
    default: ["纯白", "#ffffff", "#cdd1da"], pure: ["雾灰", "#f3f4f6", "#c5cad4"],
    blue: ["冰蓝", "#f1f6ff", "#c2d0e5"], warm: ["米白", "#fff9ed", "#d9ccba"],
  },
} as const;

export const schemeNames = { classic: "绿涨红跌", reverse: "红涨绿跌", ocean: "蓝涨橙跌", violet: "青涨紫跌" };

export function candlePalette(theme: AppearanceTheme, scheme: ChartAppearance["scheme"]) {
  const light = theme === "light";
  if (scheme === "classic" || scheme === "reverse") {
    const reverse = scheme === "reverse";
    const leg = (up: boolean) => ({
      candle: up ? "#089981" : "#f23645", volume: up ? "#26a69a" : "#ef5350",
      value: light ? (up ? "#007864" : "#ce233b") : (up ? "#089981" : "#f23645"),
      tag: light ? (up ? "#087f6d" : "#ce3044") : (up ? "#089981" : "#f23645"),
    });
    return { up: leg(!reverse), down: leg(reverse) };
  }
  const tone = (candle: string, value: string, tag: string) => ({
    candle, volume: candle, tag, value: light ? value : candle,
  });
  return scheme === "ocean" ? {
    up: tone(light ? "#2469d8" : "#448aff", "#1458af", "#195dab"),
    down: tone(light ? "#d96703" : "#ff9838", "#a94300", "#b44f06"),
  } : {
    up: tone(light ? "#078993" : "#17b9b4", "#006a79", "#087478"),
    down: tone(light ? "#9044ce" : "#bb81fd", "#712fa7", "#8347bb"),
  };
}

export function appearanceColors(theme: AppearanceTheme, value: ChartAppearance): Record<string, string> {
  const [, paper, base] = papers[theme][value.paper];
  const rgb = (color: string) => [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16));
  const pane = rgb(paper);
  const grid = rgb(base).map((channel, i) =>
    Math.min(255, Math.max(0, Math.round(pane[i] + (channel - pane[i]) * value.gridStrength / 100))));
  // A translucent stroke over charcoal matches both the lines and the brighter intersections.
  const gridColor = theme === "dark" && value.paper === "default"
    ? "#ffffff" + Math.round(255 * (grid[0] - pane[0]) / (255 - pane[0])).toString(16).padStart(2, "0")
    : "#" + grid.map(n => n.toString(16).padStart(2, "0")).join("");
  const out: Record<string, string> = {
    "--pane": paper, "--legend-bg": theme === "dark" ? "rgb(" + pane.join(" ") + " / 50%)" : paper,
    "--chart-grid": gridColor,
  };
  const colors = candlePalette(theme, value.scheme);
  for (const direction of ["up", "down"] as const) {
    const leg = colors[direction];
    out["--chart-" + direction] = leg.candle;
    out["--value-" + direction] = leg.value;
    out["--tag-" + direction] = leg.tag;
    out["--volume-" + direction] = leg.volume;
    out["--volume-value-" + direction] = theme === "light" ? leg.value : leg.volume;
  }
  return out;
}

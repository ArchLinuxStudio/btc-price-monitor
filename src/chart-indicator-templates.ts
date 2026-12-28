import { defaultIndicator, parseIndicatorPreferences, type Indicator, type IndicatorKind } from "./chart-indicator-model.js";

export interface IndicatorTemplate {
  readonly name: string;
  readonly items: readonly Indicator[];
}

export const TEMPLATE_KEY = "crypto-top.chart-indicator-templates.v1";
export const MAX_TEMPLATE_NAME = 40;

function preset(name: string, ...kinds: IndicatorKind[]): IndicatorTemplate {
  const items = kinds.map((kind, i) => defaultIndicator(kind, "i" + (i + 1)));
  return { name, items };
}

export const PRESETS: readonly IndicatorTemplate[] = [
  preset("Vegas 双通道", "VEGAS", "KDJ", "STOCHRSI"),
  {
    name: "三重指数均线",
    items: [20, 50, 200].map((period, i) => ({
      ...defaultIndicator("EMA", "i" + (i + 1)), params: [period], colors: [["#ffab00", "#2196f3", "#e040fb"][i]],
    })),
  },
  preset("布林带与动量", "BB", "RSI", "MACD"),
  preset("量价观察", "VWMA", "OBV"),
];

export function templateName(value: unknown): string {
  if (typeof value !== "string") return "";
  const name = value.trim();
  return name.length <= MAX_TEMPLATE_NAME && !/[\u0000-\u001f\u007f]/.test(name) ? name : "";
}

/** Do not silently apply only part of a damaged setup. Other templates remain usable. */
export function parseTemplates(raw: string | null): IndicatorTemplate[] {
  let saved: unknown;
  try { saved = raw && JSON.parse(raw); } catch { return []; }
  const templates: IndicatorTemplate[] = [];
  if (!Array.isArray(saved)) return templates;
  const names = new Set<string>();
  for (const entry of saved) {
    const name = templateName(entry?.name);
    if (!name || names.has(name) || !Array.isArray(entry.items) || !entry.items.length) continue;
    const { items } = parseIndicatorPreferences(JSON.stringify({ items: entry.items }));
    if (items.length !== entry.items.length) continue;
    names.add(name);
    templates.push({ name, items });
  }
  return templates;
}

export interface TemplateActions {
  getIndicators(): readonly Indicator[];
  getPrevious(): readonly Indicator[] | undefined;
  apply(items: readonly Indicator[]): void;
  restore(): void;
}

export function createTemplateLibrary() {
  let saved: IndicatorTemplate[] = [];
  try { saved = parseTemplates(localStorage.getItem(TEMPLATE_KEY)); } catch { /* Local storage may be disabled. */ }
  function write(next: IndicatorTemplate[]) {
    try { localStorage.setItem(TEMPLATE_KEY, JSON.stringify(next)); } catch { return false; }
    saved = next;
    return true;
  }

  return {
    get saved(): readonly IndicatorTemplate[] { return saved; },
    save(name: string, items: readonly Indicator[], replace?: IndicatorTemplate) {
      name = templateName(name);
      if (!name || !items.length || (replace && !saved.includes(replace))
        || saved.some(t => t.name === name && t !== replace)) return false;
      // Individual settings are immutable. The live list itself can change on add/remove.
      const template = { name, items: items.slice() };
      return write(replace ? saved.map(t => t === replace ? template : t) : [template, ...saved]);
    },
    remove(template: IndicatorTemplate) {
      return saved.includes(template) && write(saved.filter(t => t !== template));
    },
  };
}

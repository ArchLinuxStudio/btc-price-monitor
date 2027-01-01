import { chartIntervalLabel, type Candle, type CandleInterval } from "./candle-intervals.js";
import type { ChartScale } from "./chart-canvas.js";
import { copyChartText } from "./chart-copy.js";
import { formatAxisPrice } from "./chart-price-axis.js";
import { profileIndexAt, type PriceProfile, type ProfileMetric } from "./chart-profile-model.js";
import { paintPriceProfile } from "./chart-profile-painter.js";
import {
  PROFILE_KEY, ProfileCache, ProfileRanges, profileBounds, profileMetric, profilePreferences, profileTable,
} from "./chart-profile.js";
import type { ChartSelection } from "./chart-selection.js";
import { setText, sidebarVolume } from "./chart-sidebar-range.js";
import type { ChartTimeFormatter } from "./chart-timezone.js";
import type { CandleViewport } from "./chart-viewport.js";
import { productPriceDigits } from "./price-format.js";

interface Frame {
  selection: ChartSelection | null;
  selectedInterval: CandleInterval;
  candles: readonly Candle[];
  chartClock: { readonly formatter: ChartTimeFormatter };
}
interface Readout {
  selection: ChartSelection;
  interval: CandleInterval;
  first: number;
  last: number;
  result: PriceProfile;
  metric: ProfileMetric;
}
const amounts = new Intl.NumberFormat("en-US", { maximumSignificantDigits: 6 });
const percent = (part: number, total: number) => (part / total * 100).toFixed(1) + "%";

function preferences() {
  try { return profilePreferences(JSON.parse(localStorage.getItem(PROFILE_KEY) ?? "null")); }
  catch { return profilePreferences(null); }
}

function format(price: number, { result, selection }: Readout) {
  const step = result.rows[0].high - result.rows[0].low;
  const digits = productPriceDigits(selection.product);
  return step > 0
    ? formatAxisPrice(price, { low: price, high: price + step }, 1, digits)
    : formatAxisPrice(price, undefined, 1, digits);
}

export function createProfilePanel(redraw: () => void) {
  const panel = document.getElementById("sidebar-profile")!;
  const toggle = document.getElementById("sidebar-profile-toggle")!;
  const el = <T extends HTMLElement = HTMLElement>(key: string) => document.getElementById("profile-" + key) as T;
  const button = (key: string) => el<HTMLButtonElement>(key);
  const prefs = preferences();
  const ranges = new ProfileRanges();
  const cache = new ProfileCache();
  const meter = panel.querySelector<HTMLElement>(".profile-meter")!;
  const bars = meter.querySelectorAll("i");
  const copy = button("copy");
  const summary = el("summary");
  const error = el("error");
  let shown: Readout | undefined;
  let visible: { start: number; end: number } | null = null;
  let latest: number | undefined;
  let copyTimer = 0;
  let copyVersion = 0;

  function clearCopy() {
    window.clearTimeout(copyTimer);
    copyVersion++;
    setText(copy, "复制分档");
  }

  function change() {
    clearCopy();
    toggle.classList.toggle("is-pinned", prefs.pin);
    try { localStorage.setItem(PROFILE_KEY, JSON.stringify(prefs)); } catch { /* Session only. */ }
    redraw();
  }
  toggle.classList.toggle("is-pinned", prefs.pin);
  for (const key of ["rows", "target", "width", "side"] as const) {
    const select = el<HTMLSelectElement>(key);
    select.value = String(prefs[key]);
    select.addEventListener("change", () => {
      if (key === "side") prefs.side = select.value === "left" ? "left" : "right";
      else prefs[key] = Number(select.value);
      change();
    });
  }
  for (const key of ["pin", "split", "levels"] as const) {
    const input = el<HTMLInputElement>(key === "levels" ? "lines" : key);
    input.checked = prefs[key];
    input.addEventListener("change", () => { prefs[key] = input.checked; change(); });
  }
  for (const metric of ["volume", "tpo"] as const) {
    button(metric).addEventListener("click", () => {
      if (button("volume").disabled) return;
      prefs.metric = metric;
      change();
    });
  }
  for (const scope of ["visible", "fixed", "anchored"] as const) {
    button(scope).addEventListener("click", () => {
      if (scope === "visible") ranges.active = null;
      else if (!visible || latest === undefined) return;
      else if (scope === "anchored") ranges.active = { start: ranges.active?.start ?? visible.start };
      else if (ranges.active && ranges.active.end === undefined) ranges.active = { ...ranges.active, end: latest };
      else ranges.active = visible;
      clearCopy();
      redraw();
    });
  }
  copy.addEventListener("click", async () => {
    if (!shown) return;
    const { selection, interval, first, last, result, metric } = shown;
    clearCopy();
    const version = copyVersion;
    const copied = await copyChartText(profileTable(selection, interval, first, last, result, metric));
    if (version !== copyVersion) return;
    setText(copy, copied ? "已复制 " + result.rows.length + " 档" : "复制失败");
    copyTimer = window.setTimeout(clearCopy, 2200);
  });

  function controls(metric: ProfileMetric, volume: boolean) {
    button("volume").disabled = !volume;
    button("volume").setAttribute("aria-pressed", String(metric === "volume"));
    button("tpo").setAttribute("aria-pressed", String(metric === "tpo"));
    el("split-option").hidden = metric !== "volume";
    const range = ranges.active;
    button("visible").setAttribute("aria-pressed", String(!range));
    button("fixed").setAttribute("aria-pressed", String(range?.end !== undefined));
    button("anchored").setAttribute("aria-pressed", String(!!range && range.end === undefined));
    button("fixed").disabled = button("anchored").disabled = !visible;
    setText(el("tip"), (!volume ? "此品种无成交量，使用时间分布。" : "")
      + (!range ? "右击 K 线设起点，或固定可视区。"
        : range.end === undefined ? "已从起点延伸到最新，右击 K 线可指定终点。"
        : "已固定两端。右击可更改起点或终点。"));
    setText(el("method"), (metric === "tpo"
      ? "TPO 按当前周期统计，每根 K 线触及一个价档就计 1 次。一根可触及多档。"
      : "成交量按当前周期每根 K 线的高低区间均匀分摊，属于估算。收盘不低于开盘计入上涨量，分色不代表主动买卖。")
      + "控制点是最活跃档位的中点。价值区由此向两侧扩展，实际占比可能偏离目标。");
  }

  function unavailable(reason: string) {
    shown = undefined;
    copy.disabled = true;
    summary.hidden = true;
    error.hidden = false;
    setText(error, reason);
  }

  function clear() {
    visible = null;
    latest = undefined;
    cache.invalidate();
    clearCopy();
    unavailable("暂无可用于统计的 K 线。");
    setText(el("count"), "");
    setText(el("dates"), "");
    controls(prefs.metric, true);
  }

  function inspect(price?: number) {
    if (!shown || panel.hidden) return;
    const { result, metric } = shown;
    const index = price === undefined ? result.poc : profileIndexAt(result, price);
    const row = result.rows[index];
    const tpo = metric === "tpo";
    setText(el("row-name"), !row ? "超出统计区间" : price === undefined ? "控制点所在档" : "光标所在档");
    setText(el("row-share"), row ? percent(row.total, result.total) : "");
    setText(el("row-range"), row ? format(row.low, shown) + " – " + format(row.high, shown) : "移回分布范围查看");
    meter.hidden = !row;
    if (row) {
      meter.dataset.metric = metric;
      const peak = result.rows[result.poc].total;
      bars[0].style.width = (tpo ? row.total : row.up) / peak * 100 + "%";
      bars[1].style.width = (tpo ? 0 : row.down / peak * 100) + "%";
    }
    setText(el("row-up"), !row ? "" : tpo ? "触及 " + amounts.format(row.total) + " 次" : "涨 " + amounts.format(row.up));
    setText(el("row-down"), !row || tpo ? "" : "跌 " + amounts.format(row.down));
    el("row-up").dataset.metric = metric;
  }

  function paint(ctx: CanvasRenderingContext2D, scale: ChartScale, viewport: CandleViewport, frame: Frame,
    legend: HTMLElement, rightInset: number) {
    if (panel.hidden && !prefs.pin) {
      cache.invalidate();
      shown = undefined;
      return;
    }
    const { selection, selectedInterval: interval, candles, chartClock } = frame;
    if (!selection || !candles.length) { clear(); return; }
    const volume = profileMetric("volume", selection) === "volume";
    const metric = profileMetric(prefs.metric, selection);
    const view = profileBounds(candles, interval, viewport, null)!;
    latest = candles[candles.length - 1].openTime;
    visible = { start: candles[view.first].openTime, end: candles[view.last].openTime };
    const bounds = ranges.active ? profileBounds(candles, interval, viewport, ranges.active) : view;
    if (!panel.hidden) controls(metric, volume);
    if (!bounds) {
      setText(el("count"), "端点暂不可用");
      setText(el("dates"), "");
      unavailable("所选端点不在当前数据中。请切回可视区，或加载、回放至该位置。");
      return;
    }
    const { first, last } = bounds;
    const start = candles[first].openTime, end = candles[last].openTime;
    const result = cache.get(candles, bounds, metric, prefs.rows, prefs.target);
    if (!panel.hidden) {
      const time = (ms: number) => chartClock.formatter.detail(ms).slice(0, interval.endsWith("m") || interval.endsWith("h") ? 16 : 10);
      setText(el("count"), chartIntervalLabel(interval) + " · " + (last - first + 1) + " 根");
      setText(el("dates"), time(start) + " – " + time(end));
    }
    if (typeof result === "string") {
      unavailable({
        missing: "区间缺少成交量。请改用时间分布，或选择成交量完整的区间。",
        reference: "区间含上线前参考价，请选择实际交易 K 线。",
        zero: "区间成交量为零，可切换到时间分布。",
        empty: "没有可统计的 K 线。",
      }[result]);
      return;
    }
    paintPriceProfile(ctx, scale, viewport, result, {
      ...prefs, metric, first, last, fixed: !!ranges.active, rightInset, digits: productPriceDigits(selection.product),
      legend: { width: legend.offsetLeft + legend.offsetWidth, height: legend.offsetTop + legend.offsetHeight },
    });
    if (panel.hidden) return;
    shown = { result, first: start, last: end, metric, selection, interval };
    summary.hidden = false;
    error.hidden = true;
    copy.disabled = false;
    const poc = result.rows[result.poc];
    setText(el("poc"), format(poc.low + (poc.high - poc.low) / 2, shown));
    setText(el("vah"), format(result.rows[result.vaHigh].high, shown));
    setText(el("val"), format(result.rows[result.vaLow].low, shown));
    setText(el("share"), percent(result.valueTotal, result.total));
    setText(el("total-label"), metric === "tpo" ? "各档触及合计" : "区间成交量");
    setText(el("total"), metric === "tpo" ? result.total.toLocaleString("en-US") + " 次" : sidebarVolume(result.total, selection));
  }

  return {
    paint, inspect, clear,
    hasStart: () => !!ranges.active,
    invalidate(from: number) { cache.invalidate(from); },
    setEndpoint(time: number, end: boolean) { ranges.setEndpoint(time, end); clearCopy(); },
    reset() { ranges.reset(); clear(); },
    setReplay(value: boolean) { ranges.setReplay(value); clear(); },
  };
}

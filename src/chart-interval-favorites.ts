import { CANDLE_INTERVALS, chartIntervalLabel, type CandleInterval, type CandleIntervalOption } from "./candle-intervals.js";
import { button, element, icon } from "./chart-dialog-elements.js";

const defaults: readonly CandleInterval[] = ["1m", "5m", "15m", "1h", "1d"];
const limit = defaults.length;

interface IntervalFavorites {
  readonly available: readonly CandleInterval[];
  readonly values: readonly CandleInterval[];
  toggle(value: CandleInterval): void;
  reset(): void;
}

/** Sources with identical interval choices share one set of shortcuts. Keep
 * session edits even if a later market or interval selection rebuilds the menu. */
export function createIntervalFavorites(storage: () => Pick<Storage, "getItem" | "setItem"> = () => localStorage) {
  const session = new Map<string, readonly CandleInterval[]>();
  return (supported: readonly CandleIntervalOption[]): IntervalFavorites => {
    const available = CANDLE_INTERVALS.map(option => option.value)
      .filter(value => supported.some(option => option.value === value));
    const key = "crypto-top.chart-interval-favorites.v1." + available.join(".");
    // Bitget has exactly five supported periods, including 4h instead of 5m.
    const initial = available.length <= limit ? available
      : available.filter(value => defaults.includes(value) || (value === "30m" && !available.includes("1h")));
    if (!session.has(key)) {
      let saved: unknown;
      try { saved = JSON.parse(storage().getItem(key) ?? "null"); } catch { /* Use defaults. */ }
      const values = Array.isArray(saved) ? saved : [];
      const valid = available.filter(value => values.includes(value));
      session.set(key, Array.isArray(saved) && (!saved.length || valid.length) ? valid.slice(0, limit) : initial);
    }
    function save(values: readonly CandleInterval[]): void {
      session.set(key, values);
      try { storage().setItem(key, JSON.stringify(values)); } catch { /* Session only. */ }
    }
    return {
      available,
      get values() { return session.get(key)!; },
      toggle(value) {
        const current = this.values;
        if (!available.includes(value)) return;
        if (current.includes(value)) save(current.filter(item => item !== value));
        else if (current.length < limit) save(available.filter(item => item === value || current.includes(item)));
      },
      reset() { save(initial); },
    };
  };
}

export function bindIntervalFavorites(
  panel: HTMLElement, quick: readonly HTMLButtonElement[], current: HTMLElement,
  favorites: IntervalFavorites, selected: CandleInterval,
): void {
  const header = element("div", "interval-favorites-header");
  const count = element("span");
  const hint = element("small");
  hint.id = "interval-favorites-help";
  count.setAttribute("role", "status");
  const reset = button("恢复默认", () => { favorites.reset(); refresh(); });
  reset.id = "reset-interval-favorites";
  reset.setAttribute("aria-label", "恢复默认快捷周期");
  header.append(count, reset, hint);
  panel.prepend(header);

  const stars = new Map<CandleInterval, HTMLButtonElement>();
  for (const choice of panel.querySelectorAll<HTMLButtonElement>("[data-menu-interval]")) {
    const value = choice.dataset.menuInterval as CandleInterval;
    const row = element("div", "interval-favorite-row");
    const star = button("", () => {
      favorites.toggle(value);
      refresh();
    });
    star.dataset.favoriteInterval = value;
    star.setAttribute("role", "checkbox");
    star.setAttribute("aria-describedby", hint.id);
    star.append(icon("M12 2.5 15 9l7 .8-5.2 4.9 1.4 7L12 18l-6.2 3.7 1.4-7L2 9.8 9 9Z"));
    choice.replaceWith(row);
    row.append(choice, star);
    stars.set(value, star);
  }

  function refresh(): void {
    const { values, available } = favorites;
    const full = values.length === limit;
    count.textContent = "快捷周期 " + values.length + " / " + limit;
    hint.textContent = full && available.length > limit ? "已满，先取消一个星标再添加" : "点击星标更改顶部快捷周期";
    for (const [value, star] of stars) {
      const active = values.includes(value);
      star.setAttribute("aria-label", (active ? "取消收藏 " : "收藏 ") + chartIntervalLabel(value));
      star.setAttribute("aria-checked", String(active));
      star.setAttribute("aria-disabled", String(!active && full));
    }
    showIntervalShortcuts(quick, current, favorites, selected);
  }
  refresh();
}

export function showIntervalShortcuts(
  quick: readonly HTMLButtonElement[], current: HTMLElement, { values, available }: IntervalFavorites, selected: CandleInterval,
): void {
  for (const [index, item] of quick.entries()) {
    const value = values[index];
    item.disabled = item.hidden = !value;
    item.setAttribute("aria-pressed", String(value === selected));
    item.textContent = value ?? "";
    if (value) {
      item.dataset.interval = value;
      item.setAttribute("aria-label", "每根 K 线 " + chartIntervalLabel(value));
    } else {
      delete item.dataset.interval;
      item.removeAttribute("aria-label");
    }
  }
  current.textContent = available.includes(selected) && !values.includes(selected) ? selected : "";
}

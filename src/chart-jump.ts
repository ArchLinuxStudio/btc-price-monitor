import { candleIntervalDurationMs, type Candle, type CandleInterval } from "./candle-intervals.js";
import { button, element, icon } from "./chart-dialog-elements.js";
import { CHART_TIME_ZONES, createChartTimeFormatter, resolveChartTimeZone } from "./chart-timezone.js";

const DAY = 86_400_000;

interface ChartJumpOptions {
  getCandles(): readonly Candle[];
  getZone(): string;
  getInterval(): CandleInterval;
  jump(time: number): void;
}

function wallMinute(date: string, time: string): number {
  const input = date + "T" + time;
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(input)) return NaN;
  const epoch = Date.parse(input + ":00Z");
  return Number.isFinite(epoch) && new Date(epoch).toISOString().slice(0, 16) === input ? epoch : NaN;
}

/** Resolve wall time independently of the operating system's time zone.
 * Both sides of a clock change are tried, then verified against the actual instant. */
export function chartWallClock(zone: string) {
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: resolveChartTimeZone(zone), year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  function wallTime(epoch: number): number {
    const parts = Object.fromEntries(formatter.formatToParts(epoch).map(p => [p.type, p.value]));
    return Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second);
  }
  return {
    fields(epoch: number, daysBack = 0) {
      const iso = new Date(wallTime(epoch) - daysBack * DAY).toISOString();
      return { date: iso.slice(0, 10), time: iso.slice(11, 16) };
    },
    instants(date: string, time: string): number[] {
      const wall = wallMinute(date, time);
      if (!Number.isFinite(wall)) return [];
      const matches = new Set<number>();
      for (const reference of [wall - DAY, wall + DAY]) {
        const offset = wallTime(reference) - reference;
        const candidate = wall - offset;
        if (wallTime(candidate) === wall) matches.add(candidate);
      }
      return Array.from(matches).sort((a, b) => a - b);
    },
  };
}

export function createChartJump(options: ChartJumpOptions) {
  const trigger = document.querySelector<HTMLButtonElement>("#go-to-date")!;
  const overlay = element("div", "jump-overlay");
  overlay.hidden = true;
  const panel = element("form");
  panel.id = "chart-jump-dialog";
  panel.noValidate = true;
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-labelledby", "jump-heading");
  const header = element("header");
  const heading = element("h2", "", "跳转到日期");
  heading.id = "jump-heading";
  const dismiss = button("", close);
  dismiss.setAttribute("aria-label", "关闭");
  dismiss.append(icon("M5 5l14 14M19 5 5 19"));
  header.append(heading, dismiss);
  const zoneLabel = element("div", "jump-zone");
  const fields = element("div", "jump-fields");
  function field(kind: "date" | "time", text: string, placeholder: string) {
    const label = element("label", "", text);
    const input = element("input");
    input.type = kind;
    input.id = "jump-" + kind;
    input.placeholder = placeholder;
    input.required = true;
    input.autocomplete = "off";
    label.append(input);
    fields.append(label);
    return input;
  }
  const date = field("date", "日期", "YYYY-MM-DD");
  const time = field("time", "时间", "HH:MM");
  const repeated = element("label", "jump-repeated", "此时间出现两次，请选择时区偏移");
  const offset = element("select");
  offset.id = "jump-offset";
  repeated.append(offset);
  const presets = element("div", "jump-presets");
  for (const [label, days] of [["最早已加载", -1], ["30 天前", 30], ["7 天前", 7], ["最新", 0]] as const) {
    presets.append(button(label, () => preset(days)));
  }
  const note = element("p", "jump-note", "按需加载历史。遇休市或缺口时定位到最近的 K 线。");
  const error = element("div", "jump-error");
  error.id = "jump-error";
  error.setAttribute("role", "alert");
  const footer = element("footer");
  const submit = element("button", "", "跳转");
  submit.id = "jump-submit";
  submit.type = "submit";
  footer.append(button("取消", close), submit);
  panel.append(header, zoneLabel, fields, repeated, presets, note, error, footer);
  overlay.append(panel);
  document.body.append(overlay);

  let previous: HTMLElement | null = null;
  let zone: string;
  let clock: ReturnType<typeof chartWallClock>;
  let labels: ReturnType<typeof createChartTimeFormatter>;

  function refresh(preferred?: number) {
    error.textContent = "";
    date.removeAttribute("aria-invalid");
    time.removeAttribute("aria-invalid");
    const matches = clock.instants(date.value, time.value);
    repeated.hidden = matches.length < 2;
    offset.replaceChildren();
    if (!repeated.hidden) {
      for (const epoch of matches) offset.add(new Option(labels.offset(epoch), String(epoch)));
      if (preferred !== undefined && matches.includes(preferred)) offset.value = String(preferred);
    }
    const name = CHART_TIME_ZONES.find(entry => entry.id === zone)?.label ?? zone;
    const utc = matches.length === 1 ? labels.offset(matches[0]) : "";
    zoneLabel.textContent = "图表时区 · " + name + (utc && utc !== name ? " (" + utc + ")" : "");
  }

  function preset(days: number) {
    const candles = options.getCandles();
    if (!candles.length) return;
    const anchor = candles[days < 0 ? 0 : candles.length - 1].openTime;
    const next = clock.fields(anchor, Math.max(days, 0));
    date.value = next.date;
    time.value = next.time;
    refresh(anchor);
  }

  function open() {
    if (trigger.disabled || !overlay.hidden || !options.getCandles().length) return;
    previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    zone = resolveChartTimeZone(options.getZone());
    clock = chartWallClock(zone);
    labels = createChartTimeFormatter(zone);
    preset(0);
    overlay.hidden = false;
    date.focus({ preventScroll: true });
  }

  function close() {
    if (overlay.hidden) return;
    overlay.hidden = true;
    previous?.focus({ preventScroll: true });
    previous = null;
  }

  function invalid(input: HTMLInputElement, message: string) {
    error.textContent = message;
    input.setAttribute("aria-invalid", "true");
    input.focus();
  }

  fields.addEventListener("input", () => refresh());
  offset.addEventListener("change", () => refresh(Number(offset.value)));
  panel.addEventListener("submit", event => {
    event.preventDefault();
    const candles = options.getCandles();
    const latest = candles[candles.length - 1];
    if (!latest) { close(); return; }
    if (!Number.isFinite(wallMinute(date.value, "00:00"))) return invalid(date, "请输入有效的日期。");
    if (!Number.isFinite(wallMinute(date.value, time.value))) return invalid(time, "请输入有效的时、分。");
    const matches = clock.instants(date.value, time.value);
    if (!matches.length) return invalid(time, "时钟调整跳过了这段时间，请选择其他时间。");
    const selected = Number(offset.value);
    const instant = matches.includes(selected) ? selected : matches[0];
    if (instant >= latest.openTime + candleIntervalDurationMs(options.getInterval())) {
      return invalid(date, "所选时间超出最新一根 K 线，请选择更早的时间。");
    }
    close();
    options.jump(instant);
  });

  overlay.addEventListener("click", event => { if (event.target === overlay) close(); });
  trigger.addEventListener("click", open);
  document.addEventListener("keydown", event => {
    if (!overlay.hidden || event.code !== "KeyG" || !event.altKey || event.ctrlKey || event.metaKey || event.shiftKey
      || event.repeat || event.isComposing || event.defaultPrevented || trigger.disabled) return;
    if (event.target instanceof Element && event.target.closest('input,textarea,select,[contenteditable],[role="textbox"]')) return;
    const popups = '[role="dialog"],[role="alertdialog"],[role="menu"],.chart-tool-popup,#drawing-text-editor';
    if (Array.from(document.querySelectorAll(popups)).some(node => node.getClientRects().length)) return;
    event.preventDefault();
    open();
  });
  function guard(event: KeyboardEvent) {
    if (overlay.hidden) return;
    if (event.currentTarget === document && event.target instanceof Node && panel.contains(event.target)) return;
    event.stopPropagation();
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "Tab") {
      const active = event.target;
      if (!(active instanceof Node) || !panel.contains(active) || active === (event.shiftKey ? dismiss : submit)) {
        event.preventDefault();
        (event.shiftKey ? submit : dismiss).focus();
      }
    }
  }
  panel.addEventListener("keydown", guard);
  document.addEventListener("keydown", guard, true);
  return { close };
}

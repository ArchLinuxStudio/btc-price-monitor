import {
  candleIntervalDurationMs, chartIntervalLabel,
  type CandleInterval, type CandleIntervalOption,
} from "./candle-intervals.js";
import { button, element, icon } from "./chart-dialog-elements.js";

interface QuickIntervalOptions {
  supported: () => readonly CandleIntervalOption[];
  select: (value: CandleInterval) => void;
}

// Bare numbers denote minutes. Never interpret a monthly "M" as a minute.
export function resolveQuickInterval(input: string, supported: readonly CandleIntervalOption[]) {
  const text = input.trim().normalize("NFKC");
  if (!text) return { value: null, preview: "数字表示分钟，可加 H、D、W 表示小时、天、周" };
  const match = /^([1-9]\d{0,4})(m|[hHdDwW])?$/.exec(/^[dDwW]$/.test(text) ? "1" + text : text);
  if (!match) return { value: null, preview: "请输入正整数分钟，或使用 4H、D、W 等格式" };
  const unit = match[2]?.toLowerCase();
  const minutes = Number(match[1]) * (unit === "w" ? 10080 : unit === "d" ? 1440 : unit === "h" ? 60 : 1);
  const choice = supported.find(({ value }) => candleIntervalDurationMs(value) === minutes * 60_000);
  return choice
    ? { value: choice.value, preview: chartIntervalLabel(choice.value) }
    : { value: null, preview: "当前数据源不支持该周期" };
}

export function isIntervalStarter(event: Pick<KeyboardEvent, "key" | "keyCode" | "defaultPrevented"
  | "isComposing" | "repeat" | "ctrlKey" | "altKey" | "metaKey" | "shiftKey">): boolean {
  return !event.defaultPrevented && !event.repeat && !event.isComposing && event.keyCode !== 229
    && !event.ctrlKey && !event.altKey && !event.metaKey && !event.shiftKey
    && /^[1-9dDwW]$/.test(event.key);
}

function busy(target: EventTarget | null) {
  if (target instanceof Element && target !== document.body
    && (!target.closest(".chart-shell") || target.closest('input,textarea,select,[contenteditable],[role="textbox"]'))) return true;
  if (document.querySelector('[data-drawing-tool][aria-pressed="true"]')) return true;
  const popups = '[role="dialog"],[role="alertdialog"],[role="menu"],.chart-tool-popup,#drawing-text-editor';
  return Array.from(document.querySelectorAll(popups)).some(node => node.getClientRects().length);
}

export function createQuickInterval(options: QuickIntervalOptions) {
  const toggle = document.querySelector<HTMLButtonElement>("#interval-menu-toggle")!;
  const menu = document.querySelector<HTMLElement>("#interval-options")!;
  const overlay = element("div", "quick-interval-overlay");
  overlay.hidden = true;
  const panel = element("section");
  panel.id = "quick-interval-dialog";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  const header = element("header");
  const heading = element("h2", "", "更改周期");
  heading.id = "quick-interval-heading";
  panel.setAttribute("aria-labelledby", heading.id);
  const dismiss = button("", close);
  dismiss.setAttribute("aria-label", "关闭");
  dismiss.append(icon("M6 6l12 12M6 18L18 6"));
  header.append(heading, dismiss);

  const row = element("div", "quick-interval-entry");
  const input = element("input");
  input.id = "quick-interval-input";
  input.placeholder = "15、4H、D、W";
  input.spellcheck = false;
  input.autocomplete = "off";
  input.setAttribute("autocapitalize", "off");
  input.setAttribute("aria-label", "K 线周期");
  const apply = button("切换", submit);
  apply.id = "quick-interval-apply";
  row.append(input, apply);
  const preview = element("div");
  preview.id = "quick-interval-preview";
  preview.setAttribute("role", "status");
  input.setAttribute("aria-describedby", preview.id);
  const choices = element("div", "quick-interval-choices");
  choices.setAttribute("role", "group");
  choices.setAttribute("aria-label", "当前数据源可用周期");
  panel.append(header, row, preview, choices);
  overlay.append(panel);
  document.body.append(overlay);

  let previous: HTMLElement | null = null;
  function close() {
    if (overlay.hidden) return;
    overlay.hidden = true;
    previous?.focus({ preventScroll: true });
    previous = null;
  }

  function refresh() {
    const result = resolveQuickInterval(input.value, options.supported());
    preview.textContent = result.preview;
    apply.disabled = !result.value;
    input.setAttribute("aria-invalid", String(!result.value && !!input.value.trim()));
    for (const item of choices.querySelectorAll("button")) {
      item.setAttribute("aria-pressed", String(item.dataset.value === result.value));
    }
    return result.value;
  }

  function submit() {
    const value = refresh();
    if (!value || toggle.disabled) return;
    close();
    options.select(value);
  }

  function open(initial: string) {
    const available = options.supported();
    if (!overlay.hidden || !available.length || toggle.disabled) return;
    previous = !initial ? toggle : document.activeElement instanceof HTMLElement ? document.activeElement : null;
    choices.replaceChildren(...available.map(({ value }) => {
      const item = button(chartIntervalLabel(value), () => {
        input.value = value;
        submit();
      });
      item.dataset.value = value;
      return item;
    }));
    input.value = initial;
    refresh();
    overlay.hidden = false;
    input.focus({ preventScroll: true });
    input.setSelectionRange(initial.length, initial.length);
  }

  input.addEventListener("input", refresh);
  overlay.addEventListener("click", event => { if (event.target === overlay) close(); });
  menu.addEventListener("click", event => {
    if (event.target instanceof Element && event.target.closest("#type-interval")) open("");
  });
  document.addEventListener("keydown", event => {
    if (!overlay.hidden || toggle.disabled || !isIntervalStarter(event) || busy(event.target)) return;
    event.preventDefault();
    open(event.key);
  });

  // Keep canvas and drawing shortcuts out of the dialog, even when a chip
  // has focus or the WebView returns focus to the document after a click.
  window.addEventListener("keydown", event => {
    if (overlay.hidden) return;
    event.stopPropagation();
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "Enter" && event.target === input) {
      event.preventDefault();
      if (!event.repeat) submit();
    } else if (event.key === "Tab") {
      const last = choices.lastElementChild as HTMLElement;
      if (!(event.target instanceof Node) || !panel.contains(event.target) || event.target === (event.shiftKey ? dismiss : last)) {
        event.preventDefault();
        (event.shiftKey ? last : dismiss).focus();
      }
    }
  }, true);
  return { close };
}

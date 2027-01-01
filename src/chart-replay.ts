import type { Candle, CandleInterval } from "./candle-intervals.js";
import type { ChartScale } from "./chart-canvas.js";
import type { CandleViewport } from "./chart-viewport.js";
import { closedBarCount, randomReplayIndex, ReplaySeries } from "./chart-replay-model.js";

interface ReplayOptions {
  canvas: HTMLCanvasElement;
  getCandles(): readonly Candle[];
  analysisTime(): number;
  getInterval(): CandleInterval;
  getZone(): string;
  getViewport(): CandleViewport;
  getScale(): ChartScale | null;
  formatTime(time: number): string;
  onModeChange(): void;
  onViewChange(changedFrom?: number): void;
}

export function createChartReplay(options: ReplayOptions) {
  const { canvas } = options;
  const shell = document.querySelector<HTMLElement>(".chart-shell")!;
  const toggle = document.querySelector<HTMLButtonElement>("#toggle-replay")!;
  const controls = document.querySelector<HTMLElement>("#replay-controls")!;
  const cursor = document.querySelector<HTMLElement>("#replay-cursor")!;
  const prompt = document.querySelector<HTMLElement>("#replay-prompt")!;
  const recent = document.querySelector<HTMLButtonElement>("#replay-recent")!;
  const first = document.querySelector<HTMLButtonElement>("#replay-first")!;
  const random = document.querySelector<HTMLButtonElement>("#replay-random")!;
  const restart = document.querySelector<HTMLButtonElement>("#replay-restart")!;
  const increment = document.querySelector<HTMLSelectElement>("#replay-step")!;
  const play = document.querySelector<HTMLButtonElement>("#replay-play")!;
  const back = document.querySelector<HTMLButtonElement>("#replay-back")!;
  const forward = document.querySelector<HTMLButtonElement>("#replay-forward")!;
  const speed = document.querySelector<HTMLSelectElement>("#replay-speed")!;
  const position = document.querySelector<HTMLInputElement>("#replay-position")!;
  const stamp = document.querySelector<HTMLTimeElement>("#replay-time")!;
  let selecting = false;
  let series: ReplaySeries | null = null;
  let timer: number | undefined;

  function closedCount() {
    return closedBarCount(options.getCandles(), options.getInterval(), options.analysisTime());
  }

  function renderControls(): void {
    toggle.disabled = !series && !selecting && closedCount() < 2;
    if (!series) {
      if (selecting) recent.textContent = "最近 " + Math.min(100, closedCount()) + " 根";
      return;
    }
    const last = series.navigation.candles[series.position - 1];
    const label = options.formatTime(last.openTime);
    position.max = String(series.length);
    position.value = String(series.position);
    position.setAttribute("aria-valuetext", label + "，第 " + series.position + " 根，共 " + series.length + " 根");
    stamp.textContent = (series.position === series.length ? "已结束 · " : "") + label;
    restart.disabled = series.position === series.startPosition;
    back.disabled = series.position <= 1;
    play.disabled = forward.disabled = series.position >= series.length;
  }

  function playing(value: boolean): void {
    window.clearTimeout(timer);
    timer = undefined;
    if (value && series && series.position < series.length) {
      timer = window.setTimeout(() => {
        if (!series) return;
        series.move(series.position + 1);
        // A simulated protective exit can pause during the synchronous move.
        if (timer !== undefined) playing(true);
      }, 1000 / Number(speed.value));
    }
    play.setAttribute("aria-label", timer === undefined ? "播放" : "暂停");
    play.querySelector("path")!.setAttribute("d", timer === undefined
      ? "M7 4v16l12-8z" : "M6 5h4v14H6zM14 5h4v14h-4z");
  }

  function resetCursor(): void {
    if (cursor.hidden && !selecting) return;
    cursor.hidden = true;
    prompt.textContent = "点击已收盘 K 线选择起点";
  }

  function changeMode(): void {
    resetCursor();
    controls.hidden = !selecting && !series;
    toggle.setAttribute("aria-pressed", String(!controls.hidden));
    if (controls.hidden) delete shell.dataset.replay;
    else shell.dataset.replay = selecting ? "select" : "active";
    options.onModeChange();
    renderControls();
  }

  function stop(): void {
    if (!series && !selecting) return;
    playing(false);
    series?.navigation.cancel();
    series = null;
    selecting = false;
    changeMode();
  }

  function start(index: number) {
    if (series || index < 0 || index >= closedCount()) return;
    series = new ReplaySeries(options.getCandles(), options.getInterval(), options.analysisTime(), index,
      options.getViewport().count, options.onViewChange);
    selecting = false;
    changeMode();
    canvas.focus({ preventScroll: true });
  }

  function step(direction: -1 | 1) {
    if (!series) return;
    playing(false);
    series.step(direction, increment.value, options.getZone());
  }

  function pick(event: PointerEvent): number {
    const scale = options.getScale();
    if (!scale) return -1;
    const bounds = canvas.getBoundingClientRect();
    const { plot } = scale;
    const { start, count } = options.getViewport();
    const x = event.clientX - bounds.left - plot.left;
    const y = event.clientY - bounds.top;
    if (x < 0 || x >= plot.width || y < plot.top || y > (scale.timeAxisTop ?? plot.top + plot.height)) return -1;
    const index = Math.floor(start + x * count / plot.width);
    if (index < 0 || index >= closedCount()) return -1;
    cursor.style.left = (plot.left + (index + 0.5 - start) * plot.width / count) + "px";
    cursor.hidden = false;
    const text = "从 " + options.formatTime(options.getCandles()[index].openTime) + " 开始";
    if (prompt.textContent !== text) prompt.textContent = text;
    return index;
  }

  toggle.addEventListener("click", () => {
    if (!controls.hidden) { stop(); return; }
    selecting = true;
    changeMode();
    canvas.focus({ preventScroll: true });
  });
  first.addEventListener("click", () => start(0));
  random.addEventListener("click", () => start(randomReplayIndex(closedCount())));
  function startRecent() {
    const count = closedCount();
    if (count >= 2) start(Math.max(0, count - 100));
  }
  recent.addEventListener("click", startRecent);
  restart.addEventListener("click", () => {
    if (!series) return;
    playing(false);
    series.move(series.startPosition);
    canvas.focus({ preventScroll: true });
  });
  increment.addEventListener("change", () => {
    playing(false);
    const unit = increment.selectedOptions[0].textContent;
    back.setAttribute("aria-label", "回退一步，" + unit);
    forward.setAttribute("aria-label", "前进一步，" + unit);
  });
  controls.querySelector("#replay-exit")!.addEventListener("click", () => {
    stop();
    canvas.focus({ preventScroll: true });
  });
  back.addEventListener("click", () => step(-1));
  forward.addEventListener("click", () => step(1));
  play.addEventListener("click", () => playing(timer === undefined));
  speed.addEventListener("change", () => { if (timer !== undefined) playing(true); });
  position.addEventListener("pointerdown", () => playing(false));
  position.addEventListener("input", () => {
    playing(false);
    series?.move(Number(position.value));
  });
  // Capture on the parent, before drawing tools or panning can claim the press.
  shell.addEventListener("pointerdown", event => {
    if (timer !== undefined && event.target instanceof Node && !controls.contains(event.target)) playing(false);
    if (selecting && event.target instanceof Element && event.target.closest(".chart-tool-rail")) stop();
    if (!selecting || event.target !== canvas || event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    event.stopPropagation();
    const index = pick(event);
    if (index >= 0) start(index);
    else prompt.textContent = "请选择已收盘的 K 线";
  }, true);
  canvas.addEventListener("pointermove", event => { if (selecting && pick(event) < 0) resetCursor(); });
  canvas.addEventListener("pointerleave", resetCursor);
  canvas.addEventListener("wheel", resetCursor, { passive: true });
  canvas.addEventListener("keydown", event => {
    if (!series || event.isComposing || event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.shiftKey && (event.key === "ArrowRight" || event.key === "ArrowLeft")) {
      step(event.key === "ArrowRight" ? 1 : -1);
    } else if (!event.shiftKey && event.code === "Space") {
      if (!event.repeat) playing(timer === undefined);
    } else return;
    event.preventDefault();
    event.stopImmediatePropagation();
  }, true);
  document.addEventListener("focusin", event => {
    if (timer !== undefined && event.target instanceof Element && event.target.closest('[role="dialog"],[role="alertdialog"],#chart-context-menu')) {
      playing(false);
    }
  });
  window.addEventListener("blur", () => playing(false));
  return {
    get navigation() { return series?.navigation ?? null; },
    get selecting() { return selecting; },
    get ended() { return !!series && series.position === series.length; },
    pause() { if (timer !== undefined) playing(false); },
    startRecent, step,
    startAt(time: number) {
      if (series || selecting || closedCount() < 2) return;
      // Earlier pages may have arrived since the menu opened.
      start(options.getCandles().findIndex(candle => candle.openTime === time));
    },
    stop, renderControls,
  };
}

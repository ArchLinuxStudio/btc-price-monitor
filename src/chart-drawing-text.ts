import { drawingColors, type DrawingColors } from "./chart-drawing-colors.js";
import { DRAWING_TEXT_LIMIT, normalizeDrawingText, type DrawingAnchor } from "./chart-drawing-model.js";
import { projectDrawingAnchor, type DrawingView } from "./chart-drawing-projection.js";

export interface LabelBox { left: number; top: number; width: number; height: number }
interface TextDraft { start: DrawingAnchor; index: number }
type CompleteEdit = (draft: TextDraft, text: string, focus: boolean) => void;

/** The editor follows the same time and price as the saved canvas label. */
export class DrawingTextEditor {
  private readonly panel = document.querySelector<HTMLElement>("#drawing-text-editor")!;
  private readonly input = document.querySelector<HTMLTextAreaElement>("#drawing-text-input")!;
  private readonly counter = document.querySelector<HTMLElement>("#drawing-text-count")!;
  private draft: TextDraft | null = null;
  private readonly complete: CompleteEdit;

  constructor(complete: CompleteEdit) {
    this.complete = complete;
    const save = document.querySelector<HTMLButtonElement>("#drawing-text-save")!;
    const cancel = document.querySelector<HTMLButtonElement>("#drawing-text-cancel")!;
    save.addEventListener("click", () => this.finish(true));
    cancel.addEventListener("click", () => this.finish(false));
    // Some WebViews blur a textarea without focusing the button that was clicked.
    this.panel.addEventListener("mousedown", event => {
      if (event.target !== this.input) event.preventDefault();
    });
    this.panel.addEventListener("keydown", event => {
      event.stopPropagation();
      if (event.isComposing || event.keyCode === 229) return;
      if (event.key === "Escape" || (event.target === this.input && event.key === "Enter" && !event.shiftKey)) {
        event.preventDefault();
        this.finish(event.key === "Enter");
      }
    });
    this.panel.addEventListener("focusout", event => {
      if (!(event.relatedTarget instanceof Node && this.panel.contains(event.relatedTarget))) this.finish(true, false);
    });
    this.input.addEventListener("input", event => {
      if (!(event instanceof InputEvent && event.isComposing)) this.updateCount();
    });
    this.input.addEventListener("compositionend", () => this.updateCount());
  }

  private updateCount(): void {
    const chars = Array.from(this.input.value);
    if (chars.length > DRAWING_TEXT_LIMIT) this.input.value = chars.slice(0, DRAWING_TEXT_LIMIT).join("");
    this.counter.textContent = Math.min(chars.length, DRAWING_TEXT_LIMIT) + "/" + DRAWING_TEXT_LIMIT;
  }

  get index(): number | undefined { return this.draft?.index; }

  open(start: DrawingAnchor, index: number, value: string, view: DrawingView): void {
    this.draft = { start, index };
    this.panel.hidden = false;
    this.input.value = value;
    this.updateCount();
    this.position(view);
    this.input.focus({ preventScroll: true });
    this.input.select();
  }

  position(view: DrawingView): void {
    if (!this.draft) return;
    const colors = drawingColors(document.documentElement.dataset.theme);
    this.panel.style.backgroundColor = colors.selectedNote;
    this.panel.style.color = colors.labelText;
    const point = projectDrawingAnchor(this.draft.start, view, "exact");
    const { plot } = view;
    this.panel.style.maxWidth = plot.width + "px";
    this.panel.style.left = Math.max(plot.left, Math.min(point.x - 10, plot.left + plot.width - this.panel.offsetWidth)) + "px";
    this.panel.style.top = Math.max(plot.top, Math.min(point.y - 18, plot.top + plot.height - this.panel.offsetHeight)) + "px";
  }

  discard(): void {
    this.draft = null;
    this.panel.hidden = true;
    this.input.value = "";
  }

  finish(save: boolean, focus = true): void {
    const draft = this.draft;
    if (!draft) return;
    const text = save ? normalizeDrawingText(this.input.value) : "";
    this.discard();
    this.complete(draft, text, focus);
  }
}

const padding = 6;
const lineHeight = 20;

/** Wrap by measured glyph widths so Chinese text also fits narrow plots. */
function wrapText(ctx: CanvasRenderingContext2D, text: string, width: number, limit: number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.split("\n")) {
    if (ctx.measureText(paragraph).width <= width) {
      lines.push(paragraph);
    } else {
      let line = "";
      for (const char of paragraph) {
        if (line && ctx.measureText(line + char).width > width) {
          lines.push(line);
          line = "";
          if (lines.length >= limit) break;
        }
        line += char;
      }
      lines.push(line);
    }
    if (lines.length > limit) {
      lines.length = limit;
      const last = Array.from(lines[limit - 1]);
      while (last.length && ctx.measureText(last.join("") + "…").width > width) last.pop();
      lines[limit - 1] = last.join("") + "…";
      break;
    }
  }
  return lines;
}

export function paintDrawingText(
  ctx: CanvasRenderingContext2D, start: DrawingAnchor, text: string, view: DrawingView, selected: boolean,
  colors: DrawingColors,
): LabelBox | null {
  const { plot } = view;
  const { x, y } = projectDrawingAnchor(start, view, "exact");
  const right = plot.left + plot.width, bottom = plot.top + plot.height;
  if (!Number.isFinite(x + y) || x < plot.left || x > right || y < plot.top || y > bottom) return null;
  ctx.save();
  ctx.font = '500 15px system-ui, "Microsoft YaHei", sans-serif';
  ctx.textAlign = "left";
  ctx.textBaseline = "middle";
  const maxWidth = Math.max(1, Math.min(plot.width - 2 * padding, 300));
  const lines = wrapText(ctx, text, maxWidth, Math.max(1, Math.floor((plot.height - 8) / lineHeight)));
  const width = Math.ceil(Math.max(...lines.map(line => ctx.measureText(line).width))) + 2 * padding;
  const height = lines.length * lineHeight + 8;
  // Anchor the first line itself. The drawing layer clips overflow at the plot
  // bounds, so wrapping or a nearby axis never pushes the note off its price/time.
  const left = x - padding;
  const top = y - 14;
  ctx.fillStyle = selected ? colors.selectedNote : colors.note;
  ctx.fillRect(left, top, width, height);
  if (selected) {
    ctx.strokeStyle = colors.selection;
    ctx.lineWidth = 1.5;
    ctx.strokeRect(left + 1, top + 1, width - 2, height - 2);
  }
  ctx.fillStyle = selected ? colors.labelText : colors.tools.text;
  lines.forEach((line, index) => ctx.fillText(line, x, y + index * lineHeight));
  ctx.restore();
  return { left, top, width, height };
}

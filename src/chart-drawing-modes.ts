import type { MagnetMode } from "./chart-drawing-snap.js";

const magnetKey = "crypto-top.chart-drawing-magnet.v1";
const stayKey = "crypto-top.chart-stay-in-drawing.v1";
const magnetNames = { off: "磁吸已关闭", weak: "弱磁吸", strong: "强磁吸" };

/** Tool preferences are independent of per-market drawing snapshots and undo history. */
export class DrawingModes {
  private readonly magnetButton = document.querySelector<HTMLButtonElement>("#drawing-magnet")!;
  private readonly stayButton = document.querySelector<HTMLButtonElement>("#stay-in-drawing")!;
  private preferred: MagnetMode = "off";
  private inverted = false;
  private repeat = false;

  constructor(refresh: () => void) {
    try {
      const stored = localStorage.getItem(magnetKey);
      if (stored === "weak" || stored === "strong") this.preferred = stored;
      this.repeat = localStorage.getItem(stayKey) === "true";
    } catch { /* Session only. */ }
    this.reflect();
    this.magnetButton.addEventListener("click", () => {
      this.preferred = this.preferred === "off" ? "weak" : this.preferred === "weak" ? "strong" : "off";
      try { localStorage.setItem(magnetKey, this.preferred); } catch { /* Session only. */ }
      this.reflect();
      refresh();
    });
    this.stayButton.addEventListener("click", () => {
      this.repeat = !this.repeat;
      try { localStorage.setItem(stayKey, String(this.repeat)); } catch { /* Session only. */ }
      this.reflect();
      refresh();
    });
  }

  get stay(): boolean { return this.repeat; }

  get magnet(): MagnetMode {
    if (!this.inverted) return this.preferred;
    return this.preferred === "off" ? "strong" : "off";
  }

  invert(held: boolean): void {
    if (this.inverted === held) return;
    this.inverted = held;
    this.reflect();
  }

  private reflect(): void {
    this.magnetButton.dataset.mode = this.magnet;
    this.magnetButton.setAttribute("aria-pressed", String(this.magnet !== "off"));
    this.magnetButton.setAttribute("aria-label", magnetNames[this.magnet]);
    this.stayButton.setAttribute("aria-pressed", String(this.repeat));
    this.stayButton.setAttribute("aria-label", this.repeat ? "关闭连续绘图" : "开启连续绘图");
  }
}

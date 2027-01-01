import { button, element, icon } from "./chart-dialog-elements.js";

function snapshotName(caption: string, replaying: boolean) {
  const name = caption.replace(/[^\p{L}\p{N}._-]+/gu, "-").slice(0, 80);
  const stamp = new Date().toISOString().slice(0, 19).replace(/[T:]/g, "-");
  return (replaying ? "回放" : "图表") + "-" + name + "-" + stamp + "Z.png";
}

export function createChartSnapshot(getFrame: (drawings: boolean, legend: boolean) =>
  { caption: string; replaying: boolean; image: HTMLCanvasElement } | null) {
  const overlay = element("div");
  overlay.id = "chart-snapshot-overlay";
  overlay.hidden = true;
  const panel = element("section");
  panel.id = "chart-snapshot";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-modal", "true");
  panel.setAttribute("aria-labelledby", "snapshot-heading");
  const header = element("header");
  const heading = element("h2", "", "图表快照");
  heading.id = "snapshot-heading";
  const size = element("span");
  size.id = "snapshot-size";
  const refresh = button("重新截取", capture);
  refresh.id = "snapshot-refresh";
  refresh.prepend(icon("M20 11a8 8 0 1 0-2 6M20 4v7h-7"));
  const dismiss = button("", close);
  dismiss.id = "snapshot-close";
  dismiss.setAttribute("aria-label", "关闭图表快照");
  dismiss.append(icon("M5 5l14 14M19 5 5 19"));
  header.append(heading, size, refresh, dismiss);
  const preview = element("div");
  preview.id = "snapshot-preview";
  const options = element("div", "snapshot-options");
  function option(id: string, text: string) {
    const label = element("label");
    const input = element("input");
    input.type = "checkbox";
    input.id = id;
    input.checked = true;
    input.addEventListener("change", capture);
    label.append(input, text);
    options.append(label);
    return input;
  }
  const drawings = option("snapshot-drawings", "包含绘图");
  const legend = option("snapshot-legend", "包含图例");
  const status = element("div");
  status.id = "snapshot-status";
  status.setAttribute("role", "status");
  const save = element("a", "", "保存 PNG");
  save.id = "snapshot-save";
  save.prepend(icon("M12 3v12m-5-5 5 5 5-5M4 15v5h16v-5"));
  const copy = button("复制图片", copyImage);
  copy.id = "snapshot-copy";
  copy.prepend(icon("M9 9h11v11H9zM5 15H4V4h11v1"));
  const footer = element("footer");
  footer.append(options, save, copy);
  panel.append(header, preview, footer, status);
  overlay.append(panel);
  document.body.append(overlay);

  let previous: HTMLElement | null = null;
  let png: Blob | null = null;
  let downloaded = false;

  function clear() {
    const url = save.getAttribute("href");
    if (url) {
      // Allow an in-flight download to acquire the blob even if the panel closes immediately.
      if (downloaded) window.setTimeout(() => URL.revokeObjectURL(url), 5000);
      else URL.revokeObjectURL(url);
    }
    downloaded = false;
    save.removeAttribute("href");
    save.setAttribute("aria-disabled", "true");
    copy.disabled = true;
    copy.removeAttribute("aria-busy");
    png = null;
    size.textContent = "";
    status.textContent = "";
    preview.replaceChildren();
  }

  function capture() {
    clear();
    try {
      const frame = getFrame(drawings.checked, legend.checked);
      if (!frame) {
        preview.textContent = "暂无图表，待行情加载后重新截取";
        return;
      }
      const canvas = frame.image;
      canvas.setAttribute("role", "img");
      canvas.setAttribute("aria-label", frame.caption + (frame.replaying ? " 回放快照" : " 图表快照"));
      preview.append(canvas);
      size.textContent = "PNG · " + canvas.width + " × " + canvas.height;
      status.textContent = "正在生成 PNG…";
      const filename = snapshotName(frame.caption, frame.replaying);
      canvas.toBlob(blob => {
        // Replacing or closing the preview invalidates pending encodes.
        if (!preview.contains(canvas)) return;
        if (!blob) {
          status.textContent = "生成 PNG 失败，请缩小窗口后重新截取";
          return;
        }
        png = blob;
        try {
          copy.disabled = typeof ClipboardItem !== "function" || typeof navigator.clipboard?.write !== "function";
        } catch { /* A restricted WebView may deny access to the clipboard object. */ }
        if ("download" in save && typeof URL.createObjectURL === "function") {
          try {
            save.download = filename;
            save.href = URL.createObjectURL(blob);
            save.removeAttribute("aria-disabled");
          } catch { /* Keep the preview and clipboard available without a download URL. */ }
        }
        if (!save.hasAttribute("href")) {
          status.textContent = copy.disabled ? "当前系统仅支持预览" : "当前系统不支持直接保存，请复制图片";
        } else {
          status.textContent = copy.disabled ? "当前系统不支持复制图片，请保存 PNG" : "预览已固定，更改选项会重新截取";
        }
      }, "image/png");
    } catch {
      preview.textContent = "无法生成图表快照，请重新截取";
      status.textContent = "";
    }
  }

  async function copyImage() {
    const image = png;
    if (!image || copy.hasAttribute("aria-busy")) return;
    copy.setAttribute("aria-busy", "true");
    try {
      await navigator.clipboard.write([new ClipboardItem({ "image/png": image })]);
      if (png === image) status.textContent = "图片已复制";
    } catch {
      if (png === image) status.textContent = save.hasAttribute("href") ? "复制失败，请保存 PNG" : "复制失败，请检查剪贴板权限";
    } finally {
      if (png === image) copy.removeAttribute("aria-busy");
    }
  }
  save.addEventListener("click", () => {
    if (!save.hasAttribute("href")) return;
    downloaded = true;
    status.textContent = copy.disabled ? "已请求保存 PNG" : "已请求保存 PNG，若未开始下载可复制图片";
  });

  function open() {
    if (!overlay.hidden) return;
    const active = document.activeElement;
    previous = active instanceof HTMLElement && active !== document.body ? active : null;
    overlay.hidden = false;
    capture();
    refresh.focus({ preventScroll: true });
  }
  function close() {
    if (overlay.hidden) return;
    overlay.hidden = true;
    clear();
    const target = previous?.getClientRects().length ? previous : document.getElementById("candle-canvas");
    target?.focus({ preventScroll: true });
    previous = null;
  }
  overlay.addEventListener("click", event => { if (event.target === overlay) close(); });
  document.addEventListener("keydown", event => {
    if (overlay.hidden) return;
    event.stopPropagation();
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === "Escape") {
      event.preventDefault();
      close();
    } else if (event.key === "Tab") {
      event.preventDefault();
      const controls = Array.from(panel.querySelectorAll<HTMLElement>("button:enabled, input:enabled, a[href]"));
      const index = controls.indexOf(document.activeElement as HTMLElement);
      const next = index < 0 ? (event.shiftKey ? controls.length - 1 : 0) : index + (event.shiftKey ? -1 : 1);
      controls[(next + controls.length) % controls.length].focus();
    }
  }, true);
  return { open, close };
}

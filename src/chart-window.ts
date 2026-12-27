interface TauriEvent<T> {
  payload: T;
}

interface TauriApi {
  core?: {
    invoke?: <T>(command: string, args?: unknown) => Promise<T>;
  };
  event?: {
    listen?: <T>(event: string, handler: (event: TauriEvent<T>) => void) => Promise<() => void>;
  };
}

type TauriGlobal = typeof globalThis & {
  __TAURI__?: TauriApi;
};

export function tauriApi(): TauriApi | null {
  const tauri = (globalThis as TauriGlobal).__TAURI__;
  return tauri && tauri.core && typeof tauri.core.invoke === "function" ? tauri : null;
}

export function invokeTauri<T>(
  command: "get_chart_selection" | "close_chart_window" | "set_chart_fullscreen",
  args?: { fullscreen: boolean | null },
): Promise<T> {
  const invoke = tauriApi()?.core?.invoke;
  if (!invoke) return Promise.reject(new Error("Tauri API is unavailable"));
  return invoke<T>(command, args);
}

export function createWindowShortcut(windowMessage: HTMLElement, closeChart: () => Promise<void>) {
  let windowCommandPending = false;
  let windowMessageTimer: number | undefined;

  async function handleWindowShortcut(key: "F11" | "Escape"): Promise<void> {
    if (windowCommandPending) return;
    windowCommandPending = true;
    window.clearTimeout(windowMessageTimer);
    windowMessage.textContent = "";
    try {
      // The OS can also change fullscreen. Only close on Escape from a normal window.
      const wasFullscreen = await invokeTauri<boolean>("set_chart_fullscreen", {
        fullscreen: key === "F11" ? null : false,
      });
      if (key === "Escape" && !wasFullscreen) await closeChart();
    } catch {
      windowMessage.textContent = "无法切换全屏，请重试";
      windowMessageTimer = window.setTimeout(() => { windowMessage.textContent = ""; }, 3000);
    } finally {
      windowCommandPending = false;
    }
  }

  return handleWindowShortcut;
}

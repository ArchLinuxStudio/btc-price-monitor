type Mode = "auto" | "native" | "layered";
type Action = "enable" | "restore" | "forget";
type Invoke = <T>(command: string, args?: Record<string, unknown>) => Promise<T>;

interface Game {
  id: string;
  name: string;
  exe: string;
  apps: string[];
  running: boolean;
  mode: Mode | "unknown";
  original: Mode | null;
  action: Action | null;
  note: string | null;
}
interface Snapshot {
  games: Game[];
  message: string | null;
}

const modes = { auto: "自动", native: "原生", layered: "DXGI 分层", unknown: "不可用" };
const labels = { enable: "开启兼容模式", restore: "恢复原设置", forget: "清除记录" };

function question(game: Game): string {
  switch (game.action) {
    case "enable":
      return "仅对此配置启用 DXGI 分层？可能出现闪烁、撕裂或卡顿。原设置将保存在本机。";
    case "restore":
      return "恢复到启用前的设置（" + modes[game.original!] + "）？浮窗可能再次被遮挡。";
    case "forget":
      return "仅删除本机的原设置记录？此操作不会修改显卡配置。";
    default:
      return "";
  }
}

export function setupGameCompatibility(invoke: Invoke): () => void {
  if (!/Windows NT/i.test(navigator.userAgent)) return () => {};
  document.querySelector<HTMLButtonElement>('[aria-controls="game-page"]')!.hidden = false;
  const panel = document.getElementById("game-page")!;
  const list = document.querySelector<HTMLSelectElement>("#game-list")!;
  const info = document.getElementById("game-info")!;
  const mode = document.getElementById("game-mode")!;
  const running = document.getElementById("game-running")!;
  const status = document.getElementById("game-status")!;
  const hint = document.getElementById("game-hint")!;
  const confirm = document.getElementById("game-confirm")!;
  const action = document.querySelector<HTMLButtonElement>("#game-action")!;
  const cancel = document.querySelector<HTMLButtonElement>("#game-cancel")!;
  const refresh = document.querySelector<HTMLButtonElement>("#game-refresh")!;

  let games: Game[] = [];
  let selected = "";
  let confirming = false;
  let busy = false;
  let feedback = "";
  let failed = false;

  function current(): Game | undefined {
    return games.find(game => game.exe === selected);
  }

  function render(): void {
    const game = current();
    panel.setAttribute("aria-busy", String(busy));
    confirm.hidden = !confirming;
    cancel.hidden = !confirming;
    info.hidden = !game || confirming;
    document.getElementById("game-empty")!.hidden = !!game || busy || failed;
    list.disabled = busy;
    refresh.disabled = busy || confirming;
    action.hidden = !game?.action;
    action.disabled = busy;
    action.textContent = game?.action ? (confirming ? "确认" : "") + labels[game.action] : "";
    hint.textContent = confirming && game?.action !== "forget" ? "重启游戏后生效" : "原有置顶功能保持开启";
    status.classList.toggle("is-error", failed);
    if (confirming && game) {
      status.textContent = "";
      document.getElementById("game-question")!.textContent = question(game);
      document.getElementById("game-scope")!.textContent = game.name + " · " + game.apps.join("、");
    } else {
      status.textContent = feedback || game?.note ||
        "仅在 Vulkan/OpenGL 游戏遮挡浮窗时尝试 NVIDIA 分层显示。浮窗正常时建议保留原设置。";
    }
    if (game) {
      mode.textContent = "NVIDIA · " + modes[game.mode] + (game.original ? "　原设置 · " + modes[game.original] : "");
      running.textContent = game.running ? "运行中" : "未检测到运行";
      running.classList.toggle("is-running", game.running);
    }
  }

  async function request(change?: Game): Promise<void> {
    if (busy || panel.hidden || document.hidden) return;
    busy = true;
    confirming = failed = false;
    feedback = change ? "正在更新…" : "正在检测游戏和 NVIDIA 驱动…";
    render();
    try {
      const snapshot = change
        ? await invoke<Snapshot>("set_game_compatibility", { id: change.id, action: change.action })
        : await invoke<Snapshot>("get_game_compatibility");
      games = snapshot.games;
      feedback = change && snapshot.message && !current() ? change.name + " · " + snapshot.message : snapshot.message ?? "";
    } catch (error) {
      games = [];
      failed = true;
      feedback = typeof error === "string" ? error : "无法读取 NVIDIA 配置，请重新检测。";
    } finally {
      busy = false;
      selected = current()?.exe ?? games[0]?.exe ?? "";
      list.replaceChildren(...games.map(game => new Option(game.name + " · " + game.exe, game.exe)));
      list.value = selected;
      render();
    }
  }

  list.addEventListener("change", () => {
    selected = list.value;
    confirming = false;
    feedback = "";
    render();
  });
  action.addEventListener("click", event => {
    const game = current();
    if (busy || !game?.action || event.detail > 1) return;
    if (confirming) {
      void request(game);
    } else {
      confirming = true;
      render();
      cancel.focus();
    }
  });
  function dismiss(): void {
    confirming = false;
    render();
    action.focus();
  }
  cancel.addEventListener("click", dismiss);
  panel.addEventListener("keydown", event => {
    if (confirming && event.key === "Escape") dismiss();
  });
  refresh.addEventListener("click", () => void request());
  window.addEventListener("blur", () => {
    if (confirming) {
      confirming = false;
      render();
    }
  });
  const show = () => {
    if (panel.hidden || document.hidden) confirming = false;
    else if (!confirming) void request();
  };
  window.addEventListener("focus", show);
  document.addEventListener("visibilitychange", show);
  return show;
}

export interface DrawingCloudConfig { enabled: boolean; repoId: string | null }

export interface CloudReport {
  phase: "off" | "syncing" | "saved" | "pending" | "error";
  repoId: string | null;
  at: number;
  message: string;
}

export const CLOUD_REQUEST_KEY = "crypto-top.drawing-sync.request";
export const CLOUD_REPORT_KEY = "crypto-top.drawing-sync.status";

export function requestDrawingSync(): void {
  // A distinct value fires a storage event even on consecutive clicks.
  localStorage.setItem(CLOUD_REQUEST_KEY, JSON.stringify({ action: "sync", nonce: Math.random() }));
}

export function readCloudReport(): CloudReport | null {
  try {
    const raw = localStorage.getItem(CLOUD_REPORT_KEY);
    if (!raw) return null;
    const { phase, repoId, at, message } = JSON.parse(raw);
    if (typeof message !== "string" || !Number.isFinite(at)
      || !(repoId === null || typeof repoId === "string")
      || !["off", "syncing", "saved", "pending", "error"].includes(phase)) return null;
    return { phase, repoId, at, message };
  } catch { return null; }
}

export function cloudError(error: unknown): string {
  if (error instanceof Error && error.name === "QuotaExceededError") return "本机存储空间不足，请腾出空间后再同步。";
  if (typeof error === "string" && error.length < 320) return error;
  if (error instanceof Error) return error.message.slice(0, 320);
  return "同步暂时不可用，请稍后重试。";
}

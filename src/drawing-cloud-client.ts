import type { DrawingConflictSummary } from "./drawing-sync.js";

export interface DrawingCloudConfig { enabled: boolean; repoId: string | null }

export interface CloudReport {
  phase: "off" | "syncing" | "saved" | "pending" | "error";
  repoId: string | null;
  at: number;
  message: string;
  conflicts: readonly DrawingConflictSummary[];
}

export const CLOUD_REQUEST_KEY = "crypto-top.drawing-sync.request";
export const CLOUD_REPORT_KEY = "crypto-top.drawing-sync.status";

export type CloudRequest = { action: "sync" } | { action: "restore"; repoId: string; id: string };

export function requestDrawingSync(request: CloudRequest): void {
  localStorage.setItem(CLOUD_REQUEST_KEY, JSON.stringify({ ...request, nonce: Math.random() }));
}

export function readCloudReport(): CloudReport | null {
  try {
    const raw = localStorage.getItem(CLOUD_REPORT_KEY);
    if (!raw) return null;
    const report = JSON.parse(raw);
    if (!report || typeof report.message !== "string" || !Number.isFinite(report.at)
      || !["off", "syncing", "saved", "pending", "error"].includes(report.phase)
      || !Array.isArray(report.conflicts)) return null;
    for (const copy of report.conflicts) {
      if (!copy || typeof copy.id !== "string" || typeof copy.source !== "string"
        || typeof copy.productId !== "string" || !Number.isFinite(copy.createdAt)
        || !Number.isInteger(copy.count)) return null;
    }
    return report;
  } catch { return null; }
}

export function cloudError(error: unknown): string {
  if (String(error).includes("CLOUD_CONFLICT")) return "另一台设备正在更新画线，请稍后再同步。";
  if (error instanceof Error && error.name === "QuotaExceededError") return "本机存储空间不足，请腾出空间后再同步。";
  if (typeof error === "string" && error.length < 320) return error;
  if (error instanceof Error) return error.message.slice(0, 320);
  return "同步暂时不可用，请稍后重试。";
}

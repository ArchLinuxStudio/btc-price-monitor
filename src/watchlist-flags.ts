export const FLAG_COLORS = ["red", "blue", "green", "orange", "purple", "cyan", "pink"] as const;
export type FlagColor = typeof FLAG_COLORS[number];
export const flagNames: Readonly<Record<FlagColor, string>> = {
  red: "红色", blue: "蓝色", green: "绿色", orange: "橙色",
  purple: "紫色", cyan: "青色", pink: "粉色",
};

const FLAGS_KEY = "crypto-top.watchlist-flags.v1";
const LAST_COLOR_KEY = "crypto-top.watchlist-last-flag-color.v1";

type ReadStorage = Pick<Storage, "getItem">;
type WriteStorage = Pick<Storage, "setItem">;

function isFlagColor(value: unknown): value is FlagColor {
  return FLAG_COLORS.some((color) => color === value);
}

function readPreference(key: string, storage?: ReadStorage): unknown {
  try {
    const raw = (storage ?? globalThis.localStorage).getItem(key);
    return raw === null ? null : JSON.parse(raw);
  } catch {
    return null;
  }
}

function writePreference(key: string, value: unknown, storage?: WriteStorage): void {
  try {
    (storage ?? globalThis.localStorage).setItem(key, JSON.stringify(value));
  } catch {
    // Keep the in-memory state usable when the WebView denies storage access.
  }
}

export function loadWatchlistFlags(storage?: ReadStorage): Map<string, FlagColor> {
  const flags = new Map<string, FlagColor>();
  const saved = readPreference(FLAGS_KEY, storage);
  if (!saved || typeof saved !== "object" || Array.isArray(saved)) return flags;
  for (const [key, color] of Object.entries(saved)) {
    if (key.trim() && isFlagColor(color)) flags.set(key, color);
  }
  return flags;
}

export function saveWatchlistFlags(flags: ReadonlyMap<string, FlagColor>, storage?: WriteStorage): void {
  writePreference(FLAGS_KEY, Object.fromEntries(flags), storage);
}

export function loadLastFlagColor(storage?: ReadStorage): FlagColor {
  const color = readPreference(LAST_COLOR_KEY, storage);
  return isFlagColor(color) ? color : "red";
}

export function saveLastFlagColor(color: FlagColor, storage?: WriteStorage): void {
  writePreference(LAST_COLOR_KEY, color, storage);
}

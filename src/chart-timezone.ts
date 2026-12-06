/** The IANA Etc/GMT names use the POSIX sign convention (west is positive). */
export const DEFAULT_CHART_TIME_ZONE = "Etc/GMT-8";
export const CHART_TIME_ZONE_STORAGE_KEY = "crypto-top.chart-time-zone.v1";

export const CHART_TIME_ZONES: readonly { id: string; label: string }[] = [
  ...Array.from({ length: 27 }, (_, index) => {
    const hours = index - 12;
    if (hours === 0) return { id: "UTC", label: "UTC+0" };
    return {
      id: `Etc/GMT${hours > 0 ? "-" : "+"}${Math.abs(hours)}`,
      label: `UTC${hours > 0 ? "+" : ""}${hours}`,
    };
  }),
  { id: "America/Los_Angeles", label: "洛杉矶" },
  { id: "America/Chicago", label: "芝加哥" },
  { id: "America/New_York", label: "纽约" },
  { id: "Europe/London", label: "伦敦" },
  { id: "Europe/Paris", label: "巴黎" },
  { id: "Asia/Kolkata", label: "加尔各答" },
  { id: "Asia/Kathmandu", label: "加德满都" },
  { id: "Asia/Shanghai", label: "上海" },
  { id: "Asia/Hong_Kong", label: "香港" },
  { id: "Asia/Tokyo", label: "东京" },
  { id: "Australia/Sydney", label: "悉尼" },
  { id: "Pacific/Auckland", label: "奥克兰" },
];

export function resolveChartTimeZone(value: unknown): string {
  return CHART_TIME_ZONES.find(({ id }) => id === value)?.id ?? DEFAULT_CHART_TIME_ZONE;
}

export interface ChartTimeFormatter {
  axis(epochMs: number, daily: boolean): string;
  tick(epochMs: number, previousMs: number | null, daily: boolean): string;
  detail(epochMs: number): string;
  clock(epochMs: number): string;
  offset(epochMs: number): string;
}

/** Format exchange epochs for display without changing candle buckets or history cursors. */
export function createChartTimeFormatter(zone: string): ChartTimeFormatter {
  const formatter = new Intl.DateTimeFormat("en-GB", {
    timeZone: resolveChartTimeZone(zone),
    year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit", hourCycle: "h23",
  });
  function partsAt(epochMs: number): Record<string, string> {
    return Object.fromEntries(formatter.formatToParts(epochMs).map(({ type, value }) => [type, value]));
  }

  // Compute the offset at the instant shown. This also works on WebViews that
  // support IANA zones and formatToParts but lack timeZoneName: "shortOffset".
  function offsetAt(epochMs: number, parts: Record<string, string>): string {
    const wallTime = Date.UTC(+parts.year, +parts.month - 1, +parts.day,
      +parts.hour, +parts.minute, +parts.second);
    const offsetSeconds = wallTime / 1000 - Math.floor(epochMs / 1000);
    const total = Math.abs(offsetSeconds);
    const hours = Math.floor(total / 3600);
    const minutes = Math.floor(total / 60) % 60;
    const seconds = total % 60;
    let label = `UTC${offsetSeconds < 0 ? "-" : "+"}${hours}`;
    if (minutes || seconds) label += `:${String(minutes).padStart(2, "0")}`;
    if (seconds) label += `:${String(seconds).padStart(2, "0")}`;
    return label;
  }

  return {
    axis(epochMs, daily) {
      const { year, month, day, hour, minute } = partsAt(epochMs);
      return daily ? `${year.slice(-2)}-${month}-${day}` : `${month}-${day} ${hour}:${minute}`;
    },
    tick(epochMs, previousMs, daily) {
      const current = partsAt(epochMs);
      const previous = previousMs === null ? null : partsAt(previousMs);
      if (previous && previous.year !== current.year) return current.year + "年";
      if (daily || !previous || current.month !== previous.month || current.day !== previous.day) {
        return Number(current.month) + "月" + Number(current.day) + "日";
      }
      return current.hour + ":" + current.minute;
    },
    detail(epochMs) {
      const parts = partsAt(epochMs);
      const { year, month, day, hour, minute } = parts;
      return `${year}-${month}-${day} ${hour}:${minute} ${offsetAt(epochMs, parts)}`;
    },
    clock(epochMs) {
      const { hour, minute, second } = partsAt(epochMs);
      return `${hour}:${minute}:${second}`;
    },
    offset(epochMs) {
      return offsetAt(epochMs, partsAt(epochMs));
    },
  };
}

import type { ChartTimeMark } from "./chart-time-axis.js";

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

type CandleTime = { readonly openTime: number };

export interface ChartTimeFormatter {
  axis(epochMs: number, daily: boolean): string;
  tickMark(time: number | CandleTime, previousMs: number | null, daily: boolean): ChartTimeMark;
  detail(epochMs: number): string;
  clock(epochMs: number): string;
  offset(epochMs: number): string;
}

const intradayPeriods = [720, 360, 180, 60, 30, 15, 5];

function calendarWeek(parts: Record<string, string>): number {
  const day = Date.UTC(+parts.year, +parts.month - 1, +parts.day) / 86_400_000;
  return Math.floor((day + 3) / 7); // Monday is the first day of the week.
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

  // Each formatter owns its zone's labels. Keep them while the chart holds
  // their candles, even when one frame spans many thousands of bars.
  const marks = new WeakMap<CandleTime, { epoch: number; previous: number | null; daily: boolean; mark: ChartTimeMark }>();
  let lastEpoch: number | undefined;
  let lastParts: Record<string, string> | undefined;

  function timeMark(time: number | CandleTime, previousEpoch: number | null, daily: boolean): ChartTimeMark {
    const epoch = typeof time === "number" ? time : time.openTime;
    const cached = typeof time === "number" ? undefined : marks.get(time);
    // Prepending history changes the predecessor of the formerly first bar.
    if (cached?.epoch === epoch && cached.previous === previousEpoch && cached.daily === daily) return cached.mark;
    const previous = previousEpoch === null ? null : previousEpoch === lastEpoch ? lastParts : partsAt(previousEpoch);
    const current = partsAt(epoch);
    lastEpoch = epoch;
    lastParts = current;
    const month = Number(current.month);
    const day = Number(current.day);
    const initialDay = !previous && (daily || (current.hour === "00" && current.minute === "00"));
    let mark: ChartTimeMark;
    if ((previous && current.year !== previous.year) || (initialDay && month === 1 && day === 1)) {
      mark = { label: current.year, weight: 100, major: true };
    } else if ((previous && current.month !== previous.month) || (initialDay && day === 1)) {
      mark = { label: month + "月", weight: (month - 1) % 3 === 0 ? 90 : 80, major: true };
    } else if ((previous && current.day !== previous.day) || daily || initialDay) {
      // Prioritize the first observed session of a week, including after holidays.
      const weekStart = previous && calendarWeek(current) !== calendarWeek(previous);
      mark = { label: String(day), weight: weekStart ? 70 : 60, major: !daily };
    } else {
      const minutes = +current.hour * 60 + +current.minute;
      const preceding = previous ? +previous.hour * 60 + +previous.minute : minutes - 1;
      // The first real bar after a clock boundary owns its mark, even when
      // the exchange's candles open at :15 or :45 in the display timezone.
      const level = intradayPeriods.findIndex(period => Math.floor(minutes / period) !== Math.floor(preceding / period));
      mark = { label: current.hour + ":" + current.minute, weight: level < 0 ? 0 : intradayPeriods.length - level, major: false };
    }
    if (previous) {
      const boundary = current.year !== previous.year ? "year" : current.month !== previous.month ? "month"
        : current.day !== previous.day ? "day" : undefined;
      if (boundary) mark = { ...mark, boundary };
    }
    if (typeof time !== "number") marks.set(time, { epoch, previous: previousEpoch, daily, mark });
    return mark;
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
    tickMark: timeMark,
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

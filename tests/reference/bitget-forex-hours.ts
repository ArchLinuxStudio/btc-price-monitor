// Bitget's public ticker has no session flag. Match a closing bid to its
// actual quotation break, never infer a closure from a quiet price alone.
// The schedule sources and exceptions are recorded in docs/MARKET_DATA.md.
const minute = 60_000;
const hour = 60 * minute;
const day = 24 * hour;
const newYorkHour = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", hour: "2-digit", hourCycle: "h23",
});

// Full-day exceptions, dated by the CFD session that would have ended that day.
const holidays = new Map<number, readonly string[] | "all">([
  [Date.UTC(2026, 11, 8), ["USDCOP", "USDCLP"]],
  [Date.UTC(2026, 11, 24), ["USDIDR"]],
  [Date.UTC(2026, 11, 25), "all"],
  [Date.UTC(2026, 11, 31), ["USDCOP", "USDCLP"]],
  [Date.UTC(2027, 0, 1), "all"],
]);
const continuousPairs = new Set([
  "EURCZK", "EURDKK", "EURHUF", "USDCZK", "USDDKK", "USDHUF", "USDILS", "USDTHB", "USDTRY",
]);

function tradingDay(symbol: string, date: number): boolean {
  const weekday = new Date(date).getUTCDay();
  const holiday = holidays.get(date);
  return weekday > 0 && weekday < 6 && holiday !== "all" && !holiday?.includes(symbol);
}

function session(symbol: string, date: number): { open: number; close: number } {
  // Server midnight is 17:00 in New York. Resolve each weekday separately
  // so that a weekend crossing a DST change can have two different offsets.
  const summer = Number(newYorkHour.format(date + 12 * hour)) === 8;
  const rollover = date + (summer ? 21 : 22) * hour;
  const midnight = rollover - day;
  switch (symbol) {
    case "USDCLP": return summer
      ? { open: date + 12 * hour + 45 * minute, close: date + 16 * hour + 15 * minute }
      : { open: date + 12 * hour + 30 * minute, close: date + 17 * hour + 30 * minute };
    case "USDCOP": return { open: date + (summer ? 14 : 13) * hour, close: date + 18 * hour };
    case "USDBRL": return { open: midnight + 15 * hour + 30 * minute, close: rollover - hour };
    case "USDIDR": return { open: date + hour, close: rollover - hour };
    case "USDINR": return { open: date + 2 * hour, close: rollover - hour };
    case "USDKRW": return { open: date, close: rollover - hour };
    case "USDTWD": return { open: date + 10 * minute, close: rollover - 2 * hour };
    case "AUDCNH": return { open: midnight + 3 * hour, close: rollover - minute };
    default: {
      const minutesEarly = continuousPairs.has(symbol) ? 0 : new Date(date).getUTCDay() === 5 ? 3 : 2;
      return { open: midnight, close: rollover - minutesEarly * minute };
    }
  }
}

export interface ForexBreak { from: number; until: number }

/** All supported FX sessions close on their nominal UTC date. */
export function bitgetForexBreak(symbol: string, exchangeAt: number): ForexBreak | null {
  if (!Number.isSafeInteger(exchangeAt) || exchangeAt <= 0 || exchangeAt > 8.64e15 - 7 * day) return null;
  const date = Math.floor(exchangeAt / day) * day;
  if (!tradingDay(symbol, date)) return null;
  const { close } = session(symbol, date);
  // The last tick may precede the cutoff by seconds or minutes in a thin market.
  if (exchangeAt < close - 5 * minute || exchangeAt > close) return null;
  let next = date + day;
  while (!tradingDay(symbol, next)) next += day;
  const { open } = session(symbol, next);
  return open > close ? { from: close, until: open } : null;
}

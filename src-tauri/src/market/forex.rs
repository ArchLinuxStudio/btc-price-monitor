//! Confirmation of Bitget FX quotation breaks, including seasonal regional sessions.
//! Sources and dated exceptions are recorded in docs/MARKET_DATA.md.
use super::{midnight, DAY, STALE_MS};
use chrono::{DateTime, Datelike, Timelike, Utc, Weekday};
use chrono_tz::America::New_York;

const MIN: i64 = 60_000;
const HOUR: i64 = 60 * MIN;

fn trading_day(symbol: &str, day: i64) -> bool {
    let Some(date) = DateTime::<Utc>::from_timestamp_millis(day) else {
        return false;
    };
    match (date.year(), date.month(), date.day()) {
        (2026, 12, 25) | (2027, 1, 1) => false,
        (2026, 12, 8 | 31) if matches!(symbol, "USDCOP" | "USDCLP") => false,
        (2026, 12, 24) if symbol == "USDIDR" => false,
        _ => !matches!(date.weekday(), Weekday::Sat | Weekday::Sun),
    }
}

fn session(symbol: &str, day: i64) -> Option<(i64, i64)> {
    // Resolve each nominal trading day separately across DST weekends.
    let noon = DateTime::<Utc>::from_timestamp_millis(day + 12 * HOUR)?;
    let summer = noon.with_timezone(&New_York).hour() == 8;
    let rollover = day + if summer { 21 } else { 22 } * HOUR;
    let start = rollover - DAY;
    Some(match symbol {
        "USDCLP" if summer => (day + 765 * MIN, day + 975 * MIN),
        "USDCLP" => (day + 750 * MIN, day + 1050 * MIN),
        "USDCOP" => (day + if summer { 14 } else { 13 } * HOUR, day + 18 * HOUR),
        "USDBRL" => (start + 930 * MIN, rollover - HOUR),
        "USDIDR" => (day + HOUR, rollover - HOUR),
        "USDINR" => (day + 2 * HOUR, rollover - HOUR),
        "USDKRW" => (day, rollover - HOUR),
        "USDTWD" => (day + 10 * MIN, rollover - 2 * HOUR),
        "AUDCNH" => (start + 3 * HOUR, rollover - MIN),
        "EURCZK" | "EURDKK" | "EURHUF" | "USDCZK" | "USDDKK" | "USDHUF" | "USDILS" | "USDTHB"
        | "USDTRY" => (start, rollover),
        _ => (
            start,
            rollover - if noon.weekday() == Weekday::Fri { 3 } else { 2 } * MIN,
        ),
    })
}

pub(super) fn confirmed_break(
    symbol: &str,
    exchange_at: i64,
    now: i64,
) -> Option<std::ops::Range<i64>> {
    let date = midnight(exchange_at);
    if !trading_day(symbol, date) {
        return None;
    }
    let (_, close) = session(symbol, date)?;
    if !(close - 5 * MIN..=close).contains(&exchange_at) {
        return None;
    }
    let next = (1..=7)
        .map(|i| date + i * DAY)
        .find(|d| trading_day(symbol, *d))?;
    let (open, _) = session(symbol, next)?;
    (open > close).then_some(close..open.min(now + STALE_MS))
}

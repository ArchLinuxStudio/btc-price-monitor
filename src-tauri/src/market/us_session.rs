//! US cash session for the monitor, Dow index and DIA, without extended-hours trading.
//! NYSE calendars through 2029: https://www.nyse.com/trade/hours-calendars
//! Recurring rules are projections after the published schedule. Extraordinary
//! closures (e.g. a national day of mourning) need an explicit exception.
use chrono::{DateTime, Datelike, NaiveDate, Utc, Weekday};
use chrono_tz::America::New_York;
use std::ops::Range;

const MINUTE: i64 = 60_000;
const CLOSE_TOLERANCE: i64 = 5 * MINUTE;
const OPEN_DELAY: i64 = 20 * MINUTE;

// Gregorian Easter (Meeus/Jones/Butcher), with Good Friday two days earlier.
fn good_friday(date: NaiveDate) -> bool {
    let year = date.year();
    let a = year % 19;
    let b = year / 100;
    let c = year % 100;
    let g = (b - (b + 8) / 25 + 1) / 3;
    let h = (19 * a + b - b / 4 - g + 15) % 30;
    let l = (32 + 2 * (b % 4) + 2 * (c / 4) - h - c % 4) % 7;
    let m = (a + 11 * h + 22 * l) / 451;
    let n = h + l - 7 * m + 114;
    let easter = NaiveDate::from_ymd_opt(year, (n / 31) as u32, (n % 31 + 1) as u32);
    date.checked_add_days(chrono::Days::new(2)) == easter
}

fn holiday(date: NaiveDate) -> Option<&'static str> {
    use Weekday::{Fri, Mon, Sat, Sun, Thu};
    Some(match (date.month(), date.day(), date.weekday()) {
        (_, _, Sat | Sun) => "周末休市",
        // A Saturday New Year's Day does not close the preceding year-end.
        (1, 1, _) | (1, 2, Mon) => "元旦休市",
        (1, 9, _) if date.year() == 2025 => "全国哀悼日休市",
        (1, 15..=21, Mon) => "马丁·路德·金纪念日休市",
        (2, 15..=21, Mon) => "总统日休市",
        (3 | 4, _, Fri) if good_friday(date) => "耶稣受难日休市",
        (5, 25..=31, Mon) => "阵亡将士纪念日休市",
        (6, 19, _) | (6, 18, Fri) | (6, 20, Mon) if date.year() >= 2022 => "六月节休市",
        (7, 4, _) | (7, 3, Fri) | (7, 5, Mon) => "独立日休市",
        (9, 1..=7, Mon) => "劳动节休市",
        (11, 22..=28, Thu) => "感恩节休市",
        (12, 25, _) | (12, 24, Fri) | (12, 26, Mon) => "圣诞节休市",
        _ => return None,
    })
}

fn early_close(date: NaiveDate) -> bool {
    matches!(
        (date.month(), date.day(), date.weekday()),
        (7, 3, _) | (11, 23..=29, Weekday::Fri) | (12, 24, _)
    )
}

fn ny_time(date: NaiveDate, hour: u32, minute: u32) -> Option<i64> {
    date.and_hms_opt(hour, minute, 0)?
        .and_local_timezone(New_York)
        .single()
        .map(|time| time.timestamp_millis())
}

fn session(date: NaiveDate) -> Option<Range<i64>> {
    if holiday(date).is_some() {
        return None;
    }
    let close_hour = if early_close(date) { 13 } else { 16 };
    Some(ny_time(date, 9, 30)?..ny_time(date, close_hour, 0)?)
}

#[derive(Debug, serde::Serialize)]
pub(crate) struct StockSession {
    start: i64,
    end: i64,
    reason: Option<&'static str>,
}

// The indicator follows the clock, independently of delayed quote tolerances.
pub(super) fn current_session(now: i64) -> Option<StockSession> {
    let date = DateTime::<Utc>::from_timestamp_millis(now)?
        .with_timezone(&New_York)
        .date_naive();
    let midnight = ny_time(date, 0, 0)?;
    let tomorrow = ny_time(date.succ_opt()?, 0, 0)?;
    let (start, end, reason) = match session(date) {
        None => (midnight, tomorrow, Some(holiday(date)?)),
        Some(day) if now < day.start => (midnight, day.start, Some("盘前")),
        Some(day) if now < day.end => (day.start, day.end, None),
        Some(day) => {
            let reason = if early_close(date) {
                "提前收盘"
            } else {
                "已收盘"
            };
            (day.end, tomorrow, Some(reason))
        }
    };
    Some(StockSession { start, end, reason })
}

// Core session times and their close tolerance always fall on the same UTC date.
fn event_date(event_ms: i64) -> Option<NaiveDate> {
    if event_ms <= 0 {
        return None;
    }
    Some(DateTime::<Utc>::from_timestamp_millis(event_ms)?.date_naive())
}

pub(super) fn regular_quote(event_ms: i64) -> bool {
    event_date(event_ms)
        .and_then(session)
        .is_some_and(|day| (day.start..=day.end + CLOSE_TOLERANCE).contains(&event_ms))
}

pub(super) fn confirmed_break(event_ms: i64, now_ms: i64) -> Option<Range<i64>> {
    let mut date = event_date(event_ms)?;
    let close = session(date)?.end;
    if event_ms > now_ms || now_ms < close || (event_ms - close).abs() > CLOSE_TOLERANCE {
        return None;
    }
    // Resolve the following open in New York anew across DST weekends. Always
    // stop at the first trading day, even if the feed missed that entire day.
    for _ in 0..7 {
        date = date.succ_opt()?;
        if let Some(next) = session(date) {
            let end = next.start + OPEN_DELAY;
            return (now_ms < end).then_some(close..end);
        }
    }
    None
}

#[cfg(test)]
mod tests {
    use super::*;

    fn utc(time: &str) -> i64 {
        DateTime::parse_from_rfc3339(&format!("{time}:00Z"))
            .unwrap()
            .timestamp_millis()
    }

    #[test]
    fn indicator_switches_at_the_exact_scheduled_open_and_close() {
        for (open, close, reason) in [
            ("2027-01-04T14:30", "2027-01-04T21:00", "已收盘"),
            ("2027-03-15T13:30", "2027-03-15T20:00", "已收盘"),
            ("2027-11-26T14:30", "2027-11-26T18:00", "提前收盘"),
            ("2028-07-03T13:30", "2028-07-03T17:00", "提前收盘"),
            ("2029-12-24T14:30", "2029-12-24T18:00", "提前收盘"),
        ] {
            let (open, close) = (utc(open), utc(close));
            let before = current_session(open - 1).unwrap();
            assert_eq!(before.end, open);
            assert_eq!(before.reason, Some("盘前"));
            for now in [open, close - 1] {
                let live = current_session(now).unwrap();
                assert_eq!((live.start, live.end, live.reason), (open, close, None));
            }
            let after = current_session(close).unwrap();
            assert_eq!(after.start, close);
            assert_eq!(after.reason, Some(reason));
        }
    }

    #[test]
    fn holiday_reasons_follow_new_york_dates_and_observed_closures() {
        for (time, reason) in [
            ("2027-01-01T04:59", "已收盘"),
            ("2027-01-01T05:00", "元旦休市"),
            ("2027-01-02T04:59", "元旦休市"),
            ("2027-01-02T05:00", "周末休市"),
            ("2027-01-18T15:00", "马丁·路德·金纪念日休市"),
            ("2027-03-26T15:00", "耶稣受难日休市"),
            ("2027-06-18T15:00", "六月节休市"),
            ("2027-07-05T15:00", "独立日休市"),
            ("2027-11-25T15:00", "感恩节休市"),
            ("2027-12-24T15:00", "圣诞节休市"),
        ] {
            let now = utc(time);
            let state = current_session(now).unwrap();
            assert_eq!(state.reason, Some(reason));
            assert!((state.start..state.end).contains(&now));
        }
        assert_eq!(
            current_session(utc("2027-12-31T15:00")).unwrap().reason,
            None
        );
        assert!(current_session(i64::MAX).is_none());
    }

    #[test]
    fn weekend_cache_expires_at_local_midnight_across_both_dst_changes() {
        for (date, hours) in [("2027-03-14T16:00", 23), ("2027-11-07T16:00", 25)] {
            let sunday = current_session(utc(date)).unwrap();
            assert_eq!(sunday.reason, Some("周末休市"));
            assert_eq!(sunday.end - sunday.start, hours * 60 * MINUTE);
            assert_eq!(current_session(sunday.end).unwrap().start, sunday.end);
        }
    }

    #[test]
    fn regular_hours_and_closing_confirmation_have_distinct_boundaries() {
        let open = utc("2026-12-29T14:30");
        let close = utc("2026-12-29T21:00");
        let end = utc("2026-12-30T14:50");
        assert!(!regular_quote(open - 1));
        assert!(regular_quote(open));
        assert!(regular_quote(close + 5 * MINUTE));
        assert!(!regular_quote(close + 5 * MINUTE + 1));
        assert!(confirmed_break(open, close).is_none());
        assert!(confirmed_break(close - 1, close - 1).is_none());
        assert!(confirmed_break(close + 1, close).is_none());
        assert!(confirmed_break(close - 5 * MINUTE - 1, close).is_none());
        assert!(confirmed_break(close + 5 * MINUTE + 1, end - 1).is_none());
        for event in [close - 5 * MINUTE, close, close + 5 * MINUTE] {
            assert_eq!(confirmed_break(event, end - 1), Some(close..end));
            assert!(confirmed_break(event, end).is_none());
            assert!(confirmed_break(event, utc("2027-01-19T11:00")).is_none());
        }
        for invalid in [i64::MIN, 0, i64::MAX] {
            assert!(!regular_quote(invalid));
            assert!(confirmed_break(invalid, end).is_none());
        }
    }

    #[test]
    fn next_open_observes_dst_early_closes_holidays_and_year_end() {
        for (close, end) in [
            ("2025-01-08T21:00", "2025-01-10T14:50"),
            ("2025-07-03T17:00", "2025-07-07T13:50"),
            ("2026-03-06T21:00", "2026-03-09T13:50"),
            ("2026-04-02T20:00", "2026-04-06T13:50"),
            ("2026-07-02T20:00", "2026-07-06T13:50"),
            ("2026-10-30T20:00", "2026-11-02T14:50"),
            ("2026-11-27T18:00", "2026-11-30T14:50"),
            ("2026-12-24T18:00", "2026-12-28T14:50"),
            ("2027-12-31T21:00", "2028-01-03T14:50"),
            ("2028-07-03T17:00", "2028-07-05T13:50"),
        ] {
            let (close, end) = (utc(close), utc(end));
            assert!(regular_quote(close));
            assert!(!regular_quote(close + 6 * MINUTE));
            assert_eq!(confirmed_break(close, close), Some(close..end));
            assert!(regular_quote(end - OPEN_DELAY));
        }
    }

    #[test]
    fn no_regular_quote_on_nontrading_days() {
        for date in [
            "2025-04-18",
            "2026-01-01",
            "2026-01-19",
            "2026-02-16",
            "2026-05-25",
            "2026-06-19",
            "2026-07-03",
            "2026-09-07",
            "2026-11-26",
            "2026-12-25",
            "2026-12-26",
            "2027-03-26",
            "2027-06-18",
            "2027-07-05",
            "2027-12-24",
            "2028-04-14",
            "2029-03-30",
            "2033-12-26",
        ] {
            let event = utc(&format!("{date}T16:00"));
            assert!(!regular_quote(event), "{date}");
            assert!(confirmed_break(event, event).is_none());
        }
    }
}

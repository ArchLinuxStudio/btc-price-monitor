//! Unadjusted US regular-session prices from Eastmoney's public chart.
use super::{request::Window, Candle, HistoryError, Target, DAY, WEEK};
use chrono::{DateTime, Datelike, NaiveDate, NaiveDateTime, Timelike};
use chrono_tz::America::New_York;
use reqwest::Url;
use serde_json::Value;

const ROOT: &str = "https://push2his.eastmoney.com/api/qt/stock/kline/get";
const MINUTE: i64 = 60_000;

pub(super) fn url(target: &Target<'_>, window: &Window) -> Result<Url, HistoryError> {
    let invalid = || HistoryError::new("invalid-time", "K 线请求时间超出支持范围");
    let mut end = DateTime::from_timestamp_millis(window.end)
        .ok_or_else(invalid)?
        .date_naive();
    let mut limit = window.limit;
    let klt = match target.period {
        WEEK => 102,
        DAY => 101,
        period => {
            // The date-only cutoff includes the US session that closes on
            // that Chinese date. Request the cursor's entire session, then
            // remove the overlapping suffix using exact UTC opening times.
            end = end.succ_opt().ok_or_else(invalid)?;
            let minutes = period / MINUTE;
            if minutes != 1 {
                limit += (390 / minutes) as usize;
            }
            minutes
        }
    };
    if end.year() > 9999 {
        return Err(invalid());
    }
    // The symbol is a fixed market-code pair from the cache key validator.
    Url::parse(&format!(
        "{ROOT}?secid={}&klt={klt}&fqt=0&lmt={limit}&end={}&fields1=f1,f2,f3,f4,f5&fields2=f51,f52,f53,f54,f55,f56,f57",
        target.symbol, end.format("%Y%m%d")
    ))
    .map_err(|_| HistoryError::new("invalid-product", "东方财富 K 线标的无效"))
}

pub(super) fn rows<'a>(symbol: &str, payload: &'a Value) -> Result<&'a [Value], HistoryError> {
    if payload["rc"] != 0 {
        return Err(HistoryError::new("provider", "东方财富拒绝了 K 线请求"));
    }
    let data = &payload["data"];
    let malformed = || HistoryError::malformed("东方财富 K 线响应格式无效");
    let market = data["market"].as_u64().ok_or_else(malformed)?;
    let code = data["code"].as_str().ok_or_else(malformed)?;
    if format!("{market}.{code}") != symbol {
        return Err(HistoryError::malformed("东方财富 K 线响应标的与请求不一致"));
    }
    data["klines"]
        .as_array()
        .filter(|rows| rows.len() <= 1000)
        .map(Vec::as_slice)
        .ok_or_else(malformed)
}

pub(super) fn candle(target: &Target<'_>, row: &Value) -> Option<Candle> {
    let mut fields = row.as_str()?.split(',');
    let label = fields.next()?;
    let open: f64 = fields.next()?.parse().ok()?;
    let close: f64 = fields.next()?.parse().ok()?;
    let mut high: f64 = fields.next()?.parse().ok()?;
    let mut low: f64 = fields.next()?.parse().ok()?;
    let quantity = fields.next()?;
    let _turnover = fields.next()?;
    if fields.next().is_some()
        || !low.is_finite()
        || !high.is_finite()
        || low <= 0.0
        || close < low
        || close > high
    {
        return None;
    }
    let open_time = if target.period >= DAY {
        // Daily and weekly labels are US session dates. The weekly label is
        // the last reported trading date, which can precede Friday.
        let date = NaiveDate::parse_from_str(label, "%Y-%m-%d").ok()?;
        target.bucket(date.and_hms_opt(0, 0, 0)?.and_utc().timestamp_millis())
    } else {
        // Minute labels are closing times in UTC+08, including the part
        // of each US session that crosses midnight in China.
        let end = NaiveDateTime::parse_from_str(label, "%Y-%m-%d %H:%M").ok()?;
        let time = end.and_utc().timestamp_millis() - 8 * 60 * MINUTE - target.period;
        let local = DateTime::from_timestamp_millis(time)?.with_timezone(&New_York);
        if target.product == "DJIA-INDEX" && (local.hour(), local.minute()) == (9, 30) {
            // The first index range can exclude the official opening print.
            // Include only that reported value, never an inferred price.
            high = high.max(open);
            low = low.min(open);
        }
        time
    };
    let candle = Candle {
        open_time,
        open,
        close,
        high,
        low,
        // Index component turnover is not a traded quantity of the index.
        volume: if target.product == "DIA-ETF" && !matches!(quantity, "-" | "") {
            Some(quantity.parse().ok()?)
        } else {
            None
        },
    };
    (open_time > 0 && open_time == target.bucket(open_time) && candle.valid_prices())
        .then_some(candle)
}

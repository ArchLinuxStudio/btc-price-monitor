//! Exchange response validation. A malformed page never advances the cursor.
use super::request::Window;
use super::{Candle, HistoryError, Page, Source, Target, DAY, SNAPSHOT, WEEK};
use serde_json::Value;

fn number(value: &Value) -> Option<f64> {
    let number = match value {
        Value::Number(n) => n.as_f64()?,
        Value::String(s) => s.trim().parse().ok()?,
        _ => return None,
    };
    number.is_finite().then_some(number)
}

pub(super) fn open_time(value: &Value, scale: f64) -> Option<i64> {
    let time = (number(value)? * scale).trunc();
    (1.0..=9_007_199_254_740_991.0)
        .contains(&time)
        .then_some(time as i64)
}

fn digits(value: &str) -> bool {
    !value.is_empty() && value.bytes().all(|b| b.is_ascii_digit())
}

fn decimal(value: &str) -> bool {
    match value.split_once('.') {
        None => digits(value),
        Some((whole, fraction)) => digits(whole) && digits(fraction),
    }
}

fn volume(target: &Target<'_>, row: &Value) -> Option<f64> {
    let quantity = match target.source {
        Source::Bitget => return None,
        Source::Gate => &row["v"],
        _ if target.okx_swap() => {
            // OKX vol is a contract count. Use volCcy for the underlying quantity.
            // The chart sums daily quantities because historical weekly totals can be wrong.
            if target.period == WEEK {
                return None;
            }
            &row[6]
        }
        _ => &row[5],
    };
    number(quantity).filter(|v| *v >= 0.0)
}

fn read_row(source: Source, row: &Value, volume: Option<f64>, reference: bool) -> Option<Candle> {
    let (time, scale, prices) = match source {
        Source::Gate => (
            &row["t"],
            1_000.0,
            [&row["o"], &row["h"], &row["l"], &row["c"]],
        ),
        Source::Coinbase => (&row[0], 1_000.0, [&row[3], &row[2], &row[1], &row[4]]),
        _ => {
            let values = row.as_array()?;
            let valid = match source {
                Source::Bitget => {
                    values.len() == 5
                        && digits(values[0].as_str()?)
                        && values[1..].iter().all(|v| v.as_str().is_some_and(decimal))
                }
                // All three quantity fields must be empty for a closed reference
                // bar. A traded bar reporting zero is still a different schema.
                Source::Okx if reference => {
                    values.len() == 9
                        && digits(values[0].as_str()?)
                        && values[1..5].iter().all(Value::is_string)
                        && values[5..8].iter().all(|value| value == "")
                        && values[8] == "1"
                }
                Source::Okx => {
                    values.len() == 9
                        && digits(values[0].as_str()?)
                        && values[1..8]
                            .iter()
                            .all(|v| v.is_string() && number(v).is_some_and(|n| n >= 0.0))
                        && matches!(values[8].as_str(), Some("0" | "1"))
                }
                _ => true,
            };
            if !valid {
                return None;
            }
            (&row[0], 1.0, [&row[1], &row[2], &row[3], &row[4]])
        }
    };
    let candle = Candle {
        open_time: open_time(time, scale)?,
        open: number(prices[0])?,
        high: number(prices[1])?,
        low: number(prices[2])?,
        close: number(prices[3])?,
        volume,
    };
    candle.valid_prices().then_some(candle)
}

fn rows<'a>(source: Source, symbol: &str, payload: &'a Value) -> Result<&'a [Value], HistoryError> {
    let malformed = || HistoryError::malformed("K 线响应格式无效");
    let data = match source {
        Source::Coinbase | Source::Gate => payload,
        _ if !payload.is_object() => return Err(malformed()),
        Source::Eastmoney => return super::eastmoney::rows(symbol, payload),
        Source::Bybit => {
            if payload["retCode"] != 0 {
                return Err(HistoryError::new("provider", "Bybit 拒绝了 K 线请求"));
            }
            let result = &payload["result"];
            if result.get("symbol").is_some_and(|s| s != symbol) {
                return Err(HistoryError::malformed("Bybit K 线响应标的与请求不一致"));
            }
            &result["list"]
        }
        Source::Okx => match payload["code"].as_str() {
            Some("50011" | "50040") => {
                return Err(HistoryError::http(429, "OKX K 线请求过于频繁，请稍后重试"));
            }
            Some("0") => &payload["data"],
            _ => return Err(HistoryError::new("provider", "OKX 拒绝了 K 线请求")),
        },
        Source::Bitget => match payload["code"].as_str() {
            Some("429" | "25004") => {
                return Err(HistoryError::http(
                    429,
                    "Bitget K 线请求过于频繁，请稍后重试",
                ));
            }
            Some("00000") => &payload["data"],
            _ => return Err(HistoryError::new("provider", "Bitget 拒绝了 K 线请求")),
        },
    };
    let rows = data.as_array().ok_or_else(malformed)?;
    if source == Source::Bitget && rows.len() > 100 {
        return Err(malformed());
    }
    Ok(rows)
}

// Validate the entire Bitget response before accepting even the first daily
// candle. A malformed adjacent row makes that UTC-open request retryable.
pub(super) fn bitget_open(payload: &Value, day_start: i64) -> Option<f64> {
    let mut price = None;
    for row in rows(Source::Bitget, "", payload).ok()? {
        let candle = read_row(Source::Bitget, row, None, false)?;
        if candle.open_time % DAY != 0 {
            return None;
        }
        if candle.open_time == day_start && price.is_none() {
            price = Some(candle.open);
        }
    }
    price
}

fn aggregate(target: &Target<'_>, rows: Vec<Candle>) -> Vec<Candle> {
    let mut candles: Vec<Candle> = Vec::new();
    for mut row in rows {
        row.open_time = target.bucket(row.open_time);
        if let Some(last) = candles.last_mut().filter(|c| c.open_time == row.open_time) {
            last.high = last.high.max(row.high);
            last.low = last.low.min(row.low);
            last.close = row.close;
            last.volume = last
                .volume
                .zip(row.volume)
                .map(|(a, b)| a + b)
                .filter(|n| n.is_finite());
        } else {
            candles.push(row);
        }
    }
    candles
}

pub(super) fn page(
    target: &Target<'_>,
    window: &Window,
    payload: &Value,
) -> Result<Page, HistoryError> {
    let raw = rows(target.source, target.symbol, payload)?;
    let end_only = target.end_only();
    let mut candles = Vec::with_capacity(window.limit);
    let invalid = || {
        HistoryError::malformed(if window.recent {
            "最新 K 线包含无效数据，请重试"
        } else {
            "K 线历史包含无效数据，请重试"
        })
    };
    for row in raw {
        let candle = if target.source == Source::Eastmoney {
            super::eastmoney::candle(target, row)
        } else {
            let quantity = if window.reference {
                None
            } else {
                volume(target, row)
            };
            read_row(target.source, row, quantity, window.reference)
        }
        .ok_or_else(invalid)?;
        if target.source == Source::Bitget && candle.open_time % target.period != 0 {
            return Err(invalid());
        }
        if candle.open_time <= window.end && (end_only || candle.open_time >= window.start) {
            candles.push(candle);
        }
    }
    // Stable sort keeps the first reported row at a duplicate timestamp.
    candles.sort_by_key(|c| c.open_time);
    candles.dedup_by_key(|c| c.open_time);
    if candles.len() > window.limit {
        candles.drain(..candles.len() - window.limit);
    }
    if window.native_period < target.period {
        if candles
            .iter()
            .any(|c| c.open_time % window.native_period != 0)
        {
            return Err(HistoryError::malformed("聚合 K 线的原始数据无效"));
        }
        candles = aggregate(target, candles);
    } else if target.period == WEEK
        && candles
            .iter()
            .any(|c| c.open_time != target.bucket(c.open_time))
    {
        return Err(HistoryError::malformed("交易所周 K 线未按 UTC 周一开盘"));
    }
    let mut page = Page {
        candles,
        next_before: window.start,
        capacity: (window.capacity != SNAPSHOT).then_some(window.capacity),
        history_complete: None,
    };
    if end_only {
        if target.source == Source::Eastmoney && target.period < DAY && page.candles.is_empty() {
            // Intraday data has a rolling retention limit, and the 1m
            // endpoint ignores the date. Neither proves the listing origin.
            page.next_before = 0;
            page.history_complete = Some(false);
        } else if raw.is_empty() {
            page.next_before = 0;
            page.capacity = None;
            page.history_complete = Some(!window.recent);
        } else {
            page.next_before = page
                .candles
                .first()
                .ok_or_else(|| HistoryError::malformed("K 线响应没有请求边界内的数据"))?
                .open_time;
        }
    }
    Ok(page)
}

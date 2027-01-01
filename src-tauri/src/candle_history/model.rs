//! Cache entries cover [next_before, before). Missing sessions are allowed, open bars are not.

use serde::{Deserialize, Serialize};

const MINUTE: i64 = 60_000;
const DAY: i64 = 1_440 * MINUTE;
const WEEK: i64 = 7 * DAY;
const MAX_TIMESTAMP: i64 = 8_640_000_000_000_000;
const MAX_PAGE_ROWS: usize = 1_000;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Range {
    pub(super) series: String,
    pub(super) before: i64,
    pub(super) next_before: i64,
    pub(super) saved_at: i64,
    pub(super) candles: Vec<Candle>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(crate) struct Candle {
    pub(crate) open_time: i64,
    pub(crate) open: f64,
    pub(crate) high: f64,
    pub(crate) low: f64,
    pub(crate) close: f64,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub(crate) volume: Option<f64>,
}

impl Candle {
    pub(crate) fn valid_prices(&self) -> bool {
        [self.open, self.high, self.low, self.close]
            .iter()
            .all(|price| price.is_finite() && *price > 0.0)
            && self.low <= self.open.min(self.close)
            && self.high >= self.open.max(self.close)
            && self.volume.is_none_or(|v| v.is_finite() && v >= 0.0)
    }
}

fn alnum(c: u8) -> bool {
    c.is_ascii_uppercase() || c.is_ascii_digit()
}

pub(crate) fn valid_ticker(ticker: &str, coinbase: bool) -> bool {
    let limit = if coinbase { 64 } else { 40 };
    ticker.len() <= limit
        && ticker.bytes().next().is_some_and(alnum)
        && ticker
            .bytes()
            .all(|c| alnum(c) || c == b'.' || (coinbase && matches!(c, b'_' | b'-')))
}

fn valid_forex(symbol: &str, product: &str) -> bool {
    // Match the supported fiat pairs in product-model.ts, excluding the other CFD classes.
    const CURRENCIES: &[&str] = &[
        "AUD", "BRL", "CAD", "CHF", "CLP", "CNH", "COP", "CZK", "DKK", "EUR", "GBP", "HUF", "IDR",
        "ILS", "INR", "JPY", "KRW", "MXN", "NOK", "NZD", "PLN", "SEK", "SGD", "THB", "TRY", "TWD",
        "USD", "ZAR",
    ];
    product
        .strip_suffix("-CFD")
        .and_then(|pair| pair.split_once('-'))
        .is_some_and(|(base, quote)| {
            base != quote
                && CURRENCIES.contains(&base)
                && CURRENCIES.contains(&quote)
                && symbol.strip_prefix(base) == Some(quote)
        })
}

fn valid_okx(symbol: &str, product: &str) -> bool {
    if let Some(ticker) = symbol.strip_suffix("-USDT-SWAP") {
        return valid_ticker(ticker, false)
            && matches!(
                product.strip_prefix(ticker),
                Some(
                    "-USDT-PERP"
                        | "-USDT-CRYPTO-PERP"
                        | "-USDT-COMMODITY-PERP"
                        | "-USDT-FOREX-PERP"
                        | "-USDT-BOND-PERP"
                )
            );
    }
    symbol == product
        && symbol
            .strip_suffix("-USDT")
            .is_some_and(|ticker| valid_ticker(ticker, false))
}

pub(crate) fn valid_instrument(source: &str, symbol: &str, product: &str) -> bool {
    match source {
        "coinbase" => {
            symbol == product
                && symbol
                    .strip_suffix("-USD")
                    .is_some_and(|ticker| valid_ticker(ticker, true))
        }
        "bybit" => {
            // The catalog assigns the contract symbol separately from underlyingTicker.
            product
                .strip_suffix("-USDT-PERP")
                .is_some_and(|ticker| valid_ticker(ticker, false))
                && symbol
                    .strip_suffix("USDT")
                    .is_some_and(|base| (2..=80).contains(&base.len()) && base.bytes().all(alnum))
        }
        "gate" => product.strip_suffix("-USDT-PERP").is_some_and(|ticker| {
            (1..=40).contains(&ticker.len())
                && ticker.bytes().all(alnum)
                && symbol.strip_suffix("_USDT") == Some(ticker)
        }),
        "okx" => valid_okx(symbol, product),
        "bitget" => valid_forex(symbol, product),
        "eastmoney" => matches!(
            (symbol, product),
            ("100.DJIA", "DJIA-INDEX") | ("107.DIA", "DIA-ETF")
        ),
        _ => false,
    }
}

pub(crate) fn series_period(series: &str) -> Option<i64> {
    // IndexedDB keys use JSON.stringify([source, symbol, product.id, interval]).
    // Keep one spelling per key. The longest supported identifiers fit in 192 bytes.
    if series.len() > 192 || series.bytes().any(|b| b.is_ascii_whitespace()) {
        return None;
    }
    let [source, symbol, product, interval]: [&str; 4] = serde_json::from_str(series).ok()?;
    if !valid_instrument(source, symbol, product) {
        return None;
    }
    // Display intervals include Coinbase's aggregates. Use the output bar duration.
    let minutes = match interval {
        "1m" => 1,
        "3m" if matches!(source, "bybit" | "okx") => 3,
        "5m" if source != "bitget" => 5,
        "15m" => 15,
        "30m" if source != "bitget" => 30,
        "1h" if source != "eastmoney" => 60,
        "2h" if matches!(source, "bybit" | "okx") => 120,
        "4h" if source != "eastmoney" => 240,
        "6h" if matches!(source, "coinbase" | "bybit" | "okx") => 360,
        "8h" if source == "gate" => 480,
        "12h" if matches!(source, "bybit" | "okx") => 720,
        "1d" => 1_440,
        "1w" if source != "bitget" => return Some(WEEK),
        _ => return None,
    };
    Some(minutes * MINUTE)
}

fn aligned(timestamp: i64, period: i64) -> bool {
    // The first Monday after the Unix epoch was 1970-01-05 at 00:00 UTC.
    let origin = if period == WEEK { 4 * DAY } else { 0 };
    timestamp % period == origin
}

fn query_period(series: &str, before: i64, now: i64) -> Option<i64> {
    if before <= 0 || before > now.min(MAX_TIMESTAMP) {
        return None;
    }
    let period = series_period(series)?;
    aligned(before, period).then_some(period)
}

pub(super) fn valid_query(series: &str, before: i64, now: i64) -> bool {
    query_period(series, before, now).is_some()
}

pub(super) fn valid_range(range: &Range, now: i64) -> bool {
    let Some(period) = query_period(&range.series, range.before, now) else {
        return false;
    };
    if range.saved_at <= 0
        || range.saved_at > now.min(MAX_TIMESTAMP)
        || !(1..=MAX_PAGE_ROWS).contains(&range.candles.len())
        || range.candles[0].open_time != range.next_before
    {
        return false;
    }
    let mut previous = 0;
    for candle in &range.candles {
        if candle.open_time <= previous
            || candle.open_time >= range.before
            || !aligned(candle.open_time, period)
            || !candle.valid_prices()
        {
            return false;
        }
        previous = candle.open_time;
    }
    true
}

#[cfg(test)]
mod tests {
    use super::*;

    const END: i64 = 20_000 * DAY;
    const NOW: i64 = END + 42;
    const HOURLY: &str = r#"["coinbase","BTC-USD","BTC-USD","1h"]"#;

    fn row(open_time: i64) -> Candle {
        Candle {
            open_time,
            open: 10.0,
            high: 12.0,
            low: 9.0,
            close: 11.0,
            volume: Some(0.0),
        }
    }

    fn page() -> Range {
        Range {
            series: HOURLY.to_owned(),
            before: END,
            next_before: END - DAY,
            saved_at: NOW,
            candles: vec![row(END - DAY), row(END - 60 * MINUTE)],
        }
    }

    #[test]
    fn supported_periods_match_each_history_source() {
        let markets = [
            (
                "coinbase",
                "X_Y-Z.2-USD",
                "X_Y-Z.2-USD",
                "1m 5m 15m 30m 1h 4h 6h 1d 1w",
            ),
            (
                "bybit",
                "BRKBSTOCKUSDT",
                "BRK.B-USDT-PERP",
                "1m 3m 5m 15m 30m 1h 2h 4h 6h 12h 1d 1w",
            ),
            (
                "gate",
                "MU_USDT",
                "MU-USDT-PERP",
                "1m 5m 15m 30m 1h 4h 8h 1d 1w",
            ),
            (
                "okx",
                "BTC-USDT",
                "BTC-USDT",
                "1m 3m 5m 15m 30m 1h 2h 4h 6h 12h 1d 1w",
            ),
            ("bitget", "USDCNH", "USD-CNH-CFD", "1m 15m 1h 4h 1d"),
            ("eastmoney", "100.DJIA", "DJIA-INDEX", "1m 5m 15m 30m 1d 1w"),
            ("eastmoney", "107.DIA", "DIA-ETF", "1m 5m 15m 30m 1d 1w"),
        ];
        let monday = 4 * DAY + 2_000 * WEEK;
        for (source, symbol, product, supported) in markets {
            for interval in "1m 3m 5m 15m 30m 1h 2h 4h 6h 8h 12h 1d 1w".split_whitespace() {
                let key = serde_json::to_string(&[source, symbol, product, interval]).unwrap();
                assert_eq!(
                    valid_query(&key, monday, NOW),
                    supported.split_whitespace().any(|s| s == interval),
                    "{key}"
                );
            }
        }
    }

    #[test]
    fn accepts_exact_legacy_and_class_specific_perpetual_keys() {
        for key in [
            r#"["bybit","MUUSDT","MU-USDT-PERP","1h"]"#,
            r#"["okx","AMD-USDT-SWAP","AMD-USDT-PERP","1h"]"#,
            r#"["okx","BTC-USDT-SWAP","BTC-USDT-CRYPTO-PERP","1h"]"#,
            r#"["okx","XAU-USDT-SWAP","XAU-USDT-COMMODITY-PERP","1h"]"#,
            r#"["okx","EURUSD-USDT-SWAP","EURUSD-USDT-FOREX-PERP","1h"]"#,
            r#"["okx","US10Y-USDT-SWAP","US10Y-USDT-BOND-PERP","1h"]"#,
        ] {
            assert!(valid_query(key, END, NOW), "{key}");
        }
    }

    #[test]
    fn rejects_invalid_or_ambiguous_series_keys() {
        for bad in [
            "invalid",
            r#"["coinbase","BTC-USD","BTC-USD"]"#,
            r#"["coinbase", "BTC-USD","BTC-USD","1h"]"#,
            r#"["coinbase","BTC-USD","BTC-USD","1h",1]"#,
            r#"["coinbase","BTC-USD","BTC-USD","1H"]"#,
            r#"["kraken","BTC/USD","BTC-USD","1h"]"#,
            r#"["coinbase","ETH-USD","BTC-USD","1h"]"#,
            r#"["coinbase","BTC-USDT","BTC-USDT","1h"]"#,
            r#"["bybit","../MUUSDT","MU-USDT-PERP","1h"]"#,
            r#"["gate","TSLA_USDT","MU-USDT-PERP","1h"]"#,
            r#"["okx","BTC-USDT","BTC-USDT-CRYPTO-PERP","1h"]"#,
            r#"["okx","BTC-USDT-SWAP","ETH-USDT-CRYPTO-PERP","1h"]"#,
            r#"["bitget","EURUSD","USD-EUR-CFD","1h"]"#,
            r#"["bitget","USDUSD","USD-USD-CFD","1h"]"#,
            r#"["bitget","XAUUSD","XAU-USD-CFD","1h"]"#,
        ] {
            assert!(!valid_query(bad, END, NOW), "{bad}");
        }
    }

    #[test]
    fn checks_monday_boundaries_and_only_closed_bars() {
        let mut range = page();
        range.series = r#"["gate","MU_USDT","MU-USDT-PERP","1w"]"#.into();
        range.before = 4 * DAY + 2_000 * WEEK;
        range.next_before = range.before - WEEK;
        range.candles = vec![row(range.next_before)];
        assert!(valid_range(&range, NOW));
        assert!(!valid_query(&range.series, range.before - DAY, NOW));
        assert!(!valid_query(&range.series, range.before, range.before - 1));
        range.next_before -= DAY;
        range.candles[0].open_time = range.next_before;
        assert!(!valid_range(&range, NOW));
        for time in [i64::MIN, 0, END - 1, END + 60 * MINUTE, i64::MAX] {
            assert!(!valid_query(HOURLY, time, NOW));
        }
    }

    #[test]
    fn validates_range_cursors_and_order_without_filling_session_gaps() {
        let mut range = page();
        assert!(valid_range(&range, NOW));
        assert!(!valid_range(&range, NOW - 1));
        range.saved_at = 0;
        assert!(!valid_range(&range, NOW));
        range.saved_at = NOW;
        range.next_before -= DAY;
        assert!(!valid_range(&range, NOW));
        range.next_before += DAY;
        for time in [END - 2 * DAY, END - DAY, END - 1, END, i64::MAX] {
            range.candles[1].open_time = time;
            assert!(!valid_range(&range, NOW));
        }
        range.candles.clear();
        assert!(!valid_range(&range, NOW));
    }

    #[test]
    fn page_size_applies_to_each_batch() {
        let mut range = page();
        range.candles = (1..=1_000).rev().map(|i| row(END - i * DAY)).collect();
        range.next_before = range.candles[0].open_time;
        assert!(valid_range(&range, NOW));
        range.next_before -= DAY;
        range.candles.insert(0, row(range.next_before));
        assert!(!valid_range(&range, NOW));
    }

    #[test]
    fn rejects_invalid_prices_and_volume() {
        for bad in [0.0, -1.0, f64::NAN, f64::INFINITY] {
            let mut range = page();
            range.candles[0].low = bad;
            assert!(!valid_range(&range, NOW));
            range.candles[0] = row(range.next_before);
            range.candles[0].high = bad;
            assert!(!valid_range(&range, NOW));
        }
        let mut range = page();
        range.candles[1].open = 8.0;
        assert!(!valid_range(&range, NOW));
        range.candles[1].open = 10.0;
        range.candles[1].close = 13.0;
        assert!(!valid_range(&range, NOW));
        range.candles[1].close = 11.0;
        for bad in [-1.0, f64::INFINITY, f64::NAN] {
            range.candles[1].volume = Some(bad);
            assert!(!valid_range(&range, NOW));
        }
    }

    #[test]
    fn round_trips_webview_fields_and_omits_missing_volume() {
        let mut range = page();
        range.series = r#"["bitget","EURUSD","EUR-USD-CFD","1h"]"#.into();
        for candle in &mut range.candles {
            candle.volume = None;
        }
        assert!(valid_range(&range, NOW));
        let json = serde_json::to_value(&range).unwrap();
        assert_eq!(json["savedAt"], NOW);
        assert_eq!(json["nextBefore"], END - DAY);
        assert_eq!(json["candles"][0]["openTime"], END - DAY);
        assert!(json["candles"][0].get("volume").is_none());
        assert_eq!(serde_json::from_value::<Range>(json).unwrap(), range);
    }
}

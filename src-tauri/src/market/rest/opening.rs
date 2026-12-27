use super::{
    endpoint, positive, timestamp, HashMap, Product, Url, Value, BITGET, BITSTAMP, BYBIT, COINBASE,
    GATE, KRAKEN, OKX,
};
use chrono::{DateTime, SecondsFormat};

pub(super) fn kraken_url(products: &[Product]) -> Option<Url> {
    let pairs = products
        .iter()
        .filter_map(|p| p.instrument("kraken"))
        .collect::<Vec<_>>()
        .join(",");
    if pairs.is_empty() {
        return None;
    }
    endpoint(KRAKEN, &[], &[("pair", &pairs), ("assetVersion", "1")])
}

pub(super) fn kraken_opens(products: &[Product], body: &Value) -> HashMap<String, f64> {
    let mut opens = HashMap::new();
    if !body["error"].as_array().is_some_and(Vec::is_empty) {
        return opens;
    }
    // assetVersion=1 returns the requested pair names. Never infer a mapping
    // from a substring such as "BTC" in an unrelated instrument.
    if let Some(rows) = body["result"].as_object() {
        for product in products {
            let Some(pair) = product.instrument("kraken") else {
                continue;
            };
            let price = rows
                .iter()
                .find(|(key, _)| key.eq_ignore_ascii_case(pair))
                .and_then(|(_, row)| positive(&row["o"]));
            if let Some(price) = price {
                opens.insert(product.id.clone(), price);
            }
        }
    }
    opens
}

/// A single UTC day and common request cutoff for the entire selected batch.
#[derive(Clone, Copy)]
pub(super) struct Window {
    start: i64,
    end: i64,
}

fn iso(ms: i64) -> Option<String> {
    Some(DateTime::from_timestamp_millis(ms)?.to_rfc3339_opts(SecondsFormat::Millis, true))
}

impl Window {
    pub(super) fn new(day_start: i64, now: i64) -> Self {
        Self {
            start: day_start,
            end: now.clamp(day_start + 1000, day_start + 86_400_000 - 1),
        }
    }

    pub(super) fn url(&self, source: &str, symbol: &str) -> Option<Url> {
        let start_sec = self.start / 1000;
        let end_sec = self.end / 1000;
        match source {
            "coinbase" => endpoint(
                COINBASE,
                &[symbol, "candles"],
                &[
                    ("granularity", "3600"),
                    ("start", &iso(self.start)?),
                    ("end", &iso(self.end)?),
                ],
            ),
            "bitstamp" => endpoint(
                BITSTAMP,
                &["ohlc", symbol, ""],
                &[
                    ("step", "3600"),
                    ("limit", "24"),
                    ("start", &start_sec.to_string()),
                    ("end", &end_sec.to_string()),
                ],
            ),
            "bybit" => endpoint(
                BYBIT,
                &["kline"],
                &[
                    ("category", "linear"),
                    ("symbol", symbol),
                    ("interval", "D"),
                    ("start", &self.start.to_string()),
                    ("end", &self.end.to_string()),
                    ("limit", "2"),
                ],
            ),
            "gate" => endpoint(
                GATE,
                &["candlesticks"],
                &[
                    ("contract", symbol),
                    ("interval", "1d"),
                    ("from", &start_sec.to_string()),
                    ("to", &end_sec.to_string()),
                ],
            ),
            "okx" => endpoint(
                OKX,
                &["candles"],
                &[("instId", symbol), ("bar", "1Dutc"), ("limit", "2")],
            ),
            "bitget" => endpoint(
                BITGET,
                &["history-candlestick"],
                &[
                    ("symbol", symbol),
                    ("interval", "1d"),
                    ("side", "buy"),
                    ("limit", "2"),
                ],
            ),
            _ => None,
        }
    }

    pub(super) fn parse(&self, source: &str, symbol: &str, body: &Value) -> Option<f64> {
        match source {
            "coinbase" => {
                self.earliest(body, |row| Some((timestamp(&row[0])?, positive(&row[3])?)))
            }
            "bitstamp" => self.earliest(&body["data"]["ohlc"], |row| {
                positive(&row["volume"])?;
                Some((timestamp(&row["timestamp"])?, positive(&row["open"])?))
            }),
            "bybit" if body["retCode"] == 0 => {
                let result = &body["result"];
                if result["symbol"].as_str().is_some_and(|s| s != symbol) {
                    return None;
                }
                result["list"]
                    .as_array()?
                    .iter()
                    .find_map(|row| daily(&row[0], &row[1], self.start))
            }
            "gate" => body
                .as_array()?
                .iter()
                .find_map(|row| daily(&row["t"], &row["o"], self.start / 1000)),
            "okx" if body["code"] == "0" => body["data"].as_array()?.iter().find_map(|row| {
                if row.as_array()?.len() != 9 || !matches!(row[8].as_str(), Some("0" | "1")) {
                    return None;
                }
                daily(&row[0], &row[1], self.start)
            }),
            "bitget" => super::super::history::bitget_open(body, self.start),
            _ => None,
        }
    }

    // Coinbase omits empty hours. Bitstamp emits zero-volume fill candles.
    fn earliest(
        &self,
        rows: &Value,
        extract: impl Fn(&Value) -> Option<(i64, f64)>,
    ) -> Option<f64> {
        let seconds = self.start / 1000..(self.end + 1) / 1000;
        rows.as_array()?
            .iter()
            .filter_map(extract)
            .filter(|(at, _)| seconds.contains(at))
            .min_by_key(|(at, _)| *at)
            .map(|(_, price)| price)
    }
}

fn daily(time: &Value, open: &Value, expected: i64) -> Option<f64> {
    if timestamp(time)? != expected {
        return None;
    }
    positive(open)
}

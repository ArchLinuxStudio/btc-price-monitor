//! Page boundaries, provider-specific history endpoints and proof of origin.
use super::super::rest::{read_json, BITGET, BYBIT, COINBASE, GATE, OKX};
use super::{HistoryError, Source, Target, DAY, SNAPSHOT};
use chrono::{DateTime, SecondsFormat};
use reqwest::{Client, Url};
use serde_json::Value;
use std::time::Duration;

// The OKX web chart serves pre-listing prices separately from the V5 trade API.
const OKX_REFERENCE: &str = "https://www.okx.com/priapi/v5/market/tradfi-combined-history-candles";

#[derive(Debug)]
pub(super) struct Window {
    pub(super) start: i64,
    pub(super) end: i64,
    pub(super) native_period: i64,
    pub(super) limit: usize,
    pub(super) capacity: usize,
    pub(super) recent: bool,
    pub(super) reference: bool,
}

impl Window {
    pub(super) fn new(
        target: &Target<'_>,
        before: Option<i64>,
        now: i64,
        recent: bool,
    ) -> Result<Self, HistoryError> {
        let limit = match target.source {
            Source::Bitget if target.interval == "1d" => 90,
            Source::Bitget => 100,
            // Eastmoney returns the latest regular session for 1m, regardless
            // of the requested count. Keep it intact for historical viewing.
            Source::Eastmoney if target.interval == "1m" && !recent => 390,
            Source::Eastmoney => SNAPSHOT,
            // A live swap refresh needs only one companion daily snapshot.
            _ if recent && target.okx_swap() && target.interval == "1w" => SNAPSHOT / 7,
            _ if before.is_none() => SNAPSHOT,
            Source::Coinbase | Source::Okx => 300,
            Source::Gate | Source::Bybit => 1_000,
        };
        let native_period = match (target.source, target.interval) {
            (Source::Coinbase, "30m") => 900_000,
            (Source::Coinbase, "4h") => 3_600_000,
            (Source::Coinbase, "1w") => DAY,
            _ => target.period,
        };
        let capacity = limit / (target.period / native_period) as usize;
        let invalid = || HistoryError::new("invalid-time", "K 线请求时间超出支持范围");
        let cursor = before.unwrap_or(now);
        if !(1..=8_640_000_000_000_000).contains(&cursor) {
            return Err(invalid());
        }
        // Older Coinbase aggregates must never split an output candle.
        let end = match before {
            None => cursor,
            Some(_) if native_period < target.period => target.bucket(cursor) - 1,
            Some(_) => cursor - 1,
        };
        let start = target.bucket(end) - (capacity as i64 - 1) * target.period;
        if end < 0 || (before.is_none() && start <= 0) {
            return Err(invalid());
        }
        Ok(Self {
            start: start.max(0),
            end,
            native_period,
            limit,
            capacity,
            recent,
            reference: false,
        })
    }

    pub(super) fn reference(
        target: &Target<'_>,
        before: Option<i64>,
        now: i64,
    ) -> Result<Self, HistoryError> {
        if !target.okx_tradfi() {
            return Err(HistoryError::new(
                "invalid-product",
                "仅 OKX 传统金融永续合约支持历史补全",
            ));
        }
        if before.is_none_or(|cursor| cursor > now) {
            return Err(HistoryError::new(
                "invalid-time",
                "历史补全需要有效的分页时间",
            ));
        }
        let mut window = Self::new(target, before, now, false)?;
        window.reference = true;
        Ok(window)
    }

    pub(super) fn url(&self, target: &Target<'_>) -> Result<Url, HistoryError> {
        let symbol = target.symbol;
        let interval = target.interval;
        let limit = self.limit;
        let end = self.end;
        let exclusive = end + 1;
        match target.source {
            Source::Eastmoney => super::eastmoney::url(target, self),
            Source::Coinbase => {
                let mut url = parse_url(format!("{COINBASE}/{symbol}/candles"))?;
                url.query_pairs_mut()
                    .append_pair("granularity", &(self.native_period / 1000).to_string())
                    .append_pair("start", &iso(self.start)?)
                    .append_pair("end", &iso(end)?);
                Ok(url)
            }
            Source::Bybit => {
                let interval = match interval {
                    "1d" => "D".to_owned(),
                    "1w" => "W".to_owned(),
                    _ => (target.period / 60_000).to_string(),
                };
                parse_url(format!(
                    "{BYBIT}/kline?category=linear&symbol={symbol}&interval={interval}&end={end}&limit={limit}"
                ))
            }
            Source::Gate => parse_url(format!(
                "{GATE}/candlesticks?contract={symbol}&interval={interval}&from={}&to={}",
                self.start / 1_000, end / 1_000
            )),
            Source::Okx => {
                let path = if self.recent { "candles" } else { "history-candles" };
                let bar = match interval {
                    "1h" => "1H",
                    "2h" => "2H",
                    "4h" => "4H",
                    "6h" => "6Hutc",
                    "12h" => "12Hutc",
                    "1d" => "1Dutc",
                    "1w" => "1Wutc",
                    _ => interval,
                };
                if self.reference {
                    return parse_url(format!(
                        "{OKX_REFERENCE}?instId={symbol}&after={exclusive}&bar={bar}&limit={limit}&adjust=forward"
                    ));
                }
                parse_url(format!(
                    "{OKX}/{path}?instId={symbol}&bar={bar}&after={exclusive}&limit={limit}"
                ))
            }
            Source::Bitget => parse_url(format!(
                "{BITGET}/history-candlestick?symbol={symbol}&interval={interval}&side=buy&limit={limit}&endTime={exclusive}"
            )),
        }
    }
}

fn iso(time: i64) -> Result<String, HistoryError> {
    DateTime::from_timestamp_millis(time)
        .map(|date| date.to_rfc3339_opts(SecondsFormat::Millis, true))
        .ok_or_else(|| HistoryError::new("invalid-time", "K 线请求时间超出支持范围"))
}

fn parse_url(url: String) -> Result<Url, HistoryError> {
    Url::parse(&url).map_err(|_| HistoryError::new("invalid-product", "K 线请求标的无效"))
}

fn network(error: reqwest::Error) -> HistoryError {
    if error.is_timeout() {
        HistoryError::new("timeout", "K 线请求超时")
    } else {
        HistoryError::new("network", "无法连接 K 线数据源")
    }
}

pub(super) async fn json(client: &Client, url: Url) -> Result<Value, HistoryError> {
    let response = client
        .get(url)
        .timeout(Duration::from_secs(8))
        .send()
        .await
        .map_err(network)?;
    if !response.status().is_success() {
        let status = response.status().as_u16();
        return Err(HistoryError::http(
            status,
            format!("K 线请求失败 ({status})"),
        ));
    }
    // A page has at most 1,000 normal rows. Bound the response even when the
    // exchange omits Content-Length or a proxy returns an unexpected body.
    read_json(response, 4 * 1024 * 1024)
        .await
        .map_err(network)?
        .ok_or_else(|| HistoryError::malformed("K 线响应不是有效 JSON"))
}

pub(super) fn first_trade(payload: &Value) -> Option<i64> {
    let [trade] = payload.as_array()?.as_slice() else {
        return None;
    };
    let time = trade["time"].as_str()?;
    if trade["trade_id"] != 1 || time.as_bytes().get(10) != Some(&b'T') || !time.ends_with('Z') {
        return None;
    }
    let time = DateTime::parse_from_rfc3339(time).ok()?.timestamp_millis();
    (time > 0).then_some(time)
}

pub(super) fn gate_creation(payload: &Value, symbol: &str) -> Option<i64> {
    if payload["name"] != symbol {
        return None;
    }
    super::payload::open_time(&payload["create_time"], 1_000.0)
}

pub(super) async fn origin(
    client: &Client,
    target: &Target<'_>,
) -> Result<Option<i64>, HistoryError> {
    let symbol = target.symbol;
    match target.source {
        Source::Coinbase => {
            let root = format!("{COINBASE}/{symbol}/trades");
            let payload = json(client, parse_url(format!("{root}?after=2&limit=1"))?).await?;
            let Some(time) = first_trade(&payload) else {
                return Ok(None);
            };
            let previous = json(client, parse_url(format!("{root}?after=1&limit=1"))?).await?;
            Ok(previous
                .as_array()
                .is_some_and(Vec::is_empty)
                .then_some(time))
        }
        Source::Gate => {
            let payload = json(client, parse_url(format!("{GATE}/contracts/{symbol}"))?).await?;
            Ok(gate_creation(&payload, symbol))
        }
        _ => Ok(None),
    }
}

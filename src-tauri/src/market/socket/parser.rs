use super::{super::midnight, config::Config, Event, Quote};
use serde_json::Value;
use std::collections::{HashMap, HashSet};

#[derive(Debug)]
pub(super) struct Rejected;

#[derive(PartialEq)]
enum Channel {
    Trades(String),
    Daily(String),
}

/// Channel IDs and pending acknowledgements are valid for exactly one connection.
pub(super) struct Parser<'a> {
    config: &'a Config,
    pending: HashSet<String>,
    channels: HashMap<i64, Channel>,
}

fn positive(value: &Value) -> Option<f64> {
    let n = value
        .as_f64()
        .or_else(|| value.as_str()?.trim().parse().ok())?;
    (n.is_finite() && n > 0.0).then_some(n)
}

fn millis(value: &Value) -> Option<i64> {
    let n = positive(value)?;
    (n >= 1.0 && n < i64::MAX as f64).then_some(n as i64)
}

fn timestamp(value: &Value, fallback: i64) -> i64 {
    value
        .as_str()
        .and_then(|s| chrono::DateTime::parse_from_rfc3339(s).ok())
        .map_or(fallback, |date| date.timestamp_millis())
}

fn rows(value: &Value) -> &[Value] {
    value.as_array().map_or(&[], Vec::as_slice)
}

impl<'a> Parser<'a> {
    pub fn new(config: &'a Config) -> Self {
        Self {
            config,
            pending: config.acknowledgements(),
            channels: HashMap::new(),
        }
    }

    pub fn awaiting_ack(&self) -> bool {
        !self.pending.is_empty()
    }

    /// Unknown messages and bad ticks are ignored. An explicit rejection is
    /// different: the entire subscription must be established again.
    pub fn parse(&mut self, raw: &[u8], received: i64) -> Result<Option<Event>, Rejected> {
        let Ok(m) = serde_json::from_slice::<Value>(raw) else {
            return Ok(None);
        };
        let quotes = match self.config.source {
            "coinbase" if m["channel"] == "ticker" => {
                let time = timestamp(&m["timestamp"], received);
                rows(&m["events"])
                    .iter()
                    .flat_map(|event| rows(&event["tickers"]))
                    .filter_map(|tick| {
                        self.quote(tick["product_id"].as_str()?, &tick["price"], time, received)
                    })
                    .collect()
            }
            "kraken" if m["channel"] == "ticker" => rows(&m["data"])
                .iter()
                .filter_map(|tick| {
                    self.quote(
                        tick["symbol"].as_str()?,
                        &tick["last"],
                        timestamp(&tick["timestamp"], received),
                        received,
                    )
                })
                .collect(),
            "bitstamp" if m["event"] == "trade" => {
                self.bitstamp(&m, received).into_iter().collect()
            }
            "bybit" => self.bybit(&m, received)?,
            "gate" if m["channel"] == "futures.tickers" => self.gate(&m, received)?,
            "okx" => self.okx(&m, received)?,
            "bitfinex" => return self.bitfinex(&m, received),
            _ => return Ok(None),
        };
        Ok((!quotes.is_empty()).then_some(Event::Quotes(quotes)))
    }

    fn quote(&self, symbol: &str, price: &Value, time: i64, received: i64) -> Option<Quote> {
        let asset = self.config.assets.get(symbol)?;
        Some(self.tick(asset, positive(price)?, time, received))
    }

    fn tick(&self, asset: &str, price: f64, time: i64, received: i64) -> Quote {
        Quote {
            asset: asset.to_owned(),
            price,
            source: self.config.source.into(),
            market_source: self.config.source.into(),
            transport: "ws".into(),
            source_label: self.config.label.into(),
            exchange_at: time,
            received_at: received,
        }
    }

    fn bitstamp(&self, m: &Value, received: i64) -> Option<Quote> {
        let symbol = m["channel"].as_str()?.strip_prefix("live_trades_")?;
        let data = &m["data"];
        let price = match data["price_str"].as_str() {
            None | Some("") => &data["price"],
            _ => &data["price_str"],
        };
        let time = positive(&data["microtimestamp"])
            .map(|n| (n / 1000.0) as i64)
            .or_else(|| positive(&data["timestamp"]).map(|n| (n * 1000.0) as i64))
            .unwrap_or(received);
        self.quote(symbol, price, time, received)
    }

    fn bybit(&mut self, m: &Value, received: i64) -> Result<Vec<Quote>, Rejected> {
        if m["op"] == "subscribe" {
            if m["success"] != true {
                return Err(Rejected);
            }
            self.pending.remove("tickers");
            return Ok(Vec::new());
        }
        let Some(symbol) = m["topic"]
            .as_str()
            .and_then(|topic| topic.strip_prefix("tickers."))
        else {
            return Ok(Vec::new());
        };
        let entries = match &m["data"] {
            Value::Array(array) => array.as_slice(),
            data => std::slice::from_ref(data),
        };
        let time = millis(&m["ts"]).unwrap_or(received);
        Ok(entries
            .iter()
            .filter(|item| item["symbol"] == symbol)
            .filter_map(|item| self.quote(symbol, &item["lastPrice"], time, received))
            .collect())
    }

    fn gate(&mut self, m: &Value, received: i64) -> Result<Vec<Quote>, Rejected> {
        if m["event"] == "subscribe" {
            if !m["error"].is_null() || m["result"]["status"] != "success" {
                return Err(Rejected);
            }
            self.pending.remove("tickers");
        }
        if m["event"] != "update" {
            return Ok(Vec::new());
        }
        let time = millis(&m["time_ms"])
            .or_else(|| positive(&m["time"]).map(|n| (n * 1000.0) as i64))
            .unwrap_or(received);
        Ok(rows(&m["result"])
            .iter()
            .filter_map(|item| {
                self.quote(item["contract"].as_str()?, &item["last"], time, received)
            })
            .collect())
    }

    fn okx(&mut self, m: &Value, received: i64) -> Result<Vec<Quote>, Rejected> {
        if m["event"] == "error" {
            return Err(Rejected);
        }
        let arg = &m["arg"];
        let Some(symbol) = arg["instId"].as_str() else {
            return Ok(Vec::new());
        };
        if arg["channel"] != "tickers" || !self.config.assets.contains_key(symbol) {
            return Ok(Vec::new());
        }
        if m["event"] == "subscribe" {
            self.pending.remove(symbol);
        }
        if !m["event"].is_null() {
            return Ok(Vec::new());
        }
        Ok(rows(&m["data"])
            .iter()
            .filter(|item| item["instId"] == symbol)
            .filter_map(|item| self.quote(symbol, &item["last"], millis(&item["ts"])?, received))
            .collect())
    }

    fn bitfinex(&mut self, m: &Value, received: i64) -> Result<Option<Event>, Rejected> {
        if m["event"] == "error" {
            return Err(Rejected);
        }
        if m["event"] == "subscribed" {
            if let Some((id, key, channel)) = self.binding(m) {
                if self
                    .channels
                    .get(&id)
                    .is_some_and(|previous| previous != &channel)
                {
                    return Err(Rejected);
                }
                if self.pending.remove(&key) {
                    self.channels.insert(id, channel);
                }
            }
            return Ok(None);
        }
        let Some(channel) = m[0].as_i64().and_then(|id| self.channels.get(&id)) else {
            return Ok(None);
        };
        match channel {
            Channel::Daily(asset) => Ok(daily_open(asset, &m[1], received)),
            Channel::Trades(asset) => {
                let trade = if m[1].is_array() {
                    // A snapshot may be newest-first. Its age is the last trade's
                    // age even when we received the snapshot only moments ago.
                    rows(&m[1])
                        .iter()
                        .filter_map(|t| Some((millis(&t[1])?, positive(&t[3])?)))
                        .max_by_key(|(time, _)| *time)
                        .map(|(time, price)| self.tick(asset, price, time, time.min(received)))
                } else if m[1] == "te" || m[1] == "tu" {
                    let t = &m[2];
                    millis(&t[1])
                        .zip(positive(&t[3]))
                        .map(|(time, price)| self.tick(asset, price, time, received))
                } else {
                    None
                };
                Ok(trade.map(|quote| Event::Quotes(vec![quote])))
            }
        }
    }

    fn binding(&self, m: &Value) -> Option<(i64, String, Channel)> {
        let id = m["chanId"].as_i64()?;
        let (key, channel) = match m["channel"].as_str()? {
            "trades" => {
                let symbol = m["symbol"].as_str()?;
                let asset = self.config.assets.get(symbol)?;
                (format!("trades:{symbol}"), Channel::Trades(asset.clone()))
            }
            "candles" => {
                let key = m["key"].as_str()?;
                let asset = self.config.assets.get(key.strip_prefix("trade:1D:")?)?;
                (format!("candles:{key}"), Channel::Daily(asset.clone()))
            }
            _ => return None,
        };
        Some((id, key, channel))
    }
}

fn daily_open(asset: &str, data: &Value, received: i64) -> Option<Event> {
    let candles = if data[0].is_array() {
        rows(data)
    } else {
        std::slice::from_ref(data)
    };
    let day_start = midnight(received);
    candles.iter().find_map(|c| {
        if millis(&c[0])? != day_start {
            return None;
        }
        positive(&c[5])?;
        Some(Event::Open {
            source: "bitfinex",
            asset: asset.to_owned(),
            day_start,
            price: positive(&c[1])?,
        })
    })
}

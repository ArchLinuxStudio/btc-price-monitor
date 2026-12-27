use serde_json::{json, Value};
use std::{
    collections::{hash_map::Entry, HashMap, HashSet},
    time::Duration,
};

/// Only verified wire instruments enter this map. The UI cannot supply an endpoint,
/// a subscription message, or a different product to fall back to on this socket.
pub(super) struct Config {
    pub source: &'static str,
    pub url: &'static str,
    pub label: &'static str,
    pub idle_timeout: Duration,
    pub quote_timeout: Duration,
    pub assets: HashMap<String, String>,
    symbols: Vec<String>,
}

impl Config {
    pub fn new(
        source: &'static str,
        mappings: impl IntoIterator<Item = (String, String)>,
    ) -> Option<Self> {
        let (url, label, idle, quote) = match source {
            "coinbase" => ("wss://advanced-trade-ws.coinbase.com", "Coinbase", 10, 20),
            "kraken" => ("wss://ws.kraken.com/v2", "Kraken", 10, 20),
            "bitstamp" => ("wss://ws.bitstamp.net", "Bitstamp", 30, 30),
            "bitfinex" => ("wss://api-pub.bitfinex.com/ws/2", "Bitfinex", 30, 30),
            "bybit" => (
                "wss://stream.bybit.com/v5/public/linear",
                "Bybit Perp",
                35,
                30,
            ),
            "gate" => ("wss://fx-ws.gateio.ws/v4/ws/usdt", "Gate Perp", 35, 30),
            "okx" => ("wss://ws.okx.com/ws/v5/public", "OKX", 25, 30),
            _ => return None,
        };
        let mut assets = HashMap::new();
        let mut symbols = Vec::new();
        for (symbol, asset) in mappings {
            if let Entry::Vacant(entry) = assets.entry(symbol) {
                symbols.push(entry.key().clone());
                entry.insert(asset);
            }
        }
        (!symbols.is_empty()).then_some(Self {
            source,
            url,
            label,
            idle_timeout: Duration::from_secs(idle),
            quote_timeout: Duration::from_secs(quote),
            assets,
            symbols,
        })
    }

    /// Generate at connection time. In particular Gate requires a fresh timestamp
    /// on each reconnect, even if the instrument set has not changed.
    pub fn subscriptions(&self, now: i64) -> Vec<Value> {
        let symbols = &self.symbols;
        match self.source {
            "coinbase" => vec![
                json!({"type":"subscribe","product_ids":symbols,"channel":"ticker"}),
                json!({"type":"subscribe","channel":"heartbeats"}),
            ],
            "kraken" => vec![json!({
                "method":"subscribe", "req_id":1,
                "params":{"channel":"ticker","symbol":symbols,"event_trigger":"trades","snapshot":true}
            })],
            "bitstamp" => symbols.iter().map(|symbol| json!({
                "event":"bts:subscribe","data":{"channel":format!("live_trades_{symbol}")}
            })).collect(),
            "bitfinex" => symbols.iter().flat_map(|symbol| [
                json!({"event":"subscribe","channel":"trades","symbol":symbol}),
                json!({"event":"subscribe","channel":"candles","key":format!("trade:1D:{symbol}")}),
            ]).collect(),
            "bybit" => {
                let args: Vec<_> = symbols.iter().map(|s| format!("tickers.{s}")).collect();
                vec![json!({"op":"subscribe","args":args})]
            }
            "gate" => vec![json!({
                "time":now/1_000, "channel":"futures.tickers","event":"subscribe","payload":symbols
            })],
            // Restore long lists in batches on a single connection.
            "okx" => symbols.chunks(100).map(|chunk| {
                let args: Vec<_> = chunk.iter().map(|s| json!({"channel":"tickers","instId":s})).collect();
                json!({"op":"subscribe","args":args})
            }).collect(),
            _ => Vec::new(),
        }
    }

    pub fn acknowledgements(&self) -> HashSet<String> {
        match self.source {
            "bitfinex" => self
                .symbols
                .iter()
                .flat_map(|s| [format!("trades:{s}"), format!("candles:trade:1D:{s}")])
                .collect(),
            "okx" => self.symbols.iter().cloned().collect(),
            "bybit" | "gate" => HashSet::from(["tickers".to_owned()]),
            _ => HashSet::new(),
        }
    }

    pub fn ping(&self, now: i64) -> Option<String> {
        match self.source {
            "kraken" => Some(json!({"method":"ping","req_id":now % 2_147_483_647}).to_string()),
            "bybit" => Some(json!({"op":"ping"}).to_string()),
            "okx" => Some("ping".into()),
            _ => None,
        }
    }
}

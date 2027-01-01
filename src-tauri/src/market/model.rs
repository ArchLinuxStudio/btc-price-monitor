use super::MARKETS;
use crate::candle_history::model::valid_instrument;
use serde::Deserialize;
use std::collections::{HashMap, HashSet};

#[derive(Clone, Debug, Deserialize, Default)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Product {
    pub id: String,
    pub symbol: String,
    pub kraken_symbol: Option<String>,
    pub bitstamp_symbol: Option<String>,
    pub bitfinex_symbol: Option<String>,
    pub bybit_symbol: Option<String>,
    pub gate_symbol: Option<String>,
    pub okx_symbol: Option<String>,
    pub bitget_symbol: Option<String>,
    pub eastmoney_symbol: Option<String>,
    pub venue: Option<String>,
    #[serde(default)]
    pub venue_unavailable: bool,
    pub market_type: Option<String>,
    pub quote_currency: Option<String>,
    pub asset_class: Option<String>,
}

impl Product {
    pub fn key(&self) -> String {
        self.venue
            .as_ref()
            .map_or_else(|| self.id.clone(), |venue| format!("{venue}:{}", self.id))
    }

    // Validate the actual wire symbol as well as the canonical identity. In particular,
    // a Bybit contract can have a different ticker from its underlying stock.
    pub fn instrument(&self, source: &str) -> Option<&str> {
        if self.venue_unavailable || self.venue.as_deref().is_some_and(|v| v != source) {
            return None;
        }
        let id = self.id.as_str();
        let kind = self.market_type.as_deref();
        let quote = self.quote_currency.as_deref();
        let class = self.asset_class.as_deref();
        if source == "eastmoney" {
            let wire = self.eastmoney_symbol.as_deref()?;
            let (symbol, asset, currency) = match id {
                "DJIA-INDEX" => ("DJIA", "index", "POINTS"),
                "DIA-ETF" => ("DIA", "etf", "USD"),
                _ => return None,
            };
            return (self.venue.as_deref() == Some(source)
                && valid_instrument(source, wire, id)
                && self.symbol == symbol
                && kind == Some(asset)
                && class == Some(asset)
                && quote == Some(currency))
            .then_some(wire);
        }
        if valid_instrument("coinbase", id, id) {
            if !matches!(kind, None | Some("spot"))
                || !matches!(quote, None | Some("USD"))
                || !matches!(class, None | Some("crypto"))
                || id.strip_suffix("-USD") != Some(self.symbol.as_str())
            {
                return None;
            }
            return match source {
                "coinbase" => Some(id),
                "kraken" => self.kraken_symbol.as_deref().filter(|v| {
                    matches!((id, *v), ("BTC-USD", "BTC/USD") | ("ETH-USD", "ETH/USD"))
                }),
                "bitfinex" => self.bitfinex_symbol.as_deref().filter(|v| {
                    matches!((id, *v), ("BTC-USD", "tBTCUSD") | ("ETH-USD", "tETHUSD"))
                }),
                "bitstamp" => self
                    .bitstamp_symbol
                    .as_deref()
                    .filter(|v| valid_bitstamp(&self.symbol, v)),
                _ => None,
            };
        }
        if source == "bitget" {
            let v = self.bitget_symbol.as_deref()?;
            return (self.venue.as_deref() == Some("bitget")
                && kind == Some("cfd")
                && class == Some("forex")
                && valid_instrument(source, v, id)
                && quote == v.get(3..)
                && self.symbol == format!("{}/{}", &v[..3], &v[3..]))
            .then_some(v);
        }
        if quote != Some("USDT") {
            return None;
        }
        let (base, suffix) = id.split_once("-USDT")?;
        let expected_class = match suffix {
            "" | "-CRYPTO-PERP" => "crypto",
            "-PERP" => "equity",
            "-COMMODITY-PERP" => "commodity",
            "-FOREX-PERP" => "forex",
            "-BOND-PERP" => "bond",
            _ => return None,
        };
        let (market, display_suffix) = if suffix.is_empty() {
            ("spot", "/USDT")
        } else {
            ("perpetual", ".P")
        };
        if class != Some(expected_class)
            || kind != Some(market)
            || self.symbol.strip_suffix(display_suffix) != Some(base)
        {
            return None;
        }
        let wire = match source {
            "okx" => self.okx_symbol.as_deref()?,
            "bybit" => self.bybit_symbol.as_deref()?,
            "gate" => self.gate_symbol.as_deref()?,
            _ => return None,
        };
        valid_instrument(source, wire, id).then_some(wire)
    }
}

pub(super) fn valid_bitstamp(base: &str, wire: &str) -> bool {
    !base.is_empty()
        && base.len() <= 64
        && base
            .bytes()
            .all(|c| c.is_ascii_uppercase() || c.is_ascii_digit())
        && wire
            .strip_suffix("usd")
            .is_some_and(|b| b == base.to_ascii_lowercase())
}

pub(super) type Venue = &'static str;
pub(super) type Key = (Venue, String);
pub(super) type Listings = HashMap<Venue, HashMap<String, Product>>;

pub(super) struct Row {
    pub key: String,
    pub id: String,
    pub markets: Vec<Venue>,
}

#[derive(Default)]
pub(super) struct Subscriptions {
    pub rows: Vec<Row>,
    pub listings: Listings,
}

impl Subscriptions {
    pub fn new(mut products: Vec<Product>) -> Self {
        let mut keys = HashSet::new();
        products.retain(|p| keys.insert(p.key()));
        let mut listings = Listings::new();
        for p in &products {
            for v in MARKETS {
                if p.instrument(v).is_none() {
                    continue;
                }
                let by_id = listings.entry(v).or_default();
                if p.venue.is_some() || !by_id.contains_key(&p.id) {
                    by_id.insert(p.id.clone(), p.clone());
                }
            }
        }
        let rows = products
            .into_iter()
            .map(|p| {
                let markets = MARKETS
                    .into_iter()
                    .filter(|&v| {
                        listings
                            .get(v)
                            .and_then(|m| m.get(&p.id))
                            .is_some_and(|chosen| chosen.instrument(v) == p.instrument(v))
                    })
                    .collect();
                Row {
                    key: p.key(),
                    id: p.id,
                    markets,
                }
            })
            .collect();
        Self { rows, listings }
    }

    pub fn instrument(&self, v: &str, id: &str) -> Option<&str> {
        self.listings.get(v)?.get(id)?.instrument(v)
    }

    pub fn same_instruments(&self, other: &Self) -> bool {
        self.listings.len() == other.listings.len()
            && self.listings.iter().all(|(&v, items)| {
                other.listings.get(v).is_some_and(|next| {
                    items.len() == next.len()
                        && items
                            .iter()
                            .all(|(id, p)| p.instrument(v) == other.instrument(v, id))
                })
            })
    }
}

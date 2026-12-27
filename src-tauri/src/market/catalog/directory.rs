use super::{super::model::valid_bitstamp, rest, Availability, Listing, Snapshot};
use crate::candle_history::model::{valid_instrument, valid_ticker};
use serde_json::Value;
use std::collections::{BTreeMap, HashMap};

#[derive(Default)]
pub(super) struct Directory {
    products: BTreeMap<String, Listing>,
    availability: Availability,
}

fn clean_name(value: &Value, fallback: &str) -> String {
    let text = value.as_str().unwrap_or_default();
    let mut out = String::new();
    let mut units = 0;
    let mut space = false;
    for c in text.chars() {
        if c.is_ascii_control() || c.is_whitespace() || c == '\u{feff}' {
            space = !out.is_empty();
            continue;
        }
        units += usize::from(space) + c.len_utf16();
        if units > 100 {
            break;
        }
        if space {
            out.push(' ');
            space = false;
        }
        out.push(c);
    }
    if out.is_empty() {
        fallback.to_owned()
    } else {
        out
    }
}

fn enabled_flag(value: &Value) -> bool {
    match value {
        Value::Null | Value::Bool(false) => false,
        Value::Number(n) => n.as_f64() != Some(0.0),
        Value::String(s) => !s.is_empty(),
        _ => true,
    }
}

fn okx_rows(payload: &Value) -> Option<&Vec<Value>> {
    payload["data"]
        .as_array()
        .filter(|_| payload["code"] == "0")
}

fn okx_ticker<'a>(row: &'a Value, kind: &str, suffix: &str) -> Option<(&'a str, &'a str)> {
    if row["instType"] != kind || row["state"] != "live" || row["ruleType"] != "normal" {
        return None;
    }
    let wire = row["instId"].as_str()?;
    let ticker = wire.strip_suffix(suffix)?;
    valid_ticker(ticker, false).then_some((ticker, wire))
}

impl Directory {
    fn listing(&mut self, id: &str) -> &mut Listing {
        self.products
            .entry(id.to_owned())
            .or_insert_with(|| Listing {
                id: id.to_owned(),
                ..Listing::default()
            })
    }

    pub fn coinbase(&mut self, payload: &Value, currencies: &Value) {
        let Some(rows) = payload.as_array() else {
            return;
        };
        self.availability.coinbase = true;
        let names: HashMap<_, _> = currencies
            .as_array()
            .into_iter()
            .flatten()
            .filter_map(|row| {
                let id = row["id"].as_str()?;
                valid_ticker(id, true).then(|| (id, clean_name(&row["name"], id)))
            })
            .collect();
        for row in rows {
            let Some(id) = row["id"].as_str() else {
                continue;
            };
            let Some(base) = id.strip_suffix("-USD") else {
                continue;
            };
            if !valid_instrument("coinbase", id, id)
                || row["base_currency"] != base
                || row["status"] != "online"
                || row["quote_currency"] != "USD"
                || ["trading_disabled", "cancel_only", "post_only"]
                    .iter()
                    .any(|key| enabled_flag(&row[*key]))
            {
                continue;
            }
            self.listing(id)
                .name
                .get_or_insert_with(|| names.get(base).cloned().unwrap_or_else(|| base.to_owned()));
        }
    }

    pub fn bybit(&mut self, payload: &Value) {
        let Some(rows) = payload["result"]["list"]
            .as_array()
            .filter(|_| payload["retCode"] == 0)
        else {
            return;
        };
        self.availability.bybit = true;
        for row in rows {
            if row["symbolType"] != "stock"
                || row["marketRegion"] != "US"
                || row["contractType"] != "LinearPerpetual"
                || row["status"] != "Trading"
                || row["quoteCoin"] != "USDT"
                || row["settleCoin"] != "USDT"
            {
                continue;
            }
            let (Some(base), Some(wire)) =
                (row["underlyingTicker"].as_str(), row["symbol"].as_str())
            else {
                continue;
            };
            let ticker = base.trim().to_ascii_uppercase();
            let wire = wire.trim().to_ascii_uppercase();
            let id = format!("{ticker}-USDT-PERP");
            if !valid_instrument("bybit", &wire, &id) {
                continue;
            }
            // This symbol can be an alias unrelated to the underlying ticker.
            let listing = self.listing(&id);
            if listing.bybit_symbol.is_none() {
                listing.bybit_symbol = Some(wire);
                listing.name = Some(format!(
                    "{} · USDT永续",
                    clean_name(&row["fullName"], &ticker)
                ));
            }
        }
    }

    pub fn gate(&mut self, payload: &Value) {
        let Some(rows) = payload.as_array() else {
            return;
        };
        self.availability.gate = true;
        for row in rows {
            if row["contract_type"] != "stocks"
                || row["status"] != "trading"
                || row["in_delisting"] == true
            {
                continue;
            }
            let Some(name) = row["name"].as_str() else {
                continue;
            };
            let wire = name.trim().to_ascii_uppercase();
            let Some(ticker) = wire.strip_suffix("_USDT") else {
                continue;
            };
            let id = format!("{ticker}-USDT-PERP");
            if !valid_instrument("gate", &wire, &id) {
                continue;
            }
            let listing = self.listing(&id);
            if listing.bybit_symbol.is_none() {
                listing.name = Some(format!("{ticker} · Gate USDT永续"));
            }
            listing.gate_symbol = Some(wire);
        }
    }

    pub fn okx_spot(&mut self, payload: &Value) {
        let Some(rows) = okx_rows(payload) else {
            return;
        };
        self.availability.okx_spot = true;
        for row in rows {
            let Some((ticker, wire)) = okx_ticker(row, "SPOT", "-USDT") else {
                continue;
            };
            if row["instCategory"] != "1" || row["quoteCcy"] != "USDT" || row["baseCcy"] != ticker {
                continue;
            }
            let listing = self.listing(wire);
            listing.name = Some(format!("{ticker} · OKX 加密货币 USDT现货"));
            listing.okx_symbol = Some(wire.to_owned());
        }
    }

    pub fn okx_swap(&mut self, payload: &Value) {
        let Some(rows) = okx_rows(payload) else {
            return;
        };
        self.availability.okx_swap = true;
        for row in rows {
            let Some((ticker, wire)) = okx_ticker(row, "SWAP", "-USDT-SWAP") else {
                continue;
            };
            if row["ctType"] != "linear"
                || row["settleCcy"] != "USDT"
                || row["instFamily"] != format!("{ticker}-USDT")
                || row["uly"] != row["instFamily"]
            {
                continue;
            }
            // Only equity can share an ID with Bybit or Gate. Other categories
            // keep the class suffix even when the display tickers are identical.
            let (suffix, class_name) = match row["instCategory"].as_str() {
                Some("1") => ("-CRYPTO", "加密货币"),
                Some("3") => ("", "股票/ETF/指数"),
                Some("4") => ("-COMMODITY", "商品"),
                Some("5") => ("-FOREX", "外汇"),
                Some("6") => ("-BOND", "债券"),
                _ => continue,
            };
            let id = format!("{ticker}-USDT{suffix}-PERP");
            let listing = self.listing(&id);
            listing
                .name
                .get_or_insert_with(|| format!("{ticker} · OKX {class_name} USDT永续"));
            listing.okx_symbol = Some(wire.to_owned());
        }
    }

    pub fn bitget(&mut self, payload: &Value) {
        let Some(rows) = payload["data"]
            .as_array()
            .filter(|_| payload["code"] == "00000")
        else {
            return;
        };
        let mut complete = true;
        let mut found = false;
        for row in rows {
            let Some(wire) = row["symbol"].as_str() else {
                complete = false;
                continue;
            };
            if wire.len() != 6 || !wire.bytes().all(|b| b.is_ascii_uppercase()) {
                continue;
            }
            let (base, quote) = wire.split_at(3);
            let id = format!("{base}-{quote}-CFD");
            if !valid_instrument("bitget", wire, &id) {
                continue;
            }
            if rest::bitget_bid(row).is_none() {
                complete = false;
                continue;
            }
            found = true;
            self.listing(&id).bitget_symbol = Some(wire.to_owned());
        }
        self.availability.bitget = complete && found;
    }

    pub fn finish(self) -> Result<Snapshot, String> {
        if self.products.is_empty() {
            return Err("Product catalogs are unavailable or empty".into());
        }
        Ok(Snapshot {
            products: self.products.into_values().collect(),
            availability: self.availability,
        })
    }
}

pub(super) fn bitstamp(payload: &Value) -> Result<HashMap<String, String>, String> {
    let mut mappings = HashMap::new();
    for row in payload.as_array().into_iter().flatten() {
        if row["counter_currency"] != "USD"
            || row["market_type"] != "SPOT"
            || row["trading"] != "Enabled"
        {
            continue;
        }
        let (Some(base), Some(wire)) =
            (row["base_currency"].as_str(), row["market_symbol"].as_str())
        else {
            continue;
        };
        let wire = wire.trim().to_ascii_lowercase();
        if valid_bitstamp(base, &wire) {
            mappings.insert(base.to_owned(), wire);
        }
    }
    if mappings.is_empty() {
        return Err("Bitstamp directory unavailable".into());
    }
    Ok(mappings)
}

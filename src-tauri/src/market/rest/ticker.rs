use super::{
    endpoint, positive, timestamp, HashMap, Product, Quote, Url, Value, BITGET, BYBIT, COINBASE,
    GATE, OKX,
};
use chrono::DateTime;

pub(super) fn url(source: &str, products: &[Product]) -> Option<Url> {
    if source == "bitget" && products.len() > 1 {
        if products.iter().any(|p| p.instrument(source).is_none()) {
            return None;
        }
        return endpoint(BITGET, &["tickers"], &[]);
    }
    let [product] = products else { return None };
    let symbol = product.instrument(source)?;
    match source {
        "coinbase" => endpoint(COINBASE, &[symbol, "ticker"], &[]),
        "bybit" => endpoint(
            BYBIT,
            &["tickers"],
            &[("category", "linear"), ("symbol", symbol)],
        ),
        "gate" => endpoint(GATE, &["tickers"], &[("contract", symbol)]),
        "okx" => endpoint(OKX, &["ticker"], &[("instId", symbol)]),
        "bitget" => endpoint(BITGET, &["tickers"], &[("symbol", symbol)]),
        _ => None,
    }
}

fn quote(
    asset: &str,
    market: &str,
    label: &str,
    price: f64,
    exchange_at: i64,
    received_at: i64,
) -> Quote {
    Quote {
        asset: asset.to_owned(),
        price,
        source: format!("{market}Rest"),
        market_source: market.to_owned(),
        transport: "rest".to_owned(),
        source_label: label.to_owned(),
        exchange_at,
        received_at,
    }
}

pub(super) fn parse(
    source: &str,
    product: &Product,
    body: &Value,
    fetched_at: i64,
) -> Option<Quote> {
    let symbol = product.instrument(source)?;
    let (label, price, exchange_at, received_at) = match source {
        "coinbase" => {
            // The ticker's time is the last trade, which can predate the HTTP
            // response by hours in a quiet market.
            let trade_at = body["time"]
                .as_str()
                .and_then(|s| DateTime::parse_from_rfc3339(s).ok())
                .map(|dt| dt.timestamp_millis())
                .unwrap_or(fetched_at);
            (
                "Coinbase REST",
                positive(&body["price"])?,
                trade_at,
                trade_at,
            )
        }
        "bybit" if body["retCode"] == 0 => {
            let row = &body["result"]["list"][0];
            if row["symbol"] != symbol {
                return None;
            }
            let server_at = timestamp(&body["time"]).unwrap_or(fetched_at);
            (
                "Bybit REST",
                positive(&row["lastPrice"])?,
                server_at,
                fetched_at,
            )
        }
        "gate" if body[0]["contract"] == symbol => (
            "Gate REST",
            positive(&body[0]["last"])?,
            fetched_at,
            fetched_at,
        ),
        "okx" if body["code"] == "0" => {
            let [row] = body["data"].as_array()?.as_slice() else {
                return None;
            };
            if row["instId"] != symbol {
                return None;
            }
            let at = timestamp(&row["ts"])?;
            ("OKX REST", positive(&row["last"])?, at, fetched_at.min(at))
        }
        _ => return None,
    };
    Some(quote(
        &product.id,
        source,
        label,
        price,
        exchange_at,
        received_at,
    ))
}

// The catalog and the price feed both require the unsuffixed CFD's bid and a
// millisecond timestamp. An indicative ask or rolling change cannot fill a gap.
pub(in super::super) fn bitget_bid(row: &Value) -> Option<(f64, i64)> {
    fn digits(s: &str) -> bool {
        !s.is_empty() && s.bytes().all(|b| b.is_ascii_digit())
    }
    let bid = row["bid1"].as_str()?;
    let valid = match bid.split_once('.') {
        Some((whole, fraction)) => digits(whole) && digits(fraction),
        None => digits(bid),
    };
    let time = row["quoteTime"].as_str()?;
    if !valid || time.len() != 13 || !digits(time) {
        return None;
    }
    Some((positive(&row["bid1"])?, timestamp(&row["quoteTime"])?))
}

pub(super) fn bids(products: &[Product], body: &Value, now: i64) -> Vec<Quote> {
    let Some(rows) = body["data"].as_array().filter(|_| body["code"] == "00000") else {
        return vec![];
    };
    let targets: HashMap<_, _> = products
        .iter()
        .filter_map(|p| Some((p.instrument("bitget")?, p.id.as_str())))
        .collect();
    let mut quotes = Vec::<Quote>::new();
    let mut index = HashMap::<&str, usize>::new();
    for row in rows {
        let Some(&asset) = row["symbol"].as_str().and_then(|s| targets.get(s)) else {
            continue;
        };
        let Some((bid, at)) = bitget_bid(row) else {
            continue;
        };
        if at > now + 60_000 {
            continue;
        }
        let i = *index.entry(asset).or_insert(quotes.len());
        let bid = quote(asset, "bitget", "Bitget", bid, at, now.min(at));
        if i == quotes.len() {
            quotes.push(bid);
        } else if quotes[i].exchange_at < at {
            quotes[i] = bid;
        }
    }
    quotes
}

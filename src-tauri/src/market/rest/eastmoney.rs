//! Fixed, USD-session cash instruments. A single quote response supplies
//! both last price and today's open. Never use yesterday's close or f3.
use super::{endpoint, now_ms, positive, request, timestamp, Client, Product, Quote, Url, Value};
use crate::market::us_session;

const ROOT: &str = "https://push2.eastmoney.com/api/qt/ulist.np/get";
pub(in crate::market) const POLL_MS: i64 = 15_000;
pub(in crate::market) const QUOTE_MAX_AGE: i64 = 20 * 60_000;

#[derive(Default)]
pub(in crate::market) struct Prices {
    pub items: Vec<(Quote, Option<f64>)>,
    pub cooldown: i64,
}

fn url(products: &[Product]) -> Option<Url> {
    let mut symbols: Vec<_> = products
        .iter()
        .map(|p| p.instrument("eastmoney"))
        .collect::<Option<_>>()?;
    symbols.sort_unstable();
    symbols.dedup();
    if symbols.is_empty() {
        return None;
    }
    endpoint(
        ROOT,
        &[],
        &[
            ("fltt", "2"),
            ("secids", &symbols.join(",")),
            ("fields", "f2,f12,f13,f17,f124"),
        ],
    )
}

fn parse(products: &[Product], body: &Value, now: i64) -> Vec<(Quote, Option<f64>)> {
    let Some(rows) = body["data"]["diff"].as_array().filter(|_| body["rc"] == 0) else {
        return Vec::new();
    };
    products
        .iter()
        .filter_map(|p| {
            let (market, code) = p.instrument("eastmoney")?.split_once('.')?;
            let market = market.parse::<u64>().ok()?;
            let mut found = rows
                .iter()
                .filter(|r| r["f12"] == code && r["f13"] == market);
            let row = found.next()?;
            if found.next().is_some() {
                return None;
            }
            let exchange_at = timestamp(&row["f124"])?.checked_mul(1_000)?;
            if exchange_at > now + 5_000 || !us_session::regular_quote(exchange_at) {
                return None;
            }
            let quote = Quote {
                asset: p.id.clone(),
                price: positive(&row["f2"])?,
                source: "eastmoneyRest".into(),
                market_source: "eastmoney".into(),
                transport: "rest".into(),
                source_label: "东财·延时".into(),
                exchange_at,
                received_at: now,
            };
            Some((quote, positive(&row["f17"])))
        })
        .collect()
}

pub(in crate::market) async fn fetch(client: &Client, products: &[Product]) -> Prices {
    let Some(url) = url(products) else {
        return Prices::default();
    };
    let (body, cooldown) = request(client, "eastmoney", url).await;
    Prices {
        items: parse(products, &body, now_ms()),
        cooldown,
    }
}

#[cfg(test)]
mod tests;

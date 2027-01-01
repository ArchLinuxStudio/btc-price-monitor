//! Public tickers and UTC opening prices. The caller owns deadlines, retries
//! and the lifetime of a subscription. Dropping a batch cancels all its work.

pub(super) mod eastmoney;
mod opening;
#[cfg(test)]
mod tests;
mod ticker;

use super::{now_ms, Product, Quote};
use futures_util::{stream, StreamExt};
use reqwest::{Client, Url};
use serde_json::Value;
use std::{collections::HashMap, time::Duration};
pub(super) use ticker::bitget_bid;
use tokio::time::timeout;

pub(super) const COINBASE: &str = "https://api.exchange.coinbase.com/products";
pub(super) const BYBIT: &str = "https://api.bybit.com/v5/market";
pub(super) const GATE: &str = "https://api.gateio.ws/api/v4/futures/usdt";
pub(super) const OKX: &str = "https://www.okx.com/api/v5/market";
pub(super) const BITGET: &str = "https://api.bitget.com/api/v3/cfd/market";
pub(super) const BITSTAMP: &str = "https://www.bitstamp.net/api/v2";
const KRAKEN: &str = "https://api.kraken.com/0/public/Ticker";
const OPEN_CONCURRENCY: usize = 3;

// Instrument identifiers always occupy one path segment or query parameter.
fn endpoint(root: &str, path: &[&str], query: &[(&str, &str)]) -> Option<Url> {
    let mut url = Url::parse(root).ok()?;
    url.path_segments_mut().ok()?.extend(path);
    if !query.is_empty() {
        url.query_pairs_mut().extend_pairs(query);
    }
    Some(url)
}

fn positive(value: &Value) -> Option<f64> {
    let n = match value {
        Value::Number(n) => n.as_f64()?,
        Value::String(s) => s.trim().parse().ok()?,
        _ => return None,
    };
    (n.is_finite() && n > 0.0).then_some(n)
}

fn timestamp(value: &Value) -> Option<i64> {
    let n = positive(value)?;
    (n.fract() == 0.0 && n <= 9_007_199_254_740_991.0).then_some(n as i64)
}

fn cooldown(source: &str, status: u16, payload: &Value) -> i64 {
    let code = payload["code"].as_str();
    if status == 403 || (source == "bitget" && (status == 401 || code == Some("40006"))) {
        600_000
    } else if status == 429
        || matches!(
            (source, code),
            ("bitget", Some("429" | "25004")) | ("okx", Some("50011" | "50040"))
        )
    {
        60_000
    } else {
        0
    }
}

// Check actual decoded bytes, including on chunked or compressed responses.
// A transport failure is distinct from invalid or oversized JSON for callers
// that report history errors to the chart.
pub(super) async fn read_json(
    mut response: reqwest::Response,
    max_bytes: usize,
) -> Result<Option<Value>, reqwest::Error> {
    let mut bytes = Vec::new();
    while let Some(chunk) = response.chunk().await? {
        if bytes.len() + chunk.len() > max_bytes {
            return Ok(None);
        }
        bytes.extend_from_slice(&chunk);
    }
    Ok(serde_json::from_slice(&bytes).ok())
}

async fn request(client: &Client, source: &str, url: Url) -> (Value, i64) {
    let Ok(response) = client.get(url).send().await else {
        return (Value::Null, 0);
    };
    let status = response.status();
    let payload = if status.is_success() {
        read_json(response, 4 * 1024 * 1024)
            .await
            .ok()
            .flatten()
            .unwrap_or_default()
    } else {
        Value::Null
    };
    let delay = cooldown(source, status.as_u16(), &payload);
    (payload, delay)
}

pub(super) async fn tickers(
    client: &Client,
    source: &str,
    products: &[Product],
    fetched_at: i64,
) -> (Vec<Quote>, i64) {
    let Some(url) = ticker::url(source, products) else {
        return (vec![], 0);
    };
    let (body, delay) = request(client, source, url).await;
    let quotes = if source == "bitget" {
        ticker::bids(products, &body, now_ms())
    } else {
        ticker::parse(source, &products[0], &body, fetched_at)
            .into_iter()
            .collect()
    };
    (quotes, delay)
}

pub(super) async fn opens(
    client: &Client,
    source: &str,
    products: &[Product],
    day_start: i64,
    deadline: Duration,
) -> (HashMap<String, f64>, i64) {
    if source == "kraken" {
        let Some(url) = opening::kraken_url(products) else {
            return Default::default();
        };
        let Ok((body, _)) = timeout(deadline, request(client, source, url)).await else {
            return Default::default();
        };
        return (opening::kraken_opens(products, &body), 0);
    }

    let window = opening::Window::new(day_start, now_ms());
    let mut work = Vec::with_capacity(products.len());
    for product in products {
        let Some(symbol) = product.instrument(source) else {
            continue;
        };
        let Some(url) = window.url(source, symbol) else {
            continue;
        };
        work.push(async move {
            let (body, delay) = request(client, source, url).await;
            let price = window.parse(source, symbol, &body);
            (product.id.as_str(), price, delay)
        });
    }
    collect_opens(source, work, deadline).await
}

async fn collect_opens<'a, F>(
    source: &str,
    work: impl IntoIterator<Item = F>,
    deadline: Duration,
) -> (HashMap<String, f64>, i64)
where
    F: std::future::Future<Output = (&'a str, Option<f64>, i64)>,
{
    let mut pending = stream::iter(work).buffer_unordered(OPEN_CONCURRENCY);
    let mut prices = HashMap::new();
    let mut cooldown_ms = 0;
    // A slow sibling must not erase successes or rate-limit signals that
    // arrived before the deadline. Only unresolved products will be retried.
    let _ = timeout(deadline, async {
        while let Some((id, price, delay)) = pending.next().await {
            if let Some(price) = price {
                prices.insert(id.to_owned(), price);
            }
            // Only Bitget daily candles share the monitor's ticker polling quota.
            if source == "bitget" {
                cooldown_ms = cooldown_ms.max(delay);
            }
        }
    })
    .await;
    (prices, cooldown_ms)
}

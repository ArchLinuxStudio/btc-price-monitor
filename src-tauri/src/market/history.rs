//! Chart-only network transport. The IPC surface accepts cache series keys and
//! exclusive cursors. URLs, page sizes and exchange schemas stay in Rust.
mod eastmoney;
mod payload;
mod request;
#[cfg(test)]
mod tests;

use super::{now_ms, Market, DAY};
use crate::candle_history::model::{series_period, Candle};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::{
    collections::{HashMap, VecDeque},
    future::Future,
    sync::Mutex,
};
use tauri::{State, WebviewWindow};
use tokio::sync::oneshot;

const WEEK: i64 = 7 * DAY;
const SNAPSHOT: usize = 240;

#[derive(Clone, Copy, Debug, Deserialize, PartialEq)]
#[serde(rename_all = "lowercase")]
enum Source {
    Coinbase,
    Bybit,
    Gate,
    Okx,
    Bitget,
    Eastmoney,
}

#[derive(Debug)]
struct Target<'a> {
    source: Source,
    symbol: &'a str,
    product: &'a str,
    interval: &'a str,
    period: i64,
}

impl<'a> Target<'a> {
    fn parse(series: &'a str) -> Result<Self, HistoryError> {
        // Reuse the SQLite key validator. This rules out mixed products,
        // invalid interval tokens, and URL or path components before any I/O.
        let invalid = || HistoryError::new("invalid-product", "K 线交易所、产品或周期无效");
        let period = series_period(series).ok_or_else(invalid)?;
        let (source, symbol, product, interval): (Source, &str, &str, &str) =
            serde_json::from_str(series).map_err(|_| invalid())?;
        Ok(Self {
            source,
            symbol,
            product,
            interval,
            period,
        })
    }

    fn bucket(&self, time: i64) -> i64 {
        // 1970-01-05 was the first UTC Monday after the Unix epoch.
        let origin = if self.period == WEEK { 4 * DAY } else { 0 };
        time - (time - origin).rem_euclid(self.period)
    }

    fn end_only(&self) -> bool {
        matches!(
            self.source,
            Source::Bybit | Source::Okx | Source::Bitget | Source::Eastmoney
        )
    }

    fn okx_swap(&self) -> bool {
        self.source == Source::Okx && self.symbol.ends_with("-USDT-SWAP")
    }

    fn okx_tradfi(&self) -> bool {
        // series_period has already verified the exact symbol/product pairing.
        self.okx_swap()
            && [
                "-USDT-PERP",
                "-USDT-COMMODITY-PERP",
                "-USDT-FOREX-PERP",
                "-USDT-BOND-PERP",
            ]
            .iter()
            .any(|suffix| self.product.ends_with(suffix))
    }
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Page {
    candles: Vec<Candle>,
    next_before: i64,
    #[serde(skip_serializing_if = "Option::is_none")]
    capacity: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    history_complete: Option<bool>,
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Kind {
    History,
    Recent,
    Origin,
    Reference,
}

#[derive(Debug, Deserialize)]
#[serde(deny_unknown_fields)]
pub(crate) struct HistoryRequest {
    id: u64,
    kind: Kind,
    series: String,
    before: Option<i64>,
}

#[derive(Debug, Serialize)]
#[serde(untagged)]
pub(crate) enum HistoryReply {
    Page(Page),
    Origin(Option<i64>),
}

#[derive(Debug, Serialize)]
pub(crate) struct HistoryError {
    code: &'static str,
    message: String,
    status: Option<u16>,
}

impl HistoryError {
    fn new(code: &'static str, message: impl Into<String>) -> Self {
        Self {
            code,
            message: message.into(),
            status: None,
        }
    }

    fn malformed(message: &str) -> Self {
        Self::new("malformed-response", message)
    }

    fn http(status: u16, message: impl Into<String>) -> Self {
        Self {
            status: Some(status),
            ..Self::new("http", message)
        }
    }

    fn aborted() -> Self {
        Self::new("aborted", "K 线请求已取消")
    }
}

pub(super) fn bitget_open(payload: &Value, day_start: i64) -> Option<f64> {
    payload::bitget_open(payload, day_start)
}

pub(super) async fn query(
    client: &Client,
    query: HistoryRequest,
) -> Result<HistoryReply, HistoryError> {
    let target = Target::parse(&query.series)?;
    let window = match query.kind {
        Kind::History => request::Window::new(&target, query.before, now_ms(), false)?,
        Kind::Recent if query.before.is_none() => {
            request::Window::new(&target, None, now_ms(), true)?
        }
        Kind::Reference => request::Window::reference(&target, query.before, now_ms())?,
        Kind::Origin if query.before.is_none() => {
            return request::origin(client, &target)
                .await
                .map(HistoryReply::Origin);
        }
        _ => return Err(HistoryError::new("invalid-time", "K 线历史分页时间无效")),
    };
    let payload = request::json(client, window.url(&target)?).await?;
    payload::page(&target, &window, &payload).map(HistoryReply::Page)
}

#[derive(Default)]
struct Registry {
    running: HashMap<u64, oneshot::Sender<()>>,
    // Tauri may dispatch a synchronous cancellation before the async request.
    // Remember only a small, fixed set of such IDs across command scheduling.
    cancelled: VecDeque<u64>,
}

#[derive(Default)]
pub(crate) struct HistoryRequests(Mutex<Registry>);

impl HistoryRequests {
    fn cancel(&self, id: u64) {
        let Ok(mut entries) = self.0.lock() else {
            return;
        };
        if let Some(tx) = entries.running.remove(&id) {
            let _ = tx.send(());
        } else {
            if entries.cancelled.len() >= 64 {
                entries.cancelled.pop_front();
            }
            entries.cancelled.push_back(id);
        }
    }

    async fn run<T>(
        &self,
        id: u64,
        request: impl Future<Output = Result<T, HistoryError>>,
    ) -> Result<T, HistoryError> {
        let (tx, rx) = oneshot::channel();
        {
            let mut entries = self.0.lock().map_err(|_| HistoryError::aborted())?;
            if id == 0 || entries.cancelled.contains(&id) || entries.running.contains_key(&id) {
                return Err(HistoryError::aborted());
            }
            entries.running.insert(id, tx);
        }
        // Dropping the in-flight future stops both network and metadata work.
        let result = tokio::select! {
            biased;
            _ = rx => Err(HistoryError::aborted()),
            response = request => response,
        };
        if let Ok(mut entries) = self.0.lock() {
            entries.running.remove(&id);
        }
        result
    }
}

fn authorize(label: &str) -> Result<(), HistoryError> {
    if label == crate::CHART_WINDOW_LABEL {
        Ok(())
    } else {
        Err(HistoryError::new(
            "fetch-unavailable",
            "当前窗口无权请求 K 线行情",
        ))
    }
}

#[tauri::command]
pub(crate) async fn fetch_market_history(
    window: WebviewWindow,
    market: State<'_, Market>,
    requests: State<'_, HistoryRequests>,
    request: HistoryRequest,
) -> Result<HistoryReply, HistoryError> {
    authorize(window.label())?;
    requests
        .run(request.id, query(&market.clients.current(), request))
        .await
}

#[tauri::command]
pub(crate) fn cancel_market_history(
    window: WebviewWindow,
    requests: State<'_, HistoryRequests>,
    id: u64,
) -> Result<(), HistoryError> {
    authorize(window.label())?;
    requests.cancel(id);
    Ok(())
}

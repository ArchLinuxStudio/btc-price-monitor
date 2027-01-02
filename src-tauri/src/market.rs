//! A WebView can supply products but never an endpoint, credential, or HTTP header.
//! Each window owns one feed. Dropping its control sender cancels all children.
pub(crate) mod asset_info;
pub(crate) mod catalog;
mod client;
mod crypto_info;
mod engine;
mod equity_info;
mod forex;
pub(crate) mod history;
mod model;
mod rest;
mod selection;
mod socket;
#[cfg(test)]
mod tests;
mod us_session;

use client::Clients;
use model::Product;
use selection::Snapshot;
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, sync::Mutex};
use tauri::{ipc::Channel, State, WebviewWindow};
use tokio::sync::mpsc;

const MARKETS: [&str; 9] = [
    "coinbase",
    "kraken",
    "bitstamp",
    "bitfinex",
    "bybit",
    "gate",
    "okx",
    "bitget",
    "eastmoney",
];
const REST_MARKETS: [&str; 6] = ["coinbase", "bybit", "gate", "okx", "bitget", "eastmoney"];
const STALE_MS: i64 = 12_000;
const DAY: i64 = 86_400_000;

fn now_ms() -> i64 {
    chrono::Utc::now().timestamp_millis()
}

fn midnight(ms: i64) -> i64 {
    ms.div_euclid(DAY) * DAY
}

#[derive(Debug, Clone, Serialize, PartialEq)]
#[serde(rename_all = "camelCase")]
struct Quote {
    asset: String,
    price: f64,
    source: String,
    market_source: String,
    transport: String,
    source_label: String,
    exchange_at: i64,
    received_at: i64,
}

#[derive(Debug)]
enum Event {
    Quotes(Vec<Quote>),
    Status(&'static str, &'static str),
    Open {
        source: &'static str,
        asset: String,
        day_start: i64,
        price: f64,
    },
}

#[derive(Deserialize)]
#[serde(tag = "action", rename_all = "camelCase", deny_unknown_fields)]
pub(crate) enum Control {
    Replace {
        products: Vec<Product>,
        revision: u32,
    },
    Reconnect,
    Stop,
}

struct Session {
    id: u32,
    control: mpsc::UnboundedSender<Control>,
}

pub(crate) struct Market {
    clients: Clients,
    sessions: Mutex<HashMap<String, Session>>,
}

impl Market {
    pub(crate) fn new() -> reqwest::Result<Self> {
        Ok(Self {
            clients: Clients::new()?,
            sessions: Mutex::default(),
        })
    }
}

fn validate_scope(label: &str, products: &[Product]) -> Result<bool, String> {
    if label == crate::MAIN_WINDOW_LABEL {
        return Ok(false);
    }
    if let (crate::CHART_WINDOW_LABEL, [product]) = (label, products) {
        if product
            .venue
            .as_deref()
            .is_some_and(|v| REST_MARKETS.contains(&v) && product.instrument(v).is_some())
        {
            return Ok(true);
        }
    }
    Err("Invalid market subscription scope".into())
}

#[tauri::command]
pub(crate) fn get_us_stock_session(
    window: WebviewWindow,
) -> Result<us_session::StockSession, String> {
    if window.label() != crate::MAIN_WINDOW_LABEL {
        return Err("US session requested from an unexpected window".into());
    }
    us_session::current_session(now_ms()).ok_or_else(|| "Invalid US session date".into())
}

#[tauri::command]
pub(crate) async fn start_market_feed(
    window: WebviewWindow,
    market: State<'_, Market>,
    products: Vec<Product>,
    on_event: Channel<Snapshot>,
) -> Result<u32, String> {
    let chart = validate_scope(window.label(), &products)?;
    let id = on_event.id();
    let (control, receiver) = mpsc::unbounded_channel();
    market
        .sessions
        .lock()
        .map_err(|_| "Market state unavailable")?
        .insert(window.label().to_owned(), Session { id, control });
    tokio::spawn(engine::run(
        market.clients.clone(),
        products,
        chart,
        receiver,
        on_event,
    ));
    Ok(id)
}

#[tauri::command]
pub(crate) async fn update_market_feed(
    window: WebviewWindow,
    market: State<'_, Market>,
    id: u32,
    control: Control,
) -> Result<(), String> {
    if window.label() != crate::MAIN_WINDOW_LABEL
        && (window.label() != crate::CHART_WINDOW_LABEL || !matches!(control, Control::Stop))
    {
        return Err("Invalid market control scope".into());
    }
    let mut sessions = market
        .sessions
        .lock()
        .map_err(|_| "Market state unavailable")?;
    let Some(session) = sessions.get(window.label()).filter(|s| s.id == id) else {
        return Ok(());
    };
    if matches!(control, Control::Stop) {
        sessions.remove(window.label());
        return Ok(());
    }
    session
        .control
        .send(control)
        .map_err(|_| "Market feed closed".into())
}

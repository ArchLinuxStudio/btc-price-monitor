//! Public instrument directories. Each directory is independently optional.
//! A failed refresh must not turn into a delisting of saved instruments.
mod directory;
#[cfg(test)]
mod tests;

use super::{rest, Market};
use directory::Directory;
use reqwest::Client;
use serde::Serialize;
use serde_json::Value;
use std::{collections::HashMap, time::Duration};
use tauri::{State, WebviewWindow};

const CURRENCIES: &str = "https://api.exchange.coinbase.com/currencies";
const OKX_INSTRUMENTS: &str = "https://www.okx.com/api/v5/public/instruments";
const MAX_DIRECTORY_BYTES: usize = 32 * 1024 * 1024;

#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Availability {
    coinbase: bool,
    bybit: bool,
    gate: bool,
    okx_spot: bool,
    okx_swap: bool,
    bitget: bool,
}

/// The UI already knows how to derive display fields from the canonical ID.
/// Send only names and exact instrument mappings supplied by the directories.
#[derive(Default, Serialize)]
#[serde(rename_all = "camelCase")]
struct Listing {
    id: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    name: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    bybit_symbol: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    gate_symbol: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    okx_symbol: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    bitget_symbol: Option<String>,
}

#[derive(Serialize)]
pub(crate) struct Snapshot {
    products: Vec<Listing>,
    availability: Availability,
}

fn check_scope(label: &str) -> Result<(), String> {
    if label == crate::MAIN_WINDOW_LABEL {
        Ok(())
    } else {
        Err("Invalid market directory scope".into())
    }
}

async fn load(client: &Client, url: &str, seconds: u64) -> Value {
    let request = client.get(url).timeout(Duration::from_secs(seconds));
    match request.send().await {
        Ok(response) if response.status().is_success() => {
            rest::read_json(response, MAX_DIRECTORY_BYTES)
                .await
                .ok()
                .flatten()
                .unwrap_or_default()
        }
        _ => Value::Null,
    }
}

#[tauri::command]
pub(crate) async fn market_catalog(
    window: WebviewWindow,
    market: State<'_, Market>,
) -> Result<Snapshot, String> {
    check_scope(window.label())?;
    load_catalog(&market.clients.current()).await
}

pub(super) async fn load_catalog(client: &Client) -> Result<Snapshot, String> {
    let bybit = format!(
        "{}/instruments-info?category=linear&symbolType=stock&status=Trading&limit=1000",
        rest::BYBIT
    );
    let gate = format!("{}/contracts", rest::GATE);
    let spot = format!("{OKX_INSTRUMENTS}?instType=SPOT");
    let swap = format!("{OKX_INSTRUMENTS}?instType=SWAP");
    let bitget = format!("{}/tickers", rest::BITGET);
    let (products, currencies, bybit, gate, spot, swap, bitget) = tokio::join!(
        load(client, rest::COINBASE, 5),
        load(client, CURRENCIES, 5),
        load(client, &bybit, 5),
        load(client, &gate, 5),
        load(client, &spot, 5),
        load(client, &swap, 5),
        load(client, &bitget, 5),
    );
    let mut directory = Directory::default();
    directory.coinbase(&products, &currencies);
    directory.bybit(&bybit);
    directory.gate(&gate);
    directory.okx_spot(&spot);
    directory.okx_swap(&swap);
    directory.bitget(&bitget);
    directory.finish()
}

#[tauri::command]
pub(crate) async fn market_backups(
    window: WebviewWindow,
    market: State<'_, Market>,
) -> Result<HashMap<String, String>, String> {
    check_scope(window.label())?;
    let url = format!("{}/markets/", rest::BITSTAMP);
    directory::bitstamp(&load(&market.clients.current(), &url, 8).await)
}

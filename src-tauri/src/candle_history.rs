//! Chart-only native history manager. The WebView supplies verified exchange pages,
//! never a filesystem path, SQL statement or database name.
pub(crate) mod model;
mod store;
#[cfg(test)]
mod tests;

use model::Range;
use rusqlite::Connection;
use std::sync::Mutex;
use std::time::{SystemTime, UNIX_EPOCH};
use store::{ImportBatch, Progress};
use tauri::{ipc::Response, Manager, WebviewWindow};

const UNAVAILABLE: &str = "K 线历史缓存暂不可用";

#[derive(Default)]
pub(crate) struct HistoryDatabase(Mutex<Option<Connection>>);

fn authorize(label: &str) -> Result<(), String> {
    if label == crate::CHART_WINDOW_LABEL {
        Ok(())
    } else {
        Err("当前窗口无权操作 K 线历史缓存".into())
    }
}

async fn access<T: Send + 'static>(
    window: WebviewWindow,
    task: impl FnOnce(&mut Connection, i64) -> rusqlite::Result<T> + Send + 'static,
) -> Result<T, String> {
    authorize(window.label())?;
    let app = window.app_handle().clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<HistoryDatabase>();
        let mut slot = state.0.lock().map_err(|_| UNAVAILABLE)?;
        if slot.is_none() {
            let root = app.path().app_local_data_dir().map_err(|_| UNAVAILABLE)?;
            std::fs::create_dir_all(&root).map_err(|_| UNAVAILABLE)?;
            *slot =
                Some(store::open(&root.join("candle-history.sqlite3")).map_err(|_| UNAVAILABLE)?);
        }
        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| UNAVAILABLE)?
            .as_millis() as i64;
        task(slot.as_mut().ok_or(UNAVAILABLE)?, now).map_err(|_| UNAVAILABLE.to_owned())
    })
    .await
    .map_err(|_| UNAVAILABLE)?
}

// One page as little-endian doubles: savedAt, then tuples of openTime and
// OHLCV. A missing volume is -1. Safe timestamps round-trip exactly as f64.
fn encode(range: Option<Range>) -> Vec<u8> {
    let Some(range) = range else {
        return Vec::new();
    };
    let mut bytes = Vec::with_capacity(8 + 48 * range.candles.len());
    bytes.extend_from_slice(&(range.saved_at as f64).to_le_bytes());
    for c in range.candles {
        for n in [
            c.open_time as f64,
            c.open,
            c.high,
            c.low,
            c.close,
            c.volume.unwrap_or(-1.0),
        ] {
            bytes.extend_from_slice(&n.to_le_bytes());
        }
    }
    bytes
}

#[tauri::command]
pub(crate) async fn read_candle_history(
    window: WebviewWindow,
    series: String,
    before: i64,
) -> Result<Response, String> {
    access(window, move |db, now| {
        store::read(db, series, before, now).map(|range| Response::new(encode(range)))
    })
    .await
}

#[tauri::command]
pub(crate) async fn write_candle_history(
    window: WebviewWindow,
    range: Range,
) -> Result<(), String> {
    access(window, move |db, now| store::write(db, &range, now)).await
}

#[tauri::command]
pub(crate) async fn candle_migration_status(window: WebviewWindow) -> Result<Progress, String> {
    access(window, |db, _| store::progress(db)).await
}

#[tauri::command]
pub(crate) async fn import_candle_history(
    window: WebviewWindow,
    batch: ImportBatch,
) -> Result<Progress, String> {
    access(window, move |db, now| store::import(db, batch, now)).await
}

#[cfg(test)]
mod boundary_tests {
    use super::*;

    #[test]
    fn only_chart_can_access_history() {
        for label in ["main", "settings", "about", "other", ""] {
            assert!(authorize(label).is_err());
        }
        assert!(authorize("chart").is_ok());
    }

    #[test]
    fn binary_contract_distinguishes_zero_volume_and_missing_volume() {
        let data = serde_json::json!({
            "series":"[\"coinbase\",\"BTC-USD\",\"BTC-USD\",\"1m\"]",
            "savedAt": 180001,"before":180000,"nextBefore":60000,
            "candles":[
                {"openTime":60000,"open":1.2,"high":3,"low":1,"close":2},
                {"openTime":120000,"open":2,"high":3,"low":1,"close":1.25,"volume":0}
            ]
        });
        let range = serde_json::from_value(data).unwrap();
        let bytes = encode(Some(range));
        let values: Vec<_> = bytes
            .as_chunks::<8>()
            .0
            .iter()
            .map(|chunk| f64::from_le_bytes(*chunk))
            .collect();
        assert_eq!(
            values,
            [180001.0, 60000.0, 1.2, 3.0, 1.0, 2.0, -1.0, 120000.0, 2.0, 3.0, 1.0, 1.25, 0.0]
        );
        assert!(encode(None).is_empty());
    }
}

//! Optional underlying statistics. Never part of price selection or history.
use super::{crypto_info, equity_info, model::Product, validate_scope, Market};
use serde::Serialize;
use tauri::{State, WebviewWindow};

#[derive(Debug, Clone, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct AssetInfo {
    pub source: &'static str,
    pub market_cap_usd: Option<f64>,
    pub circulating_supply: Option<f64>,
    pub rank: Option<u32>,
    pub as_of: Option<i64>,
    pub description: Option<String>,
    pub industry: Option<String>,
    pub name: Option<String>,
}

fn authorize(label: &str, product: &Product) -> Result<(), String> {
    // The feed permits the monitor as well. Only a validated, pinned chart
    // instrument can request an underlying profile.
    if validate_scope(label, std::slice::from_ref(product))? {
        Ok(())
    } else {
        Err("Chart window required".into())
    }
}

#[tauri::command]
pub(crate) async fn fetch_asset_info(
    window: WebviewWindow,
    market: State<'_, Market>,
    product: Product,
    include_profile: bool,
) -> Result<Option<AssetInfo>, String> {
    authorize(window.label(), &product)?;
    let client = market.clients.current();
    match product.asset_class.as_deref() {
        None | Some("crypto") => crypto_info::fetch(&client, &product).await,
        Some("equity") => equity_info::fetch(&client, &product, include_profile).await,
        _ => Ok(None),
    }
    .map_err(|()| "Asset statistics unavailable".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::CHART_WINDOW_LABEL;

    #[test]
    fn only_the_chart_can_query_an_exact_listed_instrument() {
        let mut btc = Product {
            id: "BTC-USD".into(),
            symbol: "BTC".into(),
            venue: Some("coinbase".into()),
            ..Default::default()
        };
        assert!(authorize(CHART_WINDOW_LABEL, &btc).is_ok());
        for label in [crate::MAIN_WINDOW_LABEL, "settings", "about"] {
            assert!(authorize(label, &btc).is_err());
        }
        btc.venue_unavailable = true;
        assert!(authorize(CHART_WINDOW_LABEL, &btc).is_err());
        btc.venue_unavailable = false;
        btc.venue = None;
        assert!(authorize(CHART_WINDOW_LABEL, &btc).is_err());
        btc.venue = Some("okx".into());
        assert!(authorize(CHART_WINDOW_LABEL, &btc).is_err());
        btc.venue = Some("coinbase".into());
        btc.asset_class = Some("equity".into());
        assert!(authorize(CHART_WINDOW_LABEL, &btc).is_err());
    }
}

use std::sync::Mutex;

mod atomic_file;
mod autostart;
mod candle_history;
mod chart_window;
mod drawing_cloud;
mod drawing_github;
mod drawing_snapshot;
#[cfg(windows)]
mod game_compat;
mod market;
mod monitor_window;
mod system_metrics;
mod tray;

use tauri::{Manager, RunEvent, State, WebviewWindow, WindowEvent};

use chart_window::{hide_chart_window, ChartWindowState};
use monitor_window::{apply_window_behavior, place_near_top_right, MonitorLayoutState, UI_SCALE};
use tray::setup_tray;

const MAIN_WINDOW_LABEL: &str = "main";
const ABOUT_WINDOW_LABEL: &str = "about";
const SETTINGS_WINDOW_LABEL: &str = "settings";
const CHART_WINDOW_LABEL: &str = "chart";

fn hides_on_close(label: &str) -> bool {
    label == MAIN_WINDOW_LABEL
        || label == ABOUT_WINDOW_LABEL
        || label == SETTINGS_WINDOW_LABEL
        || label == CHART_WINDOW_LABEL
}

#[tauri::command]
fn get_system_metrics(
    window: WebviewWindow,
    metrics: State<'_, system_metrics::SystemMetricsState>,
) -> Result<system_metrics::SystemMetrics, String> {
    if window.label() != MAIN_WINDOW_LABEL {
        return Err("system metrics command called from an unexpected window".to_owned());
    }
    metrics.snapshot()
}

fn validate_temperature_settings(label: &str) -> Result<(), String> {
    if label != SETTINGS_WINDOW_LABEL {
        return Err("temperature settings command called from an unexpected window".into());
    }
    Ok(())
}

#[tauri::command]
fn get_temperature_status(
    window: WebviewWindow,
    metrics: State<'_, system_metrics::SystemMetricsState>,
) -> Result<system_metrics::TemperatureStatus, String> {
    validate_temperature_settings(window.label())?;
    metrics.temperature_status()
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app = tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .manage(autostart::AutostartAccess::default())
        .manage(system_metrics::SystemMetricsState::default())
        .manage(Mutex::new(MonitorLayoutState::default()))
        .manage(ChartWindowState::default())
        .manage(candle_history::HistoryDatabase::default())
        .manage(market::Market::new().expect("failed to initialize the market HTTP client"))
        .manage(market::history::HistoryRequests::default())
        .setup(|app| {
            autostart::migrate_existing(app.handle().clone());
            #[cfg(debug_assertions)]
            let helper_path = std::path::PathBuf::from(env!("CARGO_MANIFEST_DIR"))
                .join("resources/temperature-helper/CryptoTop.TemperatureHelper.exe");
            #[cfg(not(debug_assertions))]
            let helper_path = app
                .path()
                .resource_dir()?
                .join("temperature-helper/CryptoTop.TemperatureHelper.exe");
            system_metrics::start(
                &app.state::<system_metrics::SystemMetricsState>(),
                helper_path,
            )?;
            #[cfg(target_os = "macos")]
            app.set_activation_policy(tauri::ActivationPolicy::Accessory);

            setup_tray(app)?;

            for window in app.webview_windows().values() {
                window.set_zoom(UI_SCALE)?;
            }

            if let Some(window) = app.get_webview_window(MAIN_WINDOW_LABEL) {
                apply_window_behavior(&window).map_err(std::io::Error::other)?;
                place_near_top_right(&window);
            }
            Ok(())
        })
        .on_window_event(|window, event| match event {
            WindowEvent::Focused(true) if window.label() == MAIN_WINDOW_LABEL => {
                if let Some(webview_window) = window.app_handle().get_webview_window(window.label())
                {
                    let _ = apply_window_behavior(&webview_window);
                }
            }
            WindowEvent::CloseRequested { api, .. } if hides_on_close(window.label()) => {
                api.prevent_close();
                if window.label() == CHART_WINDOW_LABEL {
                    let _ = hide_chart_window(window.app_handle());
                } else {
                    let _ = window.hide();
                }
            }
            _ => {}
        })
        .invoke_handler(tauri::generate_handler![
            monitor_window::minimize_window,
            monitor_window::close_window,
            monitor_window::ensure_always_on_top,
            monitor_window::set_monitor_layout,
            monitor_window::resize_monitor_height,
            chart_window::show_chart_window,
            chart_window::get_chart_selection,
            chart_window::close_chart_window,
            chart_window::set_chart_title,
            chart_window::set_chart_fullscreen,
            candle_history::read_candle_history,
            candle_history::write_candle_history,
            candle_history::candle_migration_status,
            candle_history::import_candle_history,
            market::get_us_stock_session,
            market::start_market_feed,
            market::update_market_feed,
            market::catalog::market_catalog,
            market::catalog::market_backups,
            market::asset_info::fetch_asset_info,
            market::history::fetch_market_history,
            market::history::cancel_market_history,
            autostart::get_autostart_enabled,
            autostart::set_autostart_enabled,
            #[cfg(windows)]
            game_compat::get_game_compatibility,
            #[cfg(windows)]
            game_compat::set_game_compatibility,
            get_system_metrics,
            get_temperature_status,
            drawing_cloud::get_drawing_sync_config,
            drawing_cloud::set_drawing_sync_enabled,
            drawing_cloud::pull_drawing_cloud,
            drawing_cloud::push_drawing_cloud
        ])
        .build(tauri::generate_context!())
        .expect("failed to build the Crypto Top application");

    app.run(|app_handle, event| match event {
        RunEvent::Resumed => {
            if let Some(window) = app_handle.get_webview_window(MAIN_WINDOW_LABEL) {
                let _ = apply_window_behavior(&window);
            }
        }
        #[cfg(target_os = "macos")]
        RunEvent::Reopen { .. } if app_handle.state::<ChartWindowState>().is_open() => {
            if let Ok(chart) = chart_window::window(app_handle) {
                let _ = chart.unminimize();
                let _ = chart.show();
                let _ = chart.set_focus();
            }
        }
        _ => {}
    });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_managed_windows_hide_instead_of_closing() {
        assert!(hides_on_close("main"));
        assert!(hides_on_close("about"));
        assert!(hides_on_close("settings"));
        assert!(hides_on_close("chart"));
        assert!(!hides_on_close("unexpected"));
    }

    #[test]
    fn temperature_commands_are_settings_only() {
        assert!(validate_temperature_settings("settings").is_ok());
        for label in ["main", "about", "chart", "unexpected"] {
            assert!(validate_temperature_settings(label).is_err());
        }
    }
}

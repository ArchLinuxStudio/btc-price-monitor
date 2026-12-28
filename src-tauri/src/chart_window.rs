//! Chart selection, native positioning, and reusable chart window lifecycle.

use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex, MutexGuard,
};

use tauri::{AppHandle, Emitter, EventTarget, Manager, State, WebviewWindow};

use crate::{
    monitor_window::{apply_window_behavior, main_window, show_main_window},
    CHART_WINDOW_LABEL,
};

const CHART_SELECTION_EVENT: &str = "chart-selection-changed";
const MAX_CHART_SELECTION_BYTES: usize = 4096;

#[derive(Default)]
pub(crate) struct ChartWindowState {
    // An open chart remains open when minimized or hidden by the OS. Only the
    // explicit close paths clear this, so Dock activation cannot reopen it.
    open: AtomicBool,
    selection: Mutex<Option<String>>,
}

impl ChartWindowState {
    pub(crate) fn is_open(&self) -> bool {
        self.open.load(Ordering::Relaxed)
    }

    fn selection(&self) -> Result<MutexGuard<'_, Option<String>>, String> {
        self.selection
            .lock()
            .map_err(|_| "chart selection is unavailable".to_owned())
    }
}

pub(crate) fn window(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window(CHART_WINDOW_LABEL)
        .ok_or_else(|| "chart window is unavailable".to_owned())
}

fn validate_chart_window(label: &str) -> Result<(), String> {
    if label != CHART_WINDOW_LABEL {
        return Err("chart window command called from an unexpected window".to_owned());
    }
    Ok(())
}

fn validate_chart_title(title: &str) -> Result<(), String> {
    if title.trim().is_empty() || title.len() > 512 || title.chars().any(char::is_control) {
        return Err("invalid chart title".to_owned());
    }
    Ok(())
}

fn chart_fullscreen_change(current: bool, requested: Option<bool>) -> Option<bool> {
    let next = requested.unwrap_or(!current);
    (next != current).then_some(next)
}

// Use the native state so system fullscreen controls and F11 stay in sync.
// Escape needs the previous state to decide whether it should also close the chart.
fn update_chart_fullscreen(chart: &WebviewWindow, requested: Option<bool>) -> tauri::Result<bool> {
    let was_fullscreen = chart.is_fullscreen()?;
    if let Some(next) = chart_fullscreen_change(was_fullscreen, requested) {
        chart.set_fullscreen(next)?;
    }
    Ok(was_fullscreen)
}

pub(crate) fn hide_chart_window(app: &AppHandle) -> Result<(), String> {
    let chart = window(app)?;
    // A failed fullscreen transition must not block the native close-to-hide path.
    let _ = update_chart_fullscreen(&chart, Some(false));
    chart.hide().map_err(|error| error.to_string())?;
    app.state::<ChartWindowState>()
        .open
        .store(false, Ordering::Relaxed);
    #[cfg(target_os = "macos")]
    app.set_activation_policy(tauri::ActivationPolicy::Accessory)
        .map_err(|error| error.to_string())?;
    show_main_window(app)
}

fn validate_chart_selection(selection_json: &str) -> Result<(), String> {
    if selection_json.is_empty() {
        return Err("chart selection is empty".to_owned());
    }
    if selection_json.len() > MAX_CHART_SELECTION_BYTES {
        return Err("chart selection exceeds 4096 bytes".to_owned());
    }
    Ok(())
}

// A maximized window must be restored before moving, then maximized after showing.
fn place_chart_on_primary_monitor(chart: &WebviewWindow, was_open: bool) -> tauri::Result<bool> {
    let Some(primary) = chart.primary_monitor()? else {
        // Some window managers do not designate a primary monitor.
        return Ok(false);
    };
    // A hidden GTK window may report the primary monitor regardless of its saved position.
    if was_open
        && chart
            .current_monitor()?
            .is_some_and(|current| current.position() == primary.position())
    {
        return Ok(false);
    }

    // Leave fullscreen before moving a secondary or previously hidden window.
    // An open chart already on the primary display keeps its mode above.
    update_chart_fullscreen(chart, Some(false))?;
    let was_maximized = chart.is_maximized()?;
    if was_maximized {
        chart.unmaximize()?;
    }
    let position = primary.work_area().position;
    // Cocoa and GTK accept desktop positions in logical coordinates. Convert using
    // the target display's scale, since the chart may still be on another display.
    #[cfg(any(target_os = "macos", target_os = "linux"))]
    let position = position.to_logical::<f64>(primary.scale_factor());
    chart.set_position(position)?;
    Ok(was_maximized)
}

#[tauri::command]
pub(crate) fn show_chart_window(
    app: AppHandle,
    state: State<'_, ChartWindowState>,
    selection_json: String,
) -> Result<(), String> {
    validate_chart_selection(&selection_json)?;
    let chart = window(&app)?;
    let was_open = state.is_open();
    *state.selection()? = Some(selection_json.clone());

    chart.unminimize().map_err(|error| error.to_string())?;
    let restore_maximized =
        place_chart_on_primary_monitor(&chart, was_open).map_err(|error| error.to_string())?;
    chart.show().map_err(|error| error.to_string())?;
    state.open.store(true, Ordering::Relaxed);
    #[cfg(target_os = "macos")]
    app.set_activation_policy(tauri::ActivationPolicy::Regular)
        .map_err(|error| error.to_string())?;
    if !was_open || restore_maximized {
        #[cfg(target_os = "macos")]
        {
            // Tao queues the Cocoa restore and move. Request zoom after both have run.
            let chart = chart.clone();
            dispatch2::DispatchQueue::main().exec_async(move || {
                if chart.state::<ChartWindowState>().is_open() {
                    let _ = chart.maximize();
                }
            });
        }
        #[cfg(not(target_os = "macos"))]
        chart.maximize().map_err(|error| error.to_string())?;
    }
    if let Ok(main) = main_window(&app) {
        let _ = apply_window_behavior(&main);
    }
    app.emit_to(
        EventTarget::webview_window(CHART_WINDOW_LABEL),
        CHART_SELECTION_EVENT,
        selection_json,
    )
    .map_err(|error| error.to_string())?;
    chart.set_focus().map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) fn get_chart_selection(
    state: State<'_, ChartWindowState>,
) -> Result<Option<String>, String> {
    Ok(state.selection()?.clone())
}

#[tauri::command]
pub(crate) fn close_chart_window(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    validate_chart_window(window.label())?;
    hide_chart_window(&app)
}

#[tauri::command]
pub(crate) fn set_chart_title(window: WebviewWindow, title: String) -> Result<(), String> {
    validate_chart_window(window.label())?;
    validate_chart_title(&title)?;
    window.set_title(&title).map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) fn set_chart_fullscreen(
    window: WebviewWindow,
    fullscreen: Option<bool>,
) -> Result<bool, String> {
    validate_chart_window(window.label())?;
    update_chart_fullscreen(&window, fullscreen).map_err(|error| error.to_string())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chart_selection_is_bounded_by_utf8_bytes() {
        assert!(validate_chart_selection("{}").is_ok());
        assert!(validate_chart_selection("").is_err());
        assert!(validate_chart_selection(&"a".repeat(MAX_CHART_SELECTION_BYTES)).is_ok());
        assert!(validate_chart_selection(&"a".repeat(MAX_CHART_SELECTION_BYTES + 1)).is_err());
        assert!(validate_chart_selection(&"币".repeat(MAX_CHART_SELECTION_BYTES / 3)).is_ok());
        assert!(validate_chart_selection(&"币".repeat(MAX_CHART_SELECTION_BYTES / 3 + 1)).is_err());
    }

    #[test]
    fn chart_window_controls_reject_other_windows() {
        assert!(validate_chart_window("chart").is_ok());
        for label in ["main", "about", "settings", "unexpected", ""] {
            assert!(validate_chart_window(label).is_err());
        }
    }

    #[test]
    fn chart_title_is_bounded_single_line_text() {
        assert!(validate_chart_title("ETHUSDT.P 2,450.00 · 以太坊 · OKX").is_ok());
        assert!(validate_chart_title(&"a".repeat(512)).is_ok());
        assert!(validate_chart_title(&"币".repeat(171)).is_err());
        for invalid in ["", " ", "\0", "BTC\nUSD", "BTC\rUSD"] {
            assert!(validate_chart_title(invalid).is_err());
        }
    }

    #[test]
    fn chart_fullscreen_toggles_for_f11_and_only_exits_for_escape() {
        assert_eq!(chart_fullscreen_change(false, None), Some(true));
        assert_eq!(chart_fullscreen_change(true, None), Some(false));
        assert_eq!(chart_fullscreen_change(true, Some(false)), Some(false));
        assert_eq!(chart_fullscreen_change(false, Some(false)), None);
        assert_eq!(chart_fullscreen_change(false, Some(true)), Some(true));
        assert_eq!(chart_fullscreen_change(true, Some(true)), None);
    }
}

use std::sync::{
    atomic::{AtomicBool, Ordering},
    Mutex,
};

mod atomic_file;
mod autostart;
mod drawing_cloud;
mod drawing_github;
mod system_metrics;

use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Emitter, EventTarget, LogicalSize, Manager, PhysicalPosition, RunEvent, State,
    WebviewWindow, WindowEvent,
};

const MAIN_WINDOW_LABEL: &str = "main";
const ABOUT_WINDOW_LABEL: &str = "about";
const SETTINGS_WINDOW_LABEL: &str = "settings";
const CHART_WINDOW_LABEL: &str = "chart";
const CHART_SELECTION_EVENT: &str = "chart-selection-changed";
const MAX_CHART_SELECTION_BYTES: usize = 4096;
const MONITOR_WIDTH: u32 = 208;
const MONITOR_MIN_HEIGHT: u32 = 92;
const SYSTEM_METRICS_HEIGHT: u32 = 44;
const SECTION_HEADER_HEIGHT: u32 = 24;
const MONITOR_MANAGEMENT_MAX_HEIGHT: u32 = 170;

#[derive(Debug, Default, Clone, Copy)]
struct MonitorLayoutState {
    management_open: bool,
    quote_height: Option<u32>,
    pending_fit_rows: Option<(u32, u32)>,
}

#[derive(Default)]
struct ChartWindowState {
    // An open chart remains open when minimized or hidden by the OS. Only the
    // explicit close paths clear this, so Dock activation cannot reopen it.
    open: AtomicBool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TrayAction {
    ShowMain,
    HideMain,
    ShowAbout,
    ShowSettings,
    Quit,
}

fn quote_content_height(row_count: u32, section_count: u32) -> u32 {
    // A completely collapsed watchlist needs only its headers. For an empty
    // watchlist the frontend counts the Add button as a visible row.
    let rows = if section_count == 0 {
        row_count.max(1)
    } else {
        row_count
    };
    (26 + SYSTEM_METRICS_HEIGHT)
        .saturating_add(33u32.saturating_mul(rows))
        .saturating_add(SECTION_HEADER_HEIGHT.saturating_mul(section_count))
}

fn quote_height(
    row_count: u32,
    section_count: u32,
    requested_height: u32,
    available_height: u32,
) -> u32 {
    let available_height = available_height.max(MONITOR_MIN_HEIGHT);
    let maximum_height = quote_content_height(row_count, section_count).min(available_height);
    // Small lists have no resize handle. Until the work area is known, keep
    // even a long list of empty headers within the compact startup size.
    let minimum_height = if row_count <= 4 && available_height != u32::MAX {
        maximum_height
    } else {
        maximum_height.min(quote_content_height(4, 0))
    };
    requested_height.clamp(minimum_height, maximum_height)
}

impl MonitorLayoutState {
    fn layout_quotes(
        &mut self,
        row_count: u32,
        section_count: u32,
        available_height: u32,
        fit_to_contents: bool,
    ) -> u32 {
        let fit = self.quote_height.is_none() || fit_to_contents || self.pending_fit_rows.is_some();
        let requested = if fit && available_height != u32::MAX {
            quote_content_height(row_count, section_count)
        } else {
            self.quote_height.unwrap_or(MONITOR_MIN_HEIGHT)
        };
        let height = quote_height(row_count, section_count, requested, available_height);
        self.quote_height = Some(height);
        self.pending_fit_rows =
            (fit && available_height == u32::MAX).then_some((row_count, section_count));
        height
    }

    fn record_manual_height(&mut self, height: u32) {
        self.quote_height = Some(height);
        self.pending_fit_rows = None;
    }
}

fn management_height(item_count: u32) -> u32 {
    let visible_items = item_count.clamp(1, 4);
    (58 + 28 * visible_items).clamp(MONITOR_MIN_HEIGHT, MONITOR_MANAGEMENT_MAX_HEIGHT)
}

fn set_monitor_size(window: &WebviewWindow, height: u32) -> Result<(), String> {
    window
        .set_size(LogicalSize::new(
            f64::from(MONITOR_WIDTH),
            f64::from(height),
        ))
        .map_err(|error| error.to_string())
}

fn logical_available_height(
    work_area_top: i32,
    work_area_height: u32,
    window_top: i32,
    scale_factor: f64,
) -> u32 {
    if work_area_height == 0 || !scale_factor.is_finite() || scale_factor <= 0.0 {
        return u32::MAX;
    }

    let window_top = window_top.max(work_area_top);
    let work_area_bottom = i64::from(work_area_top) + i64::from(work_area_height);
    let available_physical_height = work_area_bottom
        .saturating_sub(i64::from(window_top))
        .max(0) as u64;
    ((available_physical_height as f64 / scale_factor).floor() as u32).max(MONITOR_MIN_HEIGHT)
}

fn available_quote_height(window: &WebviewWindow) -> u32 {
    let monitor = window
        .current_monitor()
        .ok()
        .flatten()
        .or_else(|| window.primary_monitor().ok().flatten());
    let Some(monitor) = monitor else {
        return u32::MAX;
    };

    let work_area = monitor.work_area();
    let window_top = window
        .outer_position()
        .map(|position| position.y)
        .unwrap_or(work_area.position.y);
    logical_available_height(
        work_area.position.y,
        work_area.size.height,
        window_top,
        monitor.scale_factor(),
    )
}

fn apply_window_behavior(window: &WebviewWindow) -> Result<(), String> {
    window
        .set_always_on_top(true)
        .map_err(|error| error.to_string())?;

    #[cfg(any(target_os = "windows", target_os = "linux"))]
    window
        .set_skip_taskbar(true)
        .map_err(|error| error.to_string())?;

    #[cfg(any(target_os = "macos", target_os = "linux"))]
    window
        .set_visible_on_all_workspaces(true)
        .map_err(|error| error.to_string())?;

    Ok(())
}

fn place_near_top_right(window: &WebviewWindow) {
    let Ok(Some(monitor)) = window.primary_monitor() else {
        return;
    };
    let Ok(window_size) = window.outer_size() else {
        return;
    };

    let work_area = monitor.work_area();
    let padding = (16.0 * monitor.scale_factor()).round() as i32;
    let available_width = work_area.size.width.saturating_sub(window_size.width) as i32;
    let x = work_area.position.x + (available_width - padding).max(0);
    let y = work_area.position.y + padding;
    let _ = window.set_position(PhysicalPosition::new(x, y));
}

fn main_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window(MAIN_WINDOW_LABEL)
        .ok_or_else(|| "main window is unavailable".to_owned())
}

fn about_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window(ABOUT_WINDOW_LABEL)
        .ok_or_else(|| "about window is unavailable".to_owned())
}

fn chart_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window(CHART_WINDOW_LABEL)
        .ok_or_else(|| "chart window is unavailable".to_owned())
}

fn validate_chart_window(label: &str) -> Result<(), String> {
    if label != CHART_WINDOW_LABEL {
        return Err("chart window command called from an unexpected window".to_owned());
    }
    Ok(())
}

fn hide_chart_window(app: &AppHandle) -> Result<(), String> {
    chart_window(app)?
        .hide()
        .map_err(|error| error.to_string())?;
    app.state::<ChartWindowState>()
        .open
        .store(false, Ordering::Relaxed);
    #[cfg(target_os = "macos")]
    app.set_activation_policy(tauri::ActivationPolicy::Accessory)
        .map_err(|error| error.to_string())?;
    show_main_window(app)
}

fn show_main_window(app: &AppHandle) -> Result<(), String> {
    let window = main_window(app)?;
    window.show().map_err(|error| error.to_string())?;
    window.unminimize().map_err(|error| error.to_string())?;
    apply_window_behavior(&window)?;
    window.set_focus().map_err(|error| error.to_string())
}

fn hide_main_window(app: &AppHandle) -> Result<(), String> {
    main_window(app)?.hide().map_err(|error| error.to_string())
}

fn show_about_window(app: &AppHandle) -> Result<(), String> {
    let window = about_window(app)?;
    window.unminimize().map_err(|error| error.to_string())?;
    window.center().map_err(|error| error.to_string())?;
    window.show().map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())
}

fn show_settings_window(app: &AppHandle) -> Result<(), String> {
    let window = app
        .get_webview_window(SETTINGS_WINDOW_LABEL)
        .ok_or_else(|| "settings window is unavailable".to_owned())?;
    window.unminimize().map_err(|error| error.to_string())?;
    window.center().map_err(|error| error.to_string())?;
    window.show().map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())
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

fn hides_on_close(label: &str) -> bool {
    label == MAIN_WINDOW_LABEL
        || label == ABOUT_WINDOW_LABEL
        || label == SETTINGS_WINDOW_LABEL
        || label == CHART_WINDOW_LABEL
}

fn tray_action(id: &str) -> Option<TrayAction> {
    match id {
        "show-window" => Some(TrayAction::ShowMain),
        "hide-window" => Some(TrayAction::HideMain),
        "about" => Some(TrayAction::ShowAbout),
        "settings" => Some(TrayAction::ShowSettings),
        "quit" => Some(TrayAction::Quit),
        _ => None,
    }
}

fn setup_tray(app: &tauri::App) -> tauri::Result<()> {
    let show_item = MenuItem::with_id(app, "show-window", "显示窗口", true, None::<&str>)?;
    let hide_item = MenuItem::with_id(app, "hide-window", "隐藏窗口", true, None::<&str>)?;
    let window_separator = PredefinedMenuItem::separator(app)?;
    let settings_item = MenuItem::with_id(app, "settings", "设置", true, None::<&str>)?;
    let about_item = MenuItem::with_id(app, "about", "关于 Crypto Top", true, None::<&str>)?;
    let quit_separator = PredefinedMenuItem::separator(app)?;
    let quit_item = MenuItem::with_id(app, "quit", "退出 Crypto Top", true, None::<&str>)?;
    let menu = Menu::with_items(
        app,
        &[
            &show_item,
            &hide_item,
            &window_separator,
            &settings_item,
            &about_item,
            &quit_separator,
            &quit_item,
        ],
    )?;

    let mut builder = TrayIconBuilder::with_id("crypto-top-tray")
        .menu(&menu)
        .show_menu_on_left_click(false)
        .on_menu_event(|app, event| match tray_action(event.id().as_ref()) {
            Some(TrayAction::ShowMain) => {
                let _ = show_main_window(app);
            }
            Some(TrayAction::HideMain) => {
                let _ = hide_main_window(app);
            }
            Some(TrayAction::ShowAbout) => {
                let _ = show_about_window(app);
            }
            Some(TrayAction::ShowSettings) => {
                let _ = show_settings_window(app);
            }
            Some(TrayAction::Quit) => app.exit(0),
            None => {}
        })
        .on_tray_icon_event(|tray, event| {
            if let TrayIconEvent::Click {
                button: MouseButton::Left,
                button_state: MouseButtonState::Up,
                ..
            } = event
            {
                let _ = show_main_window(tray.app_handle());
            }
        });

    if let Some(icon) = app.default_window_icon() {
        builder = builder.icon(icon.clone());
    }

    builder.build(app)?;
    Ok(())
}

#[tauri::command]
fn minimize_window(window: WebviewWindow) -> Result<(), String> {
    window.hide().map_err(|error| error.to_string())
}

#[tauri::command]
fn close_window(window: WebviewWindow) -> Result<(), String> {
    window.hide().map_err(|error| error.to_string())
}

#[tauri::command]
fn ensure_always_on_top(
    window: WebviewWindow,
    layout_state: State<'_, Mutex<MonitorLayoutState>>,
) -> Result<(), String> {
    // Login can start the monitor before the desktop has a usable work area.
    // Use the existing window maintenance tick only while a fit is outstanding.
    let mut state = layout_state
        .lock()
        .map_err(|_| "monitor layout state is unavailable".to_owned())?;
    if let Some((rows, sections)) = state.pending_fit_rows.filter(|_| !state.management_open) {
        let available = available_quote_height(&window);
        if available != u32::MAX {
            let mut next = *state;
            let height = next.layout_quotes(rows, sections, available, true);
            set_monitor_size(&window, height)?;
            *state = next;
        }
    }
    drop(state);
    apply_window_behavior(&window)
}

#[tauri::command]
fn set_monitor_layout(
    window: WebviewWindow,
    layout_state: State<'_, Mutex<MonitorLayoutState>>,
    row_count: u32,
    section_count: u32,
    management_open: bool,
    item_count: u32,
    fit_to_contents: Option<bool>,
) -> Result<(), String> {
    let available_height = available_quote_height(&window);
    let mut state = layout_state
        .lock()
        .map_err(|_| "monitor layout state is unavailable".to_owned())?;
    let mut next = *state;
    next.management_open = management_open;
    let height = if management_open {
        management_height(item_count)
    } else {
        next.layout_quotes(
            row_count,
            section_count,
            available_height,
            fit_to_contents.unwrap_or(false),
        )
    };
    set_monitor_size(&window, height)?;
    *state = next;
    drop(state);
    apply_window_behavior(&window)
}

#[tauri::command]
fn resize_monitor_height(
    window: WebviewWindow,
    layout_state: State<'_, Mutex<MonitorLayoutState>>,
    row_count: u32,
    section_count: u32,
    requested_height: u32,
) -> Result<u32, String> {
    let available_height = available_quote_height(&window);
    let mut state = layout_state
        .lock()
        .map_err(|_| "monitor layout state is unavailable".to_owned())?;
    if state.management_open {
        return Err("monitor height cannot be dragged while management is open".to_owned());
    }

    let height = quote_height(row_count, section_count, requested_height, available_height);
    set_monitor_size(&window, height)?;
    state.record_manual_height(height);
    Ok(height)
}

#[tauri::command]
fn show_chart_window(
    app: AppHandle,
    chart_selection: State<'_, Mutex<Option<String>>>,
    selection_json: String,
) -> Result<(), String> {
    validate_chart_selection(&selection_json)?;
    let chart = chart_window(&app)?;
    let was_open = app.state::<ChartWindowState>().open.load(Ordering::Relaxed);

    {
        let mut selection = chart_selection
            .lock()
            .map_err(|_| "chart selection is unavailable".to_owned())?;
        *selection = Some(selection_json.clone());
    }

    chart.unminimize().map_err(|error| error.to_string())?;
    let restore_maximized =
        place_chart_on_primary_monitor(&chart, was_open).map_err(|error| error.to_string())?;
    chart.show().map_err(|error| error.to_string())?;
    app.state::<ChartWindowState>()
        .open
        .store(true, Ordering::Relaxed);
    #[cfg(target_os = "macos")]
    app.set_activation_policy(tauri::ActivationPolicy::Regular)
        .map_err(|error| error.to_string())?;
    if !was_open || restore_maximized {
        #[cfg(target_os = "macos")]
        {
            // Tao queues the Cocoa restore and move. Request zoom after both have run.
            let chart = chart.clone();
            dispatch2::DispatchQueue::main().exec_async(move || {
                if chart
                    .state::<ChartWindowState>()
                    .open
                    .load(Ordering::Relaxed)
                {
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
fn get_chart_selection(
    chart_selection: State<'_, Mutex<Option<String>>>,
) -> Result<Option<String>, String> {
    chart_selection
        .lock()
        .map(|selection| selection.clone())
        .map_err(|_| "chart selection is unavailable".to_owned())
}

#[tauri::command]
fn close_chart_window(app: AppHandle, window: WebviewWindow) -> Result<(), String> {
    validate_chart_window(window.label())?;
    hide_chart_window(&app)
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
        .manage(Mutex::new(None::<String>))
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
            minimize_window,
            close_window,
            ensure_always_on_top,
            set_monitor_layout,
            resize_monitor_height,
            show_chart_window,
            get_chart_selection,
            close_chart_window,
            autostart::get_autostart_enabled,
            autostart::set_autostart_enabled,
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
        RunEvent::Reopen { .. }
            if app_handle
                .state::<ChartWindowState>()
                .open
                .load(Ordering::Relaxed) =>
        {
            if let Ok(chart) = chart_window(app_handle) {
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
    use super::{
        hides_on_close, logical_available_height, management_height, quote_content_height,
        quote_height, tray_action, validate_chart_selection, validate_chart_window,
        validate_temperature_settings, MonitorLayoutState, TrayAction, MAX_CHART_SELECTION_BYTES,
        MONITOR_MANAGEMENT_MAX_HEIGHT, MONITOR_MIN_HEIGHT,
    };

    #[test]
    fn startup_height_fits_the_restored_watchlist_within_the_work_area() {
        for (rows, height) in [
            (0, 103),
            (1, 103),
            (2, 136),
            (3, 169),
            (4, 202),
            (5, 235),
            (8, 334),
            (u32::MAX, 900),
        ] {
            assert_eq!(
                MonitorLayoutState::default().layout_quotes(rows, 0, 900, false),
                height
            );
        }
        assert_eq!(
            MonitorLayoutState::default().layout_quotes(8, 0, 241, false),
            241
        );
    }

    #[test]
    fn startup_height_retries_with_the_latest_rows_unless_manually_resized() {
        let mut state = MonitorLayoutState::default();
        assert_eq!(state.layout_quotes(8, 0, u32::MAX, false), 202);
        assert_eq!(state.pending_fit_rows, Some((8, 0)));
        assert_eq!(state.layout_quotes(7, 0, u32::MAX, false), 202);
        assert_eq!(state.pending_fit_rows, Some((7, 0)));
        let mut manually_resized = state;
        manually_resized.record_manual_height(215);
        assert_eq!(manually_resized.pending_fit_rows, None);
        assert_eq!(manually_resized.layout_quotes(7, 0, 900, false), 215);
        assert_eq!(state.layout_quotes(7, 0, 900, false), 301);
        assert_eq!(state.pending_fit_rows, None);
    }

    #[test]
    fn adding_fits_quote_height_to_content_within_the_work_area() {
        let mut state = MonitorLayoutState::default();
        assert_eq!(state.layout_quotes(4, 0, 900, false), 202);
        assert_eq!(state.layout_quotes(5, 0, 900, true), 235);
        state.record_manual_height(214);
        assert_eq!(state.layout_quotes(5, 0, 900, false), 214);
        assert_eq!(state.layout_quotes(6, 0, 900, true), 268);
        assert_eq!(state.layout_quotes(8, 0, u32::MAX, true), 268);
        assert_eq!(state.layout_quotes(8, 0, 241, false), 241);
        assert_eq!(state.layout_quotes(1, 0, 900, true), 103);
        assert_eq!(state.layout_quotes(u32::MAX, 0, 900, true), 900);
    }

    #[test]
    fn dragged_quote_height_is_clamped_to_auto_and_content_bounds() {
        assert_eq!(quote_height(0, 0, 400, 900), 103);
        assert_eq!(quote_height(1, 0, 136, 900), 103);
        assert_eq!(quote_height(4, 0, MONITOR_MIN_HEIGHT, 900), 202);
        assert_eq!(quote_height(5, 0, MONITOR_MIN_HEIGHT, 900), 202);
        assert_eq!(quote_height(5, 0, 214, 900), 214);
        assert_eq!(quote_height(5, 0, u32::MAX, 900), 235);
        assert_eq!(quote_height(8, 0, u32::MAX, 900), 334);
        assert_eq!(quote_height(9, 0, u32::MAX, 900), 367);
        assert_eq!(quote_height(4, 0, 202, 170), 170);
        assert_eq!(quote_height(2, 0, 136, 110), 110);
        assert_eq!(quote_height(40, 0, u32::MAX, 900), 900);
        assert_eq!(quote_height(u32::MAX, 0, u32::MAX, 900), 900);
        assert_eq!(quote_content_height(u32::MAX, 0), u32::MAX);
    }

    #[test]
    fn section_headers_fit_alongside_visible_quotes_even_when_all_are_collapsed() {
        let mut state = MonitorLayoutState::default();
        assert_eq!(state.layout_quotes(2, 1, 900, false), 160);
        assert_eq!(state.layout_quotes(0, 1, 900, false), 94);
        assert_eq!(state.layout_quotes(1, 1, 900, false), 127);
        assert_eq!(state.layout_quotes(0, 2, 900, false), 118);
        assert_eq!(state.layout_quotes(4, 2, 900, false), 250);
        assert_eq!(state.layout_quotes(5, 2, 900, true), 283);
        state.record_manual_height(219);
        assert_eq!(state.layout_quotes(5, 2, 900, false), 219);
        assert_eq!(state.layout_quotes(6, 2, 900, true), 316);
        assert_eq!(quote_height(5, 2, 0, 900), 202);
        assert_eq!(quote_height(5, 2, 400, 900), 283);
        assert_eq!(quote_height(4, 2, 0, 207), 207);
        assert_eq!(quote_height(0, 1, 0, 0), MONITOR_MIN_HEIGHT);
        assert_eq!(quote_content_height(0, u32::MAX), u32::MAX);
        assert_eq!(quote_height(u32::MAX, u32::MAX, u32::MAX, 900), 900);
    }

    #[test]
    fn delayed_work_area_fit_preserves_header_count_without_expanding_unbounded() {
        let mut state = MonitorLayoutState::default();
        assert_eq!(state.layout_quotes(0, u32::MAX, u32::MAX, false), 202);
        assert_eq!(state.layout_quotes(3, 6, u32::MAX, false), 202);
        let (rows, sections) = state.pending_fit_rows.unwrap();
        assert_eq!((rows, sections), (3, 6));
        assert_eq!(state.layout_quotes(rows, sections, 900, false), 313);
        assert_eq!(state.pending_fit_rows, None);
    }

    #[test]
    fn available_height_respects_window_position_work_area_and_scale() {
        assert_eq!(logical_available_height(0, 1080, 16, 1.0), 1064);
        assert_eq!(logical_available_height(-1440, 1440, -1424, 1.0), 1424);
        assert_eq!(logical_available_height(0, 1350, 20, 1.25), 1064);
        assert_eq!(logical_available_height(0, 1080, -100, 1.0), 1080);
        assert_eq!(logical_available_height(0, 1080, 1200, 1.0), 92);
        assert_eq!(logical_available_height(0, 1080, 16, 0.0), u32::MAX);
        assert_eq!(logical_available_height(0, 0, 16, 1.0), u32::MAX);
    }

    #[test]
    fn management_layout_height_is_clamped_to_one_through_four_items() {
        assert_eq!(management_height(0), MONITOR_MIN_HEIGHT);
        assert_eq!(management_height(1), MONITOR_MIN_HEIGHT);
        assert_eq!(management_height(2), 114);
        assert_eq!(management_height(3), 142);
        assert_eq!(management_height(4), MONITOR_MANAGEMENT_MAX_HEIGHT);
        assert_eq!(management_height(5), MONITOR_MANAGEMENT_MAX_HEIGHT);
        assert_eq!(management_height(u32::MAX), MONITOR_MANAGEMENT_MAX_HEIGHT);
    }

    #[test]
    fn only_managed_windows_hide_instead_of_closing() {
        assert!(hides_on_close("main"));
        assert!(hides_on_close("about"));
        assert!(hides_on_close("settings"));
        assert!(hides_on_close("chart"));
        assert!(!hides_on_close("unexpected"));
    }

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
    fn tray_menu_ids_route_to_the_expected_actions() {
        assert_eq!(tray_action("show-window"), Some(TrayAction::ShowMain));
        assert_eq!(tray_action("hide-window"), Some(TrayAction::HideMain));
        assert_eq!(tray_action("about"), Some(TrayAction::ShowAbout));
        assert_eq!(tray_action("settings"), Some(TrayAction::ShowSettings));
        assert_eq!(tray_action("quit"), Some(TrayAction::Quit));
        assert_eq!(tray_action("unexpected"), None);
    }

    #[test]
    fn temperature_commands_are_settings_only() {
        assert!(validate_temperature_settings("settings").is_ok());
        for label in ["main", "about", "chart", "unexpected"] {
            assert!(validate_temperature_settings(label).is_err());
        }
    }
}

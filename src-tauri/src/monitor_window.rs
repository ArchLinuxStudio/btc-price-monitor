//! Compact monitor window operations and layout commands.

mod layout;
#[cfg(windows)]
mod topmost;

use std::sync::Mutex;

use tauri::{AppHandle, Manager, PhysicalPosition, State, WebviewWindow};

use crate::MAIN_WINDOW_LABEL;
use layout::{logical_available_height, monitor_size, quote_height};
pub(crate) use layout::{MonitorLayoutState, UI_SCALE};

/// Setup runs on the HWND's owner thread. The monitor is hidden and reused for
/// the lifetime of the process, so never replace a successfully installed timer.
#[cfg(windows)]
fn ensure_topmost_watch(window: &WebviewWindow) {
    use std::sync::atomic::{AtomicBool, Ordering};

    static STARTED: AtomicBool = AtomicBool::new(false);
    if STARTED.load(Ordering::Relaxed) || window.label() != MAIN_WINDOW_LABEL {
        return;
    }
    if let Ok(hwnd) = window.hwnd() {
        if topmost::start(hwnd) {
            STARTED.store(true, Ordering::Relaxed);
        } else {
            // Fall back to the existing maintenance tick and retry registration.
            topmost::maintain(hwnd);
        }
    }
}

fn set_monitor_size(window: &WebviewWindow, height: u32) -> Result<(), String> {
    window
        .set_size(monitor_size(height))
        .map_err(|error| error.to_string())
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
        monitor.scale_factor() * UI_SCALE,
    )
}

pub(crate) fn apply_window_behavior(window: &WebviewWindow) -> Result<(), String> {
    window
        .set_always_on_top(true)
        .map_err(|error| error.to_string())?;

    #[cfg(windows)]
    ensure_topmost_watch(window);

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

pub(crate) fn place_near_top_right(window: &WebviewWindow) {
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

pub(crate) fn main_window(app: &AppHandle) -> Result<WebviewWindow, String> {
    app.get_webview_window(MAIN_WINDOW_LABEL)
        .ok_or_else(|| "main window is unavailable".to_owned())
}

pub(crate) fn show_main_window(app: &AppHandle) -> Result<(), String> {
    let window = main_window(app)?;
    window.show().map_err(|error| error.to_string())?;
    window.unminimize().map_err(|error| error.to_string())?;
    apply_window_behavior(&window)?;
    window.set_focus().map_err(|error| error.to_string())
}

pub(crate) fn hide_main_window(app: &AppHandle) -> Result<(), String> {
    main_window(app)?.hide().map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) fn minimize_window(window: WebviewWindow) -> Result<(), String> {
    window.hide().map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) fn close_window(window: WebviewWindow) -> Result<(), String> {
    window.hide().map_err(|error| error.to_string())
}

#[tauri::command]
pub(crate) fn ensure_always_on_top(
    window: WebviewWindow,
    layout_state: State<'_, Mutex<MonitorLayoutState>>,
) -> Result<(), String> {
    // Login can start the monitor before the desktop has a usable work area.
    // Use the existing window maintenance tick only while a fit is outstanding.
    let mut state = layout_state
        .lock()
        .map_err(|_| "monitor layout state is unavailable".to_owned())?;
    if let Some((rows, sections)) = state.pending_fit() {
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
pub(crate) fn set_monitor_layout(
    window: WebviewWindow,
    layout_state: State<'_, Mutex<MonitorLayoutState>>,
    row_count: u32,
    section_count: u32,
    management_open: bool,
    fit_to_contents: Option<bool>,
) -> Result<(), String> {
    let available_height = available_quote_height(&window);
    let mut state = layout_state
        .lock()
        .map_err(|_| "monitor layout state is unavailable".to_owned())?;
    let mut next = *state;
    if let Some(height) = next.layout_height(
        management_open,
        row_count,
        section_count,
        available_height,
        fit_to_contents.unwrap_or(false),
    ) {
        set_monitor_size(&window, height)?;
    }
    *state = next;
    drop(state);
    apply_window_behavior(&window)
}

#[tauri::command]
pub(crate) fn resize_monitor_height(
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
    if state.management_open() {
        return Err("monitor height cannot be dragged while management is open".to_owned());
    }

    let height = quote_height(row_count, section_count, requested_height, available_height);
    set_monitor_size(&window, height)?;
    state.record_manual_height(height);
    Ok(height)
}

//! Tray menu routing and auxiliary windows.

use tauri::{
    menu::{Menu, MenuItem, PredefinedMenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    AppHandle, Manager,
};

use crate::{
    monitor_window::{hide_main_window, show_main_window},
    ABOUT_WINDOW_LABEL, SETTINGS_WINDOW_LABEL,
};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TrayAction {
    ShowMain,
    HideMain,
    ShowAbout,
    ShowSettings,
    Quit,
}

fn show_centered_window(app: &AppHandle, label: &str) -> Result<(), String> {
    let window = app
        .get_webview_window(label)
        .ok_or_else(|| format!("{label} window is unavailable"))?;
    window.unminimize().map_err(|error| error.to_string())?;
    window.center().map_err(|error| error.to_string())?;
    window.show().map_err(|error| error.to_string())?;
    window.set_focus().map_err(|error| error.to_string())
}

fn show_about_window(app: &AppHandle) -> Result<(), String> {
    show_centered_window(app, ABOUT_WINDOW_LABEL)
}

fn show_settings_window(app: &AppHandle) -> Result<(), String> {
    show_centered_window(app, SETTINGS_WINDOW_LABEL)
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

pub(crate) fn setup_tray(app: &tauri::App) -> tauri::Result<()> {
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn tray_menu_ids_route_to_the_expected_actions() {
        assert_eq!(tray_action("show-window"), Some(TrayAction::ShowMain));
        assert_eq!(tray_action("hide-window"), Some(TrayAction::HideMain));
        assert_eq!(tray_action("about"), Some(TrayAction::ShowAbout));
        assert_eq!(tray_action("settings"), Some(TrayAction::ShowSettings));
        assert_eq!(tray_action("quit"), Some(TrayAction::Quit));
        assert_eq!(tray_action("unexpected"), None);
    }
}

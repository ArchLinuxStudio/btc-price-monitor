//! On-demand discovery. No hooks or background process monitor. Only candidate
//! basenames leave this module; window titles and installation paths stay private.
use std::collections::BTreeSet;
use windows::{
    core::{BOOL, PWSTR},
    Win32::{
        Foundation::{CloseHandle, HWND, LPARAM, RECT},
        Graphics::Gdi::{
            GetMonitorInfoW, MonitorFromWindow, MONITORINFO, MONITOR_DEFAULTTONEAREST,
        },
        System::Threading::{
            OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32,
            PROCESS_QUERY_LIMITED_INFORMATION,
        },
        UI::WindowsAndMessaging::{
            EnumWindows, GetClassNameW, GetWindowLongW, GetWindowRect, GetWindowThreadProcessId,
            IsWindowVisible, GWL_EXSTYLE, GWL_STYLE, WS_CAPTION, WS_EX_TOOLWINDOW,
        },
    },
};

fn candidate(path: &str, class: &str, fullscreen: bool) -> Option<String> {
    let path = path.to_ascii_lowercase();
    let (folder, exe) = path.rsplit_once('\\')?;
    if !super::valid_exe(exe)
        || folder.contains(r"\windows\")
        || exe.contains("launcher")
        || matches!(
            exe,
            "steam.exe"
                | "steamwebhelper.exe"
                | "epicgameslauncher.exe"
                | "wgc.exe"
                | "msedge.exe"
                | "chrome.exe"
                | "brave.exe"
                | "firefox.exe"
                | "opera.exe"
                | "msedgewebview2.exe"
                | "discord.exe"
                | "explorer.exe"
                | "crypto-top-monitor.exe"
        )
        || class.starts_with("Chrome_WidgetWin")
    {
        return None;
    }
    let game = matches!(
        exe,
        "worldoftanks.exe" | "projectzomboid32.exe" | "projectzomboid64.exe"
    ) || matches!(
        class,
        "UnityWndClass" | "UnrealWindow" | "LWJGL" | "GLFW30" | "SDL_app"
    ) || folder.contains(r"\steamapps\common\")
        || folder.split('\\').any(|part| {
            matches!(
                part,
                "epic games"
                    | "gog games"
                    | "xboxgames"
                    | "games"
                    | "wargaming.net"
                    | "ubisoft game launcher"
            )
        });
    (game || fullscreen).then(|| exe.to_owned())
}

fn image_path(pid: u32) -> Option<String> {
    let mut name = vec![0_u16; 32768];
    let mut len = name.len() as u32;
    // SAFETY: the only requested access is querying the image name. The handle
    // is closed on success or failure and len is the buffer size in UTF-16 units.
    unsafe {
        let process = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid).ok()?;
        let result = QueryFullProcessImageNameW(
            process,
            PROCESS_NAME_WIN32,
            PWSTR(name.as_mut_ptr()),
            &mut len,
        );
        let _ = CloseHandle(process);
        result.ok()?;
    }
    String::from_utf16(name.get(..len as usize)?).ok()
}

fn window_candidate(window: HWND) -> Option<String> {
    // SAFETY: read-only queries using the borrowed EnumWindows handle. A window
    // may disappear during discovery, in which case the candidate is skipped.
    unsafe {
        if !IsWindowVisible(window).as_bool()
            || GetWindowLongW(window, GWL_EXSTYLE) as u32 & WS_EX_TOOLWINDOW.0 != 0
        {
            return None;
        }
        let mut pid = 0;
        GetWindowThreadProcessId(window, Some(&mut pid));
        if pid == 0 || pid == std::process::id() {
            return None;
        }
        let mut class = [0u16; 256];
        let n = GetClassNameW(window, &mut class);
        let class = String::from_utf16_lossy(&class[..n as usize]);
        let mut rect = RECT::default();
        let mut monitor = MONITORINFO {
            cbSize: size_of::<MONITORINFO>() as u32,
            ..Default::default()
        };
        let fullscreen = GetWindowLongW(window, GWL_STYLE) as u32 & WS_CAPTION.0 == 0
            && GetWindowRect(window, &mut rect).is_ok()
            && GetMonitorInfoW(
                MonitorFromWindow(window, MONITOR_DEFAULTTONEAREST),
                &mut monitor,
            )
            .as_bool()
            && rect == monitor.rcMonitor;
        candidate(&image_path(pid)?, &class, fullscreen)
    }
}

unsafe extern "system" fn collect(window: HWND, context: LPARAM) -> BOOL {
    if let Some(name) = window_candidate(window) {
        // SAFETY: candidates() passes a live, exclusively borrowed set and
        // EnumWindows completes its synchronous callbacks before returning.
        unsafe { &mut *(context.0 as *mut BTreeSet<String>) }.insert(name);
    }
    BOOL(1)
}

pub(super) fn candidates() -> Result<Vec<String>, String> {
    let mut games = BTreeSet::<String>::new();
    // SAFETY: collect uses the set only during this synchronous call.
    unsafe { EnumWindows(Some(collect), LPARAM((&raw mut games) as isize)) }
        .map_err(|_| "无法检测游戏窗口，请重新检测。")?;
    Ok(games.into_iter().collect())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn games_and_fullscreen_candidates_keep_only_the_basename() {
        assert_eq!(
            candidate(r"G:\SteamLibrary\steamapps\common\Test\T.exe", "", false).as_deref(),
            Some("t.exe")
        );
        assert_eq!(
            candidate(r"D:\WoT\win64\WorldOfTanks.exe", "", false).as_deref(),
            Some("worldoftanks.exe")
        );
        assert!(candidate(r"D:\Zomboid\ProjectZomboid64.exe", "", false).is_some());
        assert!(candidate(r"D:\custom\game.exe", "", true).is_some());
        assert!(candidate(r"D:\custom\app.exe", "", false).is_none());
        assert!(candidate(r"D:\apps\chrome.exe", "", true).is_none());
        assert!(candidate(r"C:\Windows\System32\system.exe", "", true).is_none());
        assert!(candidate(r"D:\Games\Launcher.exe", "", true).is_none());
    }
}

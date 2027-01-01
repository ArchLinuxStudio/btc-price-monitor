//! Windows keeps a separate Z order *within* the topmost group. Tao only
//! reapplies the native flag when its cached value changes, so a foreground
//! game can move ahead of a monitor that is still marked always-on-top.

use windows::Win32::{
    Foundation::{HWND, RECT},
    Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED},
    UI::WindowsAndMessaging::{
        GetForegroundWindow, GetWindow, GetWindowLongW, GetWindowRect, GetWindowThreadProcessId,
        IsIconic, IsWindowVisible, SetTimer, SetWindowPos, GWL_EXSTYLE, GW_HWNDPREV, HWND_TOP,
        HWND_TOPMOST, SET_WINDOW_POS_FLAGS, SWP_NOACTIVATE, SWP_NOMOVE, SWP_NOOWNERZORDER,
        SWP_NOSIZE, WS_EX_TOPMOST,
    },
};

// Private to the monitor HWND. Windows removes its timers on DestroyWindow.
const WATCH_ID: usize = 0x4354_4f50;
const INTERVAL_MS: u32 = 1_000;
const RAISE_FLAGS: SET_WINDOW_POS_FLAGS =
    SET_WINDOW_POS_FLAGS(SWP_NOACTIVATE.0 | SWP_NOMOVE.0 | SWP_NOSIZE.0 | SWP_NOOWNERZORDER.0);

pub(super) fn start(main: HWND) -> bool {
    // SAFETY: setup runs on the thread that owns main. The callback needs no
    // borrowed state, runs on that same thread and only operates on this HWND.
    unsafe { SetTimer(Some(main), WATCH_ID, INTERVAL_MS, Some(tick)) != 0 }
}

unsafe extern "system" fn tick(main: HWND, _: u32, _: usize, _: u32) {
    maintain(main);
}

pub(super) fn maintain(main: HWND) {
    // SAFETY: the result is a borrowed window identifier, possibly null.
    maintain_for(main, unsafe { GetForegroundWindow() }, std::process::id());
}

fn visible(window: HWND) -> bool {
    // SAFETY: these are read-only queries. A destroyed window isn't visible.
    unsafe { IsWindowVisible(window).as_bool() && !IsIconic(window).as_bool() }
}

fn cloaked(window: HWND) -> bool {
    let mut value = 0_u32;
    // SAFETY: DWMWA_CLOAKED writes a DWORD into the supplied local buffer.
    unsafe {
        DwmGetWindowAttribute(
            window,
            DWMWA_CLOAKED,
            (&raw mut value).cast(),
            size_of_val(&value) as u32,
        )
        .is_ok()
            && value != 0
    }
}

fn process_id(window: HWND) -> u32 {
    let mut pid = 0;
    // SAFETY: pid is writable for the duration of the call.
    unsafe { GetWindowThreadProcessId(window, Some(&mut pid)) };
    pid
}

fn is_topmost(window: HWND) -> bool {
    // SAFETY: read only the extended styles of a top-level window.
    unsafe { GetWindowLongW(window, GWL_EXSTYLE) as u32 & WS_EX_TOPMOST.0 != 0 }
}

fn bounds(window: HWND) -> Option<RECT> {
    let mut rect = RECT::default();
    // SAFETY: rect is a valid output buffer. The window can disappear meanwhile.
    unsafe { GetWindowRect(window, &mut rect) }.ok()?;
    Some(rect)
}

fn overlaps(a: RECT, b: RECT) -> bool {
    a.left.max(b.left) < a.right.min(b.right) && a.top.max(b.top) < a.bottom.min(b.bottom)
}

enum Above {
    Foreground,
    OwnDialog,
    Other,
}

fn target(topmost: bool, above: impl Iterator<Item = Above>) -> Option<HWND> {
    let mut repair = (!topmost).then_some(HWND_TOPMOST);
    // Check the entire group, including our dialogs *above* the game. Bound
    // the walk in case another process reorders windows while we query them.
    for (index, window) in above.enumerate() {
        if index >= 128 {
            return None;
        }
        match window {
            Above::OwnDialog => return None,
            Above::Foreground if topmost => repair = Some(HWND_TOP),
            _ => {}
        }
    }
    repair
}

fn windows_above(
    main: HWND,
    foreground: HWND,
    area: RECT,
    app_pid: u32,
) -> impl Iterator<Item = Above> {
    let mut cursor = main;
    std::iter::from_fn(move || {
        // SAFETY: GetWindow just queries the next higher sibling HWND.
        cursor = unsafe { GetWindow(cursor, GW_HWNDPREV) }.ok()?;
        Some(if cursor == foreground {
            Above::Foreground
        } else if process_id(cursor) == app_pid
            && is_topmost(cursor)
            && visible(cursor)
            && bounds(cursor).is_some_and(|other| overlaps(area, other))
            && !cloaked(cursor)
        {
            Above::OwnDialog
        } else {
            Above::Other
        })
    })
}

pub(super) fn maintain_for(main: HWND, foreground: HWND, app_pid: u32) {
    if !visible(main) || foreground.is_invalid() {
        return;
    }
    let pid = process_id(foreground);
    if pid == 0 || (pid == app_pid && foreground != main) {
        return;
    }
    let topmost = is_topmost(main);
    // Ordinary desktop windows cannot cover a topmost window. Avoid
    // querying geometry or walking the Z order on that common path.
    if topmost && (foreground == main || !is_topmost(foreground) || !visible(foreground)) {
        return;
    }
    let Some(area) = bounds(main) else { return };
    if topmost && !bounds(foreground).is_some_and(|other| overlaps(area, other)) {
        return;
    }
    let Some(after) = target(topmost, windows_above(main, foreground, area, app_pid)) else {
        return;
    };
    if cloaked(main) || (topmost && cloaked(foreground)) {
        return;
    }
    // SAFETY: reposition only our own monitor, without activation, showing,
    // moving, resizing or reordering its owner. A failed request can retry.
    unsafe {
        let _ = SetWindowPos(main, Some(after), 0, 0, 0, 0, RAISE_FLAGS);
    }
}

#[cfg(test)]
mod tests {
    use super::{Above::*, *};

    #[test]
    fn distinguish_lost_flag_from_topmost_order_and_ignore_unrelated_windows() {
        assert_eq!(target(false, [].into_iter()), Some(HWND_TOPMOST));
        assert_eq!(target(false, [Foreground].into_iter()), Some(HWND_TOPMOST));
        assert_eq!(
            target(true, [Foreground, Other].into_iter()),
            Some(HWND_TOP)
        );
        assert_eq!(target(true, [Other].into_iter()), None);
        assert_eq!(target(true, [].into_iter()), None);
    }

    #[test]
    fn overlapping_local_dialog_has_priority_even_above_the_game() {
        for topmost in [false, true] {
            assert_eq!(target(topmost, [OwnDialog, Foreground].into_iter()), None);
            assert_eq!(target(topmost, [Foreground, OwnDialog].into_iter()), None);
        }
    }

    #[test]
    fn concurrent_reordering_cannot_stall_the_event_loop() {
        assert_eq!(target(true, std::iter::repeat_with(|| Foreground)), None);
    }

    #[test]
    fn require_intersection_not_adjacency_even_on_a_negative_origin_screen() {
        let left = RECT {
            left: -1920,
            top: -100,
            right: 0,
            bottom: 980,
        };
        let watch = RECT {
            left: -211,
            top: 0,
            right: 0,
            bottom: 136,
        };
        assert!(overlaps(watch, left));
        assert!(!overlaps(
            watch,
            RECT {
                left: 0,
                right: 1920,
                ..left
            }
        ));
        assert!(!overlaps(watch, RECT { top: 136, ..left }));
        assert!(!overlaps(watch, RECT::default()));
    }

    #[test]
    fn repair_cannot_show_activate_move_or_resize_the_monitor() {
        assert_eq!(
            RAISE_FLAGS,
            SWP_NOACTIVATE | SWP_NOMOVE | SWP_NOSIZE | SWP_NOOWNERZORDER
        );
    }
}

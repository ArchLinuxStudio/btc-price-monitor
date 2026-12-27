//! Quote layout policy in CSS pixels, including deferred work-area fits.

use tauri::LogicalSize;

// The WebViews share one scale. Keep layout, drag deltas and saved session
// heights in CSS pixels until crossing the native window boundary.
const MONITOR_CSS_WIDTH: u32 = 208;
const MONITOR_WIDTH: u32 = 211;
pub(crate) const UI_SCALE: f64 = MONITOR_WIDTH as f64 / MONITOR_CSS_WIDTH as f64;
const MONITOR_MIN_HEIGHT: u32 = 92;
const SYSTEM_METRICS_HEIGHT: u32 = 44;
const SECTION_HEADER_HEIGHT: u32 = 24;

#[derive(Debug, Default, Clone, Copy)]
pub(crate) struct MonitorLayoutState {
    management_open: bool,
    quote_height: Option<u32>,
    pending_fit_rows: Option<(u32, u32)>,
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

pub(super) fn quote_height(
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
    pub(super) fn pending_fit(&self) -> Option<(u32, u32)> {
        self.pending_fit_rows.filter(|_| !self.management_open)
    }

    pub(super) fn management_open(&self) -> bool {
        self.management_open
    }

    pub(super) fn layout_height(
        &mut self,
        management_open: bool,
        row_count: u32,
        section_count: u32,
        available_height: u32,
        fit_to_contents: bool,
    ) -> Option<u32> {
        self.management_open = management_open;
        // Management uses the existing window, including any manual height.
        // Leave outstanding work-area fits for the next quote layout.
        if management_open {
            return None;
        }
        Some(self.layout_quotes(row_count, section_count, available_height, fit_to_contents))
    }

    pub(super) fn layout_quotes(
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

    pub(super) fn record_manual_height(&mut self, height: u32) {
        self.quote_height = Some(height);
        self.pending_fit_rows = None;
    }
}

pub(super) fn monitor_size(css_height: u32) -> LogicalSize<f64> {
    // Round only at the display's pixel boundary, never per quote or section.
    LogicalSize::new(f64::from(MONITOR_WIDTH), f64::from(css_height) * UI_SCALE)
}

pub(super) fn logical_available_height(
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

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn shared_ui_scale_fits_the_complete_layout_within_display_bounds() {
        let default_size = monitor_size(quote_content_height(2, 0));
        assert_eq!(default_size.width, 211.0);
        assert_eq!(default_size.height.round(), 138.0);
        assert_eq!(UI_SCALE, 211.0 / 208.0);

        for dpi in [1.0, 1.25, 1.5, 2.0] {
            let available = logical_available_height(0, 1080, 17, dpi * UI_SCALE);
            let height = MonitorLayoutState::default().layout_quotes(100, 3, available, false);
            let physical = monitor_size(height).to_physical::<u32>(dpi);
            assert!(physical.height <= 1063);
            assert!(1063 - physical.height <= 2);
            for css_height in [103, 136, 169, 202, 235, 312, 518] {
                let physical = monitor_size(css_height).to_physical::<u32>(dpi);
                let restored = (f64::from(physical.height) / (dpi * UI_SCALE)).round();
                assert_eq!(restored, f64::from(css_height));
            }
        }
    }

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
    fn management_never_requests_a_resize_or_overwrites_the_quote_height() {
        for (rows, sections, available) in [(1, 0, 900), (2, 0, 900), (0, 1, 900), (20, 2, 510)] {
            let mut state = MonitorLayoutState::default();
            let height = state.layout_quotes(rows, sections, available, false);
            assert_eq!(
                state.layout_height(true, rows, sections, available, false),
                None
            );
            assert!(state.management_open);
            assert_eq!(state.quote_height, Some(height));
            assert_eq!(
                state.layout_height(false, rows, sections, available, false),
                Some(height)
            );
            assert!(!state.management_open);
        }
        let mut state = MonitorLayoutState::default();
        state.record_manual_height(247);
        assert_eq!(state.layout_height(true, 12, 0, 900, false), None);
        assert_eq!(state.layout_height(false, 12, 0, 900, false), Some(247));
        assert_eq!(state.layout_height(true, 12, 0, 900, false), None);
        assert_eq!(state.layout_height(false, 13, 0, 900, true), Some(499));
    }

    #[test]
    fn management_defers_a_pending_startup_fit_until_returning_to_quotes() {
        let mut state = MonitorLayoutState::default();
        assert_eq!(state.layout_quotes(10, 1, u32::MAX, false), 202);
        assert_eq!(state.layout_height(true, 10, 1, 900, false), None);
        assert_eq!(state.pending_fit_rows, Some((10, 1)));
        assert_eq!(state.layout_height(false, 9, 1, 900, false), Some(391));
        assert_eq!(state.pending_fit_rows, None);
    }
}

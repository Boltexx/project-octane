//! Pure window layout in top-left logical coordinates. Chrome and content tile
//! without overlap, so the two webviews never contend for the cursor, except
//! while the sidebar is hidden: then the page takes the window and the chrome
//! keeps the column's width beneath it, ready to come over it.

use crate::geometry::{Rect, Size};

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mode {
    Sidebar,
    /// Horizontal browser chrome above the tiled page region.
    TopBar,
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Metrics {
    pub sidebar_width: f64,
    /// Height of the horizontal browser chrome, excluding padding and caption.
    pub top_chrome_height: f64,
    pub padding: f64,
    pub gap: f64,
    /// Optional reserved title band. Native overlay controls reserve no space.
    pub caption: f64,
    /// The column is put away until the pointer asks for it.
    pub sidebar_hidden: bool,
}

impl Default for Metrics {
    fn default() -> Self {
        Self {
            sidebar_width: 240.0,
            top_chrome_height: DEFAULT_TOP_CHROME_HEIGHT,
            padding: 8.0,
            gap: 8.0,
            caption: 0.0,
            sidebar_hidden: false,
        }
    }
}

/// The sidebar's admitted width range, spanning the compact rail through the
/// widest expanded column.
///
/// This is the single authority. It used to be restated in the shell actor and
/// again in the privileged IPC guard, which let the rail pass the boundary
/// check and then get silently widened back by the actor, so the chrome and
/// the content region disagreed about where the sidebar ended.
pub const MIN_SIDEBAR_WIDTH: f64 = 56.0;
pub const MAX_SIDEBAR_WIDTH: f64 = 460.0;
/// Initial height budget for a tab row, navigation/address row, and bookmarks row.
pub const DEFAULT_TOP_CHROME_HEIGHT: f64 = 112.0;

pub fn clamp_sidebar_width(width: f64) -> f64 {
    if !width.is_finite() {
        return MIN_SIDEBAR_WIDTH;
    }
    width.clamp(MIN_SIDEBAR_WIDTH, MAX_SIDEBAR_WIDTH)
}

/// The Work browser pane never shrinks below a usable page; the frame around
/// it is drawn by chrome from the applied rect, so clamping is safe here.
pub const MIN_WORK_PANE_WIDTH: f64 = 480.0;
pub const MIN_WORK_PANE_HEIGHT: f64 = 320.0;

/// Fits a requested Work pane rect into the window. `None` when the request
/// is not finite or the window cannot host the minimum pane.
pub fn clamp_work_pane_rect(window: Size, rect: Rect) -> Option<Rect> {
    if ![
        rect.x,
        rect.y,
        rect.width,
        rect.height,
        window.width,
        window.height,
    ]
    .iter()
    .all(|value| value.is_finite())
        || window.width < MIN_WORK_PANE_WIDTH
        || window.height < MIN_WORK_PANE_HEIGHT
    {
        return None;
    }
    let width = rect.width.clamp(MIN_WORK_PANE_WIDTH, window.width);
    let height = rect.height.clamp(MIN_WORK_PANE_HEIGHT, window.height);
    Some(Rect::new(
        rect.x.clamp(0.0, window.width - width),
        rect.y.clamp(0.0, window.height - height),
        width,
        height,
    ))
}

#[derive(Clone, Copy, Debug, PartialEq)]
pub struct Layout {
    pub chrome: Rect,
    // None on an empty tab: chrome fills the inner area and renders the NTP.
    pub content: Option<Rect>,
}

/// How far past the column a hidden sidebar's chrome reaches, so the shadow
/// it casts over the page while it is shown is not cut off.
pub const HIDDEN_SHADOW_REACH: f64 = 64.0;

/// The gap a hidden sidebar's card keeps from the window's left, top and
/// bottom, and the padding it keeps inside its own edge.
pub const HIDDEN_CARD_INSET: f64 = 8.0;

/// How far from the window's left the card ends, given the width of the
/// chrome a hidden sidebar keeps beneath the page: the column and its
/// gutter, the shadow's reach, and the card's padding beyond the column.
pub fn hidden_card_edge(chrome_width: f64) -> f64 {
    (chrome_width - HIDDEN_SHADOW_REACH + 2.0 * HIDDEN_CARD_INSET).max(0.0)
}

/// Where a hidden sidebar's card stands while it is over the page: the column
/// with the inset all round it, as the frame draws it.
pub fn hidden_card(window: Size, m: Metrics) -> Rect {
    let inset = HIDDEN_CARD_INSET;
    Rect::new(
        inset,
        inset,
        (m.sidebar_width + 2.0 * inset).min((window.width - inset).max(0.0)),
        (window.height - 2.0 * inset).max(0.0),
    )
}

pub fn compute(window: Size, mode: Mode, m: Metrics, content_present: bool) -> Layout {
    match mode {
        Mode::Sidebar => sidebar(window, m, content_present),
        Mode::TopBar => top_bar(window, m, content_present),
    }
}

/// Places horizontal chrome across the top, keeping its WebView tiled above
/// page content. Caption space belongs to chrome; padding and the gap remain
/// outside the content rect, just as they do in sidebar mode.
fn top_bar(win: Size, m: Metrics, content_present: bool) -> Layout {
    if !content_present {
        return Layout {
            chrome: Rect::new(0.0, 0.0, win.width, win.height),
            content: None,
        };
    }

    let p = m.padding.max(0.0);
    let caption = m.caption.max(0.0);
    let chrome_height = (p + caption + m.top_chrome_height.max(0.0)).min(win.height.max(0.0));
    let content_x = p.min(win.width.max(0.0));
    // When the window is too short for chrome and its gutter, collapse the
    // content rect to the window edge instead of returning an off-window view.
    let content_y = (chrome_height + m.gap.max(0.0)).min(win.height.max(0.0));
    let chrome = Rect::new(0.0, 0.0, win.width, chrome_height);
    let content = Rect::new(
        content_x,
        content_y,
        win.width - 2.0 * p,
        win.height - content_y - p,
    );
    Layout {
        chrome,
        content: Some(content),
    }
}

/// Chrome is anchored at the window's corner and draws the gutter around the
/// column itself, so its origin is the same in every shape and only its width
/// changes. Moving the origin between shapes made the whole column jump for
/// the frames between native moving the view and the frame repadding it.
fn sidebar(win: Size, m: Metrics, content_present: bool) -> Layout {
    let p = m.padding;
    let inner_h = win.height - 2.0 * p;

    if !content_present {
        return Layout {
            chrome: Rect::new(0.0, 0.0, win.width, win.height),
            content: None,
        };
    }

    // Hidden, the column keeps its width beneath the page, so it can come
    // over it without laying out again, and the page starts at the gutter.
    let chrome_width = if m.sidebar_hidden {
        (p + m.sidebar_width + HIDDEN_SHADOW_REACH).min(win.width)
    } else {
        p + m.sidebar_width
    };
    let chrome = Rect::new(0.0, 0.0, chrome_width, win.height);
    let content_x = if m.sidebar_hidden {
        p
    } else {
        p + m.sidebar_width + m.gap
    };
    let content = Rect::new(
        content_x,
        p + m.caption,
        win.width - content_x - p,
        inner_h - m.caption,
    );
    Layout {
        chrome,
        content: Some(content),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_sidebar_clamp_admits_the_rail_and_rejects_nonsense() {
        assert_eq!(clamp_sidebar_width(MIN_SIDEBAR_WIDTH), MIN_SIDEBAR_WIDTH);
        assert_eq!(clamp_sidebar_width(MAX_SIDEBAR_WIDTH), MAX_SIDEBAR_WIDTH);
        assert_eq!(clamp_sidebar_width(0.0), MIN_SIDEBAR_WIDTH);
        assert_eq!(clamp_sidebar_width(10_000.0), MAX_SIDEBAR_WIDTH);
        assert_eq!(clamp_sidebar_width(f64::NAN), MIN_SIDEBAR_WIDTH);
        assert_eq!(clamp_sidebar_width(240.0), 240.0);
    }

    const M: Metrics = Metrics {
        sidebar_width: 240.0,
        top_chrome_height: DEFAULT_TOP_CHROME_HEIGHT,
        padding: 8.0,
        gap: 8.0,
        caption: 0.0,
        sidebar_hidden: false,
    };

    #[test]
    fn a_hidden_sidebar_gives_the_page_the_window_and_waits_beneath_it() {
        let m = Metrics {
            sidebar_hidden: true,
            ..M
        };
        let l = compute(Size::new(1200.0, 800.0), Mode::Sidebar, m, true);
        assert_eq!(l.content, Some(Rect::new(8.0, 8.0, 1184.0, 784.0)));
        assert_eq!(
            l.chrome,
            Rect::new(0.0, 0.0, 248.0 + HIDDEN_SHADOW_REACH, 800.0)
        );
        // Without a page there is nothing to hide beneath.
        let empty = compute(Size::new(1200.0, 800.0), Mode::Sidebar, m, false);
        assert_eq!(empty.chrome, Rect::new(0.0, 0.0, 1200.0, 800.0));
    }

    #[test]
    fn the_hidden_card_is_the_column_with_its_inset_and_stays_in_the_window() {
        assert_eq!(
            hidden_card(Size::new(1200.0, 800.0), M),
            Rect::new(8.0, 8.0, 256.0, 784.0)
        );
        assert_eq!(
            hidden_card(Size::new(200.0, 100.0), M),
            Rect::new(8.0, 8.0, 192.0, 84.0)
        );
        // The chrome beneath a hidden 240 column is 8 + 240 + reach wide.
        let chrome = compute(
            Size::new(1200.0, 800.0),
            Mode::Sidebar,
            Metrics {
                sidebar_hidden: true,
                ..M
            },
            true,
        )
        .chrome;
        let card = hidden_card(Size::new(1200.0, 800.0), M);
        assert_eq!(hidden_card_edge(chrome.width), card.x + card.width);
        let tiny = hidden_card(Size::new(4.0, 4.0), M);
        assert_eq!((tiny.width, tiny.height), (0.0, 0.0));
    }

    #[test]
    fn a_title_band_lowers_the_page_and_leaves_the_sidebar_full_height() {
        let m = Metrics { caption: 32.0, ..M };
        let l = compute(Size::new(1200.0, 800.0), Mode::Sidebar, m, true);
        assert_eq!(l.chrome, Rect::new(0.0, 0.0, 248.0, 800.0));
        assert_eq!(l.content, Some(Rect::new(256.0, 40.0, 936.0, 752.0)));
    }

    #[test]
    fn native_overlay_controls_reserve_no_page_space() {
        let l = compute(
            Size::new(1200.0, 800.0),
            Mode::Sidebar,
            Metrics::default(),
            true,
        );
        assert_eq!(l.content, Some(Rect::new(256.0, 8.0, 936.0, 784.0)));
    }

    #[test]
    fn sidebar_with_content_tiles_without_overlap() {
        let l = compute(Size::new(1200.0, 800.0), Mode::Sidebar, M, true);
        assert_eq!(l.chrome, Rect::new(0.0, 0.0, 248.0, 800.0));
        let content = l.content.unwrap();
        assert_eq!(content, Rect::new(256.0, 8.0, 936.0, 784.0));
        // chrome right edge + gap == content left edge: no overlap.
        assert_eq!(l.chrome.x + l.chrome.width + M.gap, content.x);
    }

    #[test]
    fn empty_tab_lets_chrome_fill_the_window() {
        let l = compute(Size::new(1200.0, 800.0), Mode::Sidebar, M, false);
        assert_eq!(l.chrome, Rect::new(0.0, 0.0, 1200.0, 800.0));
        assert!(l.content.is_none());
    }

    #[test]
    fn the_chrome_origin_is_the_same_in_every_shape() {
        let window = Size::new(1200.0, 800.0);
        let with_page = compute(window, Mode::Sidebar, M, true).chrome;
        let without = compute(window, Mode::Sidebar, M, false).chrome;
        assert_eq!((with_page.x, with_page.y), (without.x, without.y));
    }

    #[test]
    fn work_pane_rect_is_fitted_into_the_window_or_refused() {
        let window = Size::new(1200.0, 800.0);
        assert_eq!(
            clamp_work_pane_rect(window, Rect::new(100.0, 80.0, 700.0, 500.0)),
            Some(Rect::new(100.0, 80.0, 700.0, 500.0))
        );
        assert_eq!(
            clamp_work_pane_rect(window, Rect::new(900.0, 700.0, 100.0, 100.0)),
            Some(Rect::new(720.0, 480.0, 480.0, 320.0))
        );
        assert_eq!(
            clamp_work_pane_rect(window, Rect::new(-50.0, -50.0, 5000.0, 5000.0)),
            Some(Rect::new(0.0, 0.0, 1200.0, 800.0))
        );
        assert_eq!(
            clamp_work_pane_rect(window, Rect::new(f64::NAN, 0.0, 600.0, 400.0)),
            None
        );
        assert_eq!(
            clamp_work_pane_rect(Size::new(400.0, 300.0), Rect::new(0.0, 0.0, 600.0, 400.0)),
            None
        );
    }

    #[test]
    fn degenerate_window_clamps_to_nonnegative() {
        let l = compute(Size::new(10.0, 10.0), Mode::Sidebar, M, true);
        let content = l.content.unwrap();
        assert!(content.width >= 0.0 && content.height >= 0.0);
        assert!(l.chrome.height >= 0.0);
    }

    #[test]
    fn top_bar_tiles_the_page_below_chrome_and_caption() {
        let cases = [
            (
                Size::new(1200.0, 800.0),
                M,
                Rect::new(0.0, 0.0, 1200.0, 120.0),
                Rect::new(8.0, 128.0, 1184.0, 664.0),
            ),
            (
                Size::new(1200.0, 800.0),
                Metrics { caption: 32.0, ..M },
                Rect::new(0.0, 0.0, 1200.0, 152.0),
                Rect::new(8.0, 160.0, 1184.0, 632.0),
            ),
            (
                Size::new(1200.0, 800.0),
                Metrics {
                    sidebar_hidden: true,
                    ..M
                },
                Rect::new(0.0, 0.0, 1200.0, 120.0),
                Rect::new(8.0, 128.0, 1184.0, 664.0),
            ),
        ];

        for (window, metrics, expected_chrome, expected_content) in cases {
            let layout = compute(window, Mode::TopBar, metrics, true);
            let content = layout.content.unwrap();
            assert_eq!(layout.chrome, expected_chrome);
            assert_eq!(content, expected_content);
            assert_eq!(
                layout.chrome.y + layout.chrome.height + metrics.gap,
                content.y
            );
            assert_eq!(content.x, metrics.padding);
            assert_eq!(content.x + content.width + metrics.padding, window.width);
            assert_eq!(content.y + content.height + metrics.padding, window.height);
        }
    }

    #[test]
    fn top_bar_collapses_content_inside_the_window_when_chrome_cannot_fit() {
        let cases = [
            (
                Size::new(1000.0, 120.0),
                Rect::new(0.0, 0.0, 1000.0, 120.0),
                Rect::new(8.0, 120.0, 984.0, 0.0),
            ),
            (
                Size::new(1000.0, 136.0),
                Rect::new(0.0, 0.0, 1000.0, 120.0),
                Rect::new(8.0, 128.0, 984.0, 0.0),
            ),
            (
                Size::new(1000.0, 137.0),
                Rect::new(0.0, 0.0, 1000.0, 120.0),
                Rect::new(8.0, 128.0, 984.0, 1.0),
            ),
            (
                Size::new(10.0, 10.0),
                Rect::new(0.0, 0.0, 10.0, 10.0),
                Rect::new(8.0, 10.0, 0.0, 0.0),
            ),
            (
                Size::new(0.0, 0.0),
                Rect::new(0.0, 0.0, 0.0, 0.0),
                Rect::new(0.0, 0.0, 0.0, 0.0),
            ),
        ];

        for (window, expected_chrome, expected_content) in cases {
            let layout = compute(window, Mode::TopBar, M, true);
            let content = layout.content.unwrap();
            assert_eq!(layout.chrome, expected_chrome);
            assert_eq!(content, expected_content);
            assert!(content.width >= 0.0 && content.height >= 0.0);
            assert!(content.x + content.width <= window.width);
            assert!(content.y + content.height <= window.height);
        }
    }

    #[test]
    fn top_bar_treats_negative_and_nan_metrics_as_zero() {
        let cases = [
            Metrics {
                top_chrome_height: -1.0,
                padding: -8.0,
                gap: -8.0,
                caption: -8.0,
                ..M
            },
            Metrics {
                top_chrome_height: f64::NAN,
                padding: f64::NAN,
                gap: f64::NAN,
                caption: f64::NAN,
                ..M
            },
        ];

        for metrics in cases {
            let layout = compute(Size::new(1000.0, 800.0), Mode::TopBar, metrics, true);
            assert_eq!(layout.chrome, Rect::new(0.0, 0.0, 1000.0, 0.0));
            assert_eq!(layout.content, Some(Rect::new(0.0, 0.0, 1000.0, 800.0)));
        }
    }

    #[test]
    fn empty_top_bar_surface_expands_to_the_window() {
        let layout = compute(Size::new(1200.0, 800.0), Mode::TopBar, M, false);
        assert_eq!(layout.chrome, Rect::new(0.0, 0.0, 1200.0, 800.0));
        assert!(layout.content.is_none());
    }
}

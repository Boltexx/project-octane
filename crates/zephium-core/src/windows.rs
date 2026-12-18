//! Windows are runtime entities projecting the one authoritative state.
//! Active tab and split tree are per-window.

use std::collections::HashMap;

use crate::geometry::Size;
use crate::ids::{ItemId, ProfileId, SpaceId, WindowId};
use crate::layout::{Metrics, Mode};
use crate::split::Pane;

#[derive(Clone, Debug, PartialEq, Eq)]
pub enum WindowKind {
    Main,
    App { origin: String },
    Little,
}

#[derive(Debug)]
pub struct Window {
    pub id: WindowId,
    pub kind: WindowKind,
    pub profile: ProfileId,
    pub space: SpaceId,
    pub mode: Mode,
    pub size: Size,
    pub metrics: Metrics,
    pub active: Option<ItemId>,
    pub splits: Option<Pane>,
}

#[derive(Default)]
pub struct Windows {
    order: Vec<WindowId>,
    map: HashMap<WindowId, Window>,
    focused: Option<WindowId>,
    next: WindowId,
}

impl Windows {
    pub fn create(
        &mut self,
        kind: WindowKind,
        profile: ProfileId,
        space: SpaceId,
        size: Size,
    ) -> WindowId {
        self.next += 1;
        let id = self.next;
        let mode = match &kind {
            WindowKind::Main => Mode::TopBar,
            WindowKind::App { .. } | WindowKind::Little => Mode::Sidebar,
        };
        self.map.insert(
            id,
            Window {
                id,
                kind,
                profile,
                space,
                mode,
                size,
                metrics: Metrics::default(),
                active: None,
                splits: None,
            },
        );
        self.order.push(id);
        self.focused = Some(id);
        id
    }

    pub fn get(&self, id: WindowId) -> Option<&Window> {
        self.map.get(&id)
    }

    pub fn get_mut(&mut self, id: WindowId) -> Option<&mut Window> {
        self.map.get_mut(&id)
    }

    pub fn focused(&self) -> Option<&Window> {
        self.focused.and_then(|id| self.map.get(&id))
    }

    pub fn focused_mut(&mut self) -> Option<&mut Window> {
        self.focused.and_then(|id| self.map.get_mut(&id))
    }

    /// Iterates logical windows in stable creation order.
    pub fn iter(&self) -> impl Iterator<Item = &Window> {
        self.order.iter().filter_map(|id| self.map.get(id))
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_main_browser_window_uses_top_bar_geometry() {
        let profile = ProfileId::from(1);
        let space = SpaceId::from(2);
        let size = Size::new(1200.0, 800.0);
        let mut windows = Windows::default();

        let main = windows.create(WindowKind::Main, profile, space, size);
        let app = windows.create(
            WindowKind::App {
                origin: "https://app.example".into(),
            },
            profile,
            space,
            size,
        );
        let little = windows.create(WindowKind::Little, profile, space, size);

        assert_eq!(windows.get(main).unwrap().mode, Mode::TopBar);
        assert_eq!(windows.get(app).unwrap().mode, Mode::Sidebar);
        assert_eq!(windows.get(little).unwrap().mode, Mode::Sidebar);
    }
}

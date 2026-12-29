//! Browser authority for reviewed local scripts. This code never runs Lua.

use super::*;
use std::time::Instant;
use url::Url;

const MAX_URL_BYTES: usize = 2048;
const MAX_TABS: usize = 12;

/// Show the same canonical destination that the shell will admit on approval.
pub fn automation_url(input: &str) -> Option<String> {
    automation_target(input).map(String::from)
}

fn automation_target(input: &str) -> Option<Url> {
    if input.len() > MAX_URL_BYTES
        || input.trim() != input
        || input.contains('\\')
        || input.chars().any(char::is_control)
    {
        return None;
    }
    // URL parsers can repair a missing authority or drop empty credentials.
    // Require explicit HTTPS even before normalization. No omnibox searches.
    let (scheme, rest) = input.split_once("://")?;
    let authority = rest.split(['/', '?', '#']).next()?;
    if !scheme.eq_ignore_ascii_case("https") || authority.is_empty() || authority.contains('@') {
        return None;
    }
    let url = navigation::external_target(input)?;
    if url.scheme() != "https" || url.as_str().len() > MAX_URL_BYTES {
        return None;
    }
    // A DNS root dot must not turn a reserved browser origin into a target.
    // Keep the original URL intact for ordinary fully qualified hostnames.
    let host = url.host_str()?;
    if host.ends_with('.') {
        let mut normalized = url.clone();
        normalized.set_host(Some(host.trim_end_matches('.'))).ok()?;
        if !navigation::is_allowed(&normalized) {
            return None;
        }
    }
    Some(url)
}

impl Shell {
    pub(super) fn automation_space(&self, expected: ProfileId) -> Option<SpaceId> {
        let window = self.windows.focused()?;
        (self.bootstrapped
            && self.window_visible
            && self.window_focused
            && window.kind == WindowKind::Main
            && window.profile == expected
            && self.spaces.get(window.space)?.profile == expected
            && self.profiles.get(expected)?.kind != ProfileKind::Incognito
            && !self.private_shown()
            && !self.profile_deletion_quarantines(expected)
            && matches!(
                self.active_browser_page(),
                None | Some(crate::BrowserPage::Settings)
            )
            && self.browser_return.is_none()
            && self.browser_after_return.is_none())
        .then_some(window.space)
    }

    pub(super) fn automation_open(
        &mut self,
        expected: ProfileId,
        urls: Vec<String>,
        valid_until: Instant,
    ) -> Option<usize> {
        if Instant::now() >= valid_until || urls.len() > MAX_TABS {
            return None;
        }
        let space = self.automation_space(expected)?;
        if urls.is_empty() {
            return Some(0);
        }
        let targets = urls
            .iter()
            .map(|input| automation_target(input))
            .collect::<Option<Vec<_>>>()?;

        // Reserve the entire batch before creating a single view. A capacity
        // failure leaves no tab, native navigation or session write behind.
        // No activation, existing-tab reuse or delayed return from Settings.
        let placement = Placement::Space {
            space,
            section: SpaceSection::Today,
        };
        let mut added = Vec::with_capacity(targets.len());
        for _ in &targets {
            let id = ItemId::generate();
            if !self.items.insert_tab(id, placement) {
                break;
            }
            added.push(id);
        }
        if added.len() != targets.len() || Instant::now() >= valid_until {
            for reserved in added {
                let _ = self.items.remove(reserved);
            }
            return None;
        }
        let effects = added
            .iter()
            .zip(targets)
            .flat_map(|(id, url)| self.items.navigate(*id, url.as_str()))
            .collect();
        let native = self.commit(effects);
        Some(
            added
                .into_iter()
                .filter_map(|id| self.admitted_page_tab(id, native))
                .count(),
        )
    }
}

//! Which proxy the person's pages go through.

use super::{ProfileId, Projection, Shell};
use zephium_core::ports::store::AppSettingReadback;
use zephium_core::proxy::{self, ProfileProxies, ProxyServer, PROFILE_PROXIES};

#[derive(Clone, Debug, Default, PartialEq, Eq)]
pub(super) struct ProxyPreference {
    mode: String,
    address: String,
    profiles: ProfileProxies,
}

impl ProxyPreference {
    pub(super) fn load(store: &dyn zephium_core::ports::store::Store) -> Self {
        let mut preference = Self::default();
        for key in ["network.proxy", "network.proxy-address"] {
            if let Some(value) = store.app_setting(key) {
                preference.apply(key, &value);
            }
        }
        preference
    }

    /// Takes a validated value; anything else leaves the choice as it was.
    /// Returns whether the proxy in force may have changed.
    pub(super) fn apply(&mut self, key: &str, value: &str) -> bool {
        match key {
            "network.proxy" => self.mode = value.to_owned(),
            "network.proxy-address" => self.address = value.to_owned(),
            PROFILE_PROXIES => {
                let Some(profiles) = ProfileProxies::parse(value) else {
                    return false;
                };
                self.profiles = profiles;
            }
            _ => return false,
        }
        true
    }

    /// The manual proxy, or none for the system's.
    pub(super) fn server(&self) -> Option<ProxyServer> {
        proxy::from_settings(&self.mode, &self.address)
    }
}

impl Shell {
    pub(super) fn publish_routes(&self) {
        self.engine
            .set_proxy(self.proxy.server(), self.proxy.profiles.clone());
    }

    pub(super) fn bootstrap_routes(&mut self) -> bool {
        if cfg!(target_os = "windows") {
            // An inaccessible preference must not silently open pages on
            // a different route. Only a confirmed absent key inherits.
            self.proxy.profiles = match self.store.app_setting_readback(PROFILE_PROXIES) {
                AppSettingReadback::Missing => ProfileProxies::default(),
                AppSettingReadback::Value(json) => {
                    let Some(routes) = ProfileProxies::parse(&json) else {
                        return false;
                    };
                    routes
                }
                AppSettingReadback::Unavailable => return false,
            };
        }
        self.publish_routes();
        true
    }

    pub(super) fn allows_profile_routes(&self, value: &str) -> bool {
        let Some(window) = self.windows.focused() else {
            return false;
        };
        self.bootstrapped
            && !self.private_shown()
            && self.rostered(window.profile)
            && ProfileProxies::parse(value)
                .is_some_and(|routes| self.proxy.profiles.only_changes(&routes, window.profile))
    }

    pub(super) fn forget_profile_route(&mut self, profile: ProfileId) {
        if !self.proxy.profiles.retain(|id| id != profile) {
            return;
        }
        self.publish_routes();
        let value = self.proxy.profiles.to_json();
        if self
            .store
            .set_app_setting(PROFILE_PROXIES.to_owned(), value.clone())
        {
            (self.emit)(Projection::UiCommand(format!(
                "preference.{PROFILE_PROXIES}={value}"
            )));
        }
    }
}

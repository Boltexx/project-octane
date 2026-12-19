//! The proxy new content views are created with. The shell sets it from the
//! person's preference before any view exists and again when it changes;
//! a view takes whatever is current as it is built.

use std::sync::RwLock;

use zephium_core::ids::ProfileId;
use zephium_core::proxy::{ProfileProxies, ProxyServer};

struct Routes {
    default: Option<ProxyServer>,
    profiles: ProfileProxies,
}

static PROXY: RwLock<Routes> = RwLock::new(Routes {
    default: None,
    profiles: ProfileProxies::empty(),
});

pub(crate) fn set(default: Option<ProxyServer>, profiles: ProfileProxies) {
    *PROXY
        .write()
        .unwrap_or_else(std::sync::PoisonError::into_inner) = Routes { default, profiles };
}

#[cfg_attr(target_os = "windows", allow(dead_code))]
pub(crate) fn current() -> Option<ProxyServer> {
    PROXY
        .read()
        .unwrap_or_else(std::sync::PoisonError::into_inner)
        .default
        .clone()
}

/// WebView2's browser arguments for a new environment. An environment keeps
/// them for as long as its browser process runs.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub(crate) fn browser_arguments(profile: Option<ProfileId>) -> String {
    let mut arguments = String::from("--disable-features=msWebOOUI,msPdfOOUI");
    // The environment belongs to the requested partition, even if another
    // profile is currently in the foreground or starting at the same time.
    let routes = PROXY
        .read()
        .unwrap_or_else(std::sync::PoisonError::into_inner);
    let server = match profile {
        Some(id) => routes.profiles.resolve(id, routes.default.as_ref()),
        None => routes.default.clone(),
    };
    if let Some(proxy) = server {
        arguments.push(' ');
        arguments.push_str(&proxy.browser_argument());
    }
    arguments
}

#[cfg(test)]
mod tests {
    use super::*;
    use zephium_core::proxy::from_settings;

    #[test]
    fn a_new_environment_carries_the_proxy_chosen_when_it_is_made() {
        static SERIAL: std::sync::Mutex<()> = std::sync::Mutex::new(());
        let _serial = SERIAL
            .lock()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        set(None, ProfileProxies::default());
        assert_eq!(
            browser_arguments(None),
            "--disable-features=msWebOOUI,msPdfOOUI"
        );
        let a = ProfileId::generate();
        let b = ProfileId::generate();
        let c = ProfileId::generate();
        let overrides = ProfileProxies::parse(&format!(
            r#"{{"{a}":"http a.example:8080","{b}":"socks5 b.example:1080","{c}":"system"}}"#
        ))
        .unwrap();
        set(from_settings("socks5", "127.0.0.1:9050"), overrides);
        assert_eq!(
            browser_arguments(Some(ProfileId::generate())),
            "--disable-features=msWebOOUI,msPdfOOUI --proxy-server=socks5://127.0.0.1:9050"
        );
        assert!(browser_arguments(Some(a)).ends_with("--proxy-server=http://a.example:8080"));
        assert!(browser_arguments(Some(b)).ends_with("--proxy-server=socks5://b.example:1080"));
        assert!(!browser_arguments(Some(c)).contains("--proxy-server"));
        assert!(browser_arguments(Some(a)).ends_with("--proxy-server=http://a.example:8080"));
        set(None, ProfileProxies::default());
        assert!(!browser_arguments(Some(a)).contains("--proxy-server"));
        assert_eq!(current(), None);
    }
}

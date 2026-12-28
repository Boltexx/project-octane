//! Windows browser registration belongs to the per-user MSI. A portable
//! copy or a QA build must never divert links away from an installation.

use std::ffi::c_void;
use windows::core::{w, PCWSTR};
use windows::Win32::Foundation::{ERROR_SUCCESS, WIN32_ERROR};
use windows::Win32::System::Registry::{
    RegGetValueW, HKEY, HKEY_CURRENT_USER, HKEY_LOCAL_MACHINE, RRF_RT_REG_SZ,
};
use windows::Win32::UI::Shell::ShellExecuteW;
use windows::Win32::UI::WindowsAndMessaging::SW_SHOWNORMAL;

const CLIENT: &str = "Octane Browser";
const PROG_ID: &str = "OctaneBrowserURL";
const CAPABILITIES: &str = r"Software\Clients\StartMenuInternet\Octane Browser\Capabilities";
const SCHEMES: [&str; 2] = ["http", "https"];

pub(crate) fn is_default() -> bool {
    can_request()
        && SCHEMES.iter().all(|scheme| {
            let key = format!(
                r"Software\Microsoft\Windows\Shell\Associations\UrlAssociations\{scheme}\UserChoice"
            );
            read_string(&key, "ProgId").is_some_and(|id| id.eq_ignore_ascii_case(PROG_ID))
        })
}

pub(crate) fn can_request() -> bool {
    std::env::current_exe()
        .ok()
        .and_then(|path| {
            path.to_str()
                .map(|exe| installed_registration(exe, read_string))
        })
        .unwrap_or(false)
}

fn installed_registration(exe: &str, read: impl Fn(&str, &str) -> Option<String>) -> bool {
    let matches = |key: &str, name: &str, expected: &str| {
        read(key, name).is_some_and(|value| value.eq_ignore_ascii_case(expected))
    };
    matches(r"Software\RegisteredApplications", CLIENT, CAPABILITIES)
        && SCHEMES
            .iter()
            .all(|scheme| matches(&format!(r"{CAPABILITIES}\URLAssociations"), scheme, PROG_ID))
        && matches(
            &format!(r"Software\Classes\{PROG_ID}\shell\open\command"),
            "",
            &format!(r#""{exe}" --open-url "%1""#),
        )
}

/// Windows 11 can open the installed entry directly. Older systems show the list.
pub(crate) fn open_settings() -> bool {
    if !can_request() {
        return false;
    }
    // SAFETY: all strings outlive the call; no window owner is needed.
    let result = unsafe {
        ShellExecuteW(
            None,
            w!("open"),
            w!("ms-settings:defaultapps?registeredAppUser=Octane%20Browser"),
            PCWSTR::null(),
            PCWSTR::null(),
            SW_SHOWNORMAL,
        )
    };
    result.0 as usize > 32
}

fn wide(text: &str) -> Vec<u16> {
    text.encode_utf16().chain(std::iter::once(0)).collect()
}

fn read_string(key: &str, name: &str) -> Option<String> {
    read_string_in(HKEY_CURRENT_USER, key, name)
}

/// A machine-wide string value, such as the Windows build About reports.
pub(crate) fn read_machine_string(key: &str, name: &str) -> Option<String> {
    read_string_in(HKEY_LOCAL_MACHINE, key, name)
}

fn read_string_in(root: HKEY, key: &str, name: &str) -> Option<String> {
    let key = wide(key);
    let name = wide(name);
    let mut buffer = [0u16; 1024];
    let mut size = std::mem::size_of_val(&buffer) as u32;
    // SAFETY: the buffer and its byte size describe the same live array.
    let status: WIN32_ERROR = unsafe {
        RegGetValueW(
            root,
            PCWSTR(key.as_ptr()),
            PCWSTR(name.as_ptr()),
            RRF_RT_REG_SZ,
            None,
            Some(buffer.as_mut_ptr().cast::<c_void>()),
            Some(&mut size),
        )
    };
    if status != ERROR_SUCCESS {
        return None;
    }
    let length = (size as usize / 2).saturating_sub(1).min(buffer.len());
    Some(String::from_utf16_lossy(&buffer[..length]))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_registered_executable_can_request_defaults() {
        let path = r"C:\User Apps\Octane Browser\Octane Browser.exe";
        let lookup = |key: &str, name: &str| match (key, name) {
            (r"Software\RegisteredApplications", CLIENT) => Some(CAPABILITIES.to_owned()),
            (r"Software\Classes\OctaneBrowserURL\shell\open\command", "") => {
                Some(format!(r#""{path}" --open-url "%1""#))
            }
            (_, "http" | "https") if key == format!(r"{CAPABILITIES}\URLAssociations") => {
                Some(PROG_ID.to_owned())
            }
            _ => None,
        };
        assert!(installed_registration(path, lookup));
        assert!(!installed_registration(
            r"C:\Other\Octane Browser.exe",
            lookup
        ));
        assert!(!installed_registration(path, |_, _| None));
        assert!(!installed_registration(path, |key, name| {
            (name != "https").then(|| lookup(key, name)).flatten()
        }));
    }
}

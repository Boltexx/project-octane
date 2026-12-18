#![cfg(windows)]
// Exercise Explorer's actual per-HWND property store without modifying the user's pins.
#[path = "../src/platform/windows_taskbar.rs"]
mod taskbar;

use windows::core::w;
use windows::Win32::Foundation::PROPERTYKEY;
use windows::Win32::Storage::EnhancedStorage::*;
use windows::Win32::System::Com::{CoInitializeEx, CoUninitialize, COINIT_APARTMENTTHREADED};
use windows::Win32::System::Variant::VT_LPWSTR;
use windows::Win32::UI::Shell::PropertiesSystem::{IPropertyStore, SHGetPropertyStoreForWindow};
use windows::Win32::UI::WindowsAndMessaging::{CreateWindowExW, DestroyWindow, WS_OVERLAPPED};

fn read(store: &IPropertyStore, key: PROPERTYKEY) -> String {
    // SAFETY: check the discriminant before reading the string, then let windows-rs free the copy.
    unsafe {
        let v = store.GetValue(&key).unwrap();
        let data = &*v.Anonymous.Anonymous;
        assert_eq!(data.vt, VT_LPWSTR);
        data.Anonymous.pwszVal.to_string().unwrap()
    }
}

#[test]
fn pin_uses_octane_icon_and_quoted_exe_with_spaces_and_unicode() {
    // SAFETY: initialize COM, create and destroy this hidden window on the same thread.
    unsafe {
        CoInitializeEx(None, COINIT_APARTMENTTHREADED).ok().unwrap();
        let hwnd = CreateWindowExW(
            Default::default(),
            w!("STATIC"),
            w!("Octane pin test"),
            WS_OVERLAPPED,
            0,
            0,
            0,
            0,
            None,
            None,
            None,
            None,
        )
        .unwrap();
        let root = std::env::temp_dir().join(format!("Octane test č {}", std::process::id()));
        std::fs::create_dir(&root).unwrap();
        let exe = root.join("Octane Browser.exe");
        let icon = root.join("octane-browser-s2.ico");
        taskbar::install(hwnd, &exe).unwrap();
        let store: IPropertyStore = SHGetPropertyStoreForWindow(hwnd).unwrap();
        assert_eq!(
            read(&store, PKEY_AppUserModel_RelaunchIconResource),
            format!("{},-32512", exe.display())
        );
        std::fs::write(&icon, include_bytes!("../icons/icon.ico")).unwrap();
        taskbar::install(hwnd, &exe).unwrap();
        assert_eq!(read(&store, PKEY_AppUserModel_ID), "ProjectOctane.Browser");
        assert_eq!(
            read(&store, PKEY_AppUserModel_RelaunchIconResource),
            format!("{},0", icon.display())
        );
        assert_eq!(
            read(&store, PKEY_AppUserModel_RelaunchDisplayNameResource),
            "Octane Browser"
        );
        assert_eq!(
            read(&store, PKEY_AppUserModel_RelaunchCommand),
            format!("\"{}\"", exe.display())
        );
        drop(store);
        DestroyWindow(hwnd).unwrap();
        CoUninitialize();
        std::fs::remove_file(icon).unwrap();
        std::fs::remove_dir(root).unwrap();
    }
}

//! Windows creates a pinned shortcut from the top-level window's relaunch properties.
//! Keep the shell identity separate from the profile / credential namespace.
use std::ffi::OsStr;
use std::mem::ManuallyDrop;
use std::os::windows::ffi::OsStrExt;
use std::path::Path;
use windows::core::{Error, Result, PCWSTR};
use windows::Win32::Foundation::{HWND, LPARAM, LRESULT, PROPERTYKEY, WPARAM};
use windows::Win32::Storage::EnhancedStorage::{
    PKEY_AppUserModel_ID as ID, PKEY_AppUserModel_RelaunchCommand as COMMAND,
    PKEY_AppUserModel_RelaunchDisplayNameResource as NAME,
    PKEY_AppUserModel_RelaunchIconResource as ICON,
};
use windows::Win32::System::Com::StructuredStorage::{
    PROPVARIANT, PROPVARIANT_0, PROPVARIANT_0_0, PROPVARIANT_0_0_0,
};
use windows::Win32::System::Variant::VT_LPWSTR;
use windows::Win32::UI::Shell::PropertiesSystem::{IPropertyStore, SHGetPropertyStoreForWindow};
use windows::Win32::UI::Shell::{
    DefSubclassProc, RemoveWindowSubclass, SHStrDupW, SetWindowSubclass,
};
use windows::Win32::UI::WindowsAndMessaging::WM_DESTROY;

const APP_ID: &str = "ProjectOctane.Browser";
const ICON_FILE: &str = "octane-browser-s2.ico";

fn set(store: &IPropertyStore, key: &PROPERTYKEY, text: &OsStr) -> Result<()> {
    let wide: Vec<u16> = text.encode_wide().chain([0]).collect();
    // SAFETY: the UTF-16 input is terminated. SHStrDupW returns a COM-owned
    // copy that windows-rs releases when the PROPVARIANT is dropped.
    let owned = unsafe { SHStrDupW(PCWSTR(wide.as_ptr()))? };
    let value = PROPVARIANT {
        Anonymous: PROPVARIANT_0 {
            Anonymous: ManuallyDrop::new(PROPVARIANT_0_0 {
                vt: VT_LPWSTR,
                Anonymous: PROPVARIANT_0_0_0 { pwszVal: owned },
                ..Default::default()
            }),
        },
    };
    // SAFETY: both inputs are valid for the duration of this synchronous call.
    unsafe { store.SetValue(key, &value) }
}

fn clear(store: &IPropertyStore) {
    for key in [ID, COMMAND, NAME, ICON] {
        // SAFETY: VT_EMPTY releases the shell's copy of each window property.
        let _ = unsafe { store.SetValue(&key, &PROPVARIANT::default()) };
    }
}

unsafe extern "system" fn cleanup(
    hwnd: HWND,
    message: u32,
    w: WPARAM,
    l: LPARAM,
    id: usize,
    _: usize,
) -> LRESULT {
    // SAFETY: installed on the owning thread. Release the properties while
    // the HWND is still valid, before the final WM_NCDESTROY.
    unsafe {
        if message == WM_DESTROY {
            if let Ok(store) = SHGetPropertyStoreForWindow::<IPropertyStore>(hwnd) {
                clear(&store);
            }
            let _ = RemoveWindowSubclass(hwnd, Some(cleanup), id);
        }
        DefSubclassProc(hwnd, message, w, l)
    }
}

fn configure(store: &IPropertyStore, exe: &Path) -> Result<()> {
    let mut command = std::ffi::OsString::from("\"");
    command.push(exe);
    command.push("\"");
    let icon = exe.with_file_name(ICON_FILE);
    let location = if icon.is_file() {
        let mut path = icon.into_os_string();
        path.push(",0");
        path
    } else {
        // Tauri's RT_GROUP_ICON for portable, single-file copies.
        let mut path = exe.as_os_str().to_owned();
        path.push(",-32512");
        path
    };
    set(store, &COMMAND, &command)?;
    set(store, &NAME, OsStr::new("Octane Browser"))?;
    set(store, &ICON, &location)?;
    // Setting the ID publishes the relaunch metadata to Explorer.
    set(store, &ID, OsStr::new(APP_ID))
}

pub(super) fn install(hwnd: HWND, exe: &Path) -> Result<()> {
    // SAFETY: called during main window initialization on the GUI thread.
    let store: IPropertyStore = unsafe { SHGetPropertyStoreForWindow(hwnd)? };
    if !unsafe { SetWindowSubclass(hwnd, Some(cleanup), 1, 0) }.as_bool() {
        return Err(Error::from_win32());
    }
    configure(&store, exe).inspect_err(|_| {
        clear(&store);
        // SAFETY: same HWND and subclass as immediately above.
        let _ = unsafe { RemoveWindowSubclass(hwnd, Some(cleanup), 1) };
    })
}

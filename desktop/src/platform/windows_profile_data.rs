//! Windows browser data follows the product name. Tauri's identifier still
//! owns single-instance routing, credentials and the separate QA sandboxes.
use super::windows_log;
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

const PRODUCT: &str = "app.edenium";
const DIRECTORY: &str = "OctaneBrowserData";

fn direct_directory(path: &Path) -> io::Result<bool> {
    match fs::symlink_metadata(path) {
        Ok(info) if info.is_dir() && !windows_log::is_reparse_point(&info) => Ok(true),
        Ok(_) => Err(io::Error::other(format!(
            "Expected a normal Octane data folder at {}. No data was moved.",
            path.display()
        ))),
        Err(error) if error.kind() == io::ErrorKind::NotFound => Ok(false),
        Err(error) => Err(error),
    }
}

/// Early logging holds a directory handle without FILE_SHARE_DELETE. During
/// the first launch or migration, wait for setup to open the log instead.
pub(super) fn early_log(roaming: &Path, identifier: &str) -> Option<PathBuf> {
    if identifier != PRODUCT {
        return Some(roaming.join(identifier));
    }
    let data = roaming.join(DIRECTORY);
    if direct_directory(&roaming.join(PRODUCT)).ok()? || !direct_directory(&data).ok()? {
        return None;
    }
    Some(data)
}

/// Called after single-instance admission, before opening logs or SQLite.
/// An atomic sibling rename preserves the entire WebView2 store, SQLite
/// sidecars and extension packages even if the app stops immediately after it.
pub(crate) fn resolve(legacy: PathBuf, identifier: &str) -> io::Result<PathBuf> {
    if identifier != PRODUCT {
        return Ok(legacy);
    }
    if !legacy.is_absolute() || legacy.file_name() != Some(PRODUCT.as_ref()) {
        return Err(io::Error::other("Unexpected Octane profile location."));
    }
    let roaming = legacy.parent().expect("absolute path with file name");
    let data = roaming.join(DIRECTORY);
    let old_exists = direct_directory(&legacy)?;
    let new_exists = direct_directory(&data)?;
    match (old_exists, new_exists) {
        (false, _) => Ok(data),
        (true, true) => Err(io::Error::new(
            io::ErrorKind::AlreadyExists,
            r"Both %APPDATA%\app.edenium and %APPDATA%\OctaneBrowserData exist. Close Octane and move the folder you want to keep as a backup elsewhere before reopening. Neither folder was changed.",
        )),
        (true, false) => {
            let _parents = windows_log::open_directory_chain(roaming)?;
            move_without_replacing(&legacy, &data).map_err(|error| {
                io::Error::new(error.kind(), format!(
                    "Could not rename app.edenium to OctaneBrowserData. Close all Octane windows and try again. The original folder was kept. {error}"
                ))
            })?;
            Ok(data)
        }
    }
}

fn move_without_replacing(from: &Path, to: &Path) -> io::Result<()> {
    use std::os::windows::ffi::OsStrExt;
    use windows::core::PCWSTR;
    use windows::Win32::Storage::FileSystem::MoveFileW;

    let wide = |path: &Path| {
        path.as_os_str()
            .encode_wide()
            .chain([0])
            .collect::<Vec<_>>()
    };
    let from = wide(from);
    let to = wide(to);
    // SAFETY: both owned paths are NUL-terminated for the duration of the
    // call. MoveFileW never replaces a concurrently created destination.
    unsafe { MoveFileW(PCWSTR(from.as_ptr()), PCWSTR(to.as_ptr())) }.map_err(io::Error::from)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::os::windows::fs::OpenOptionsExt;
    use windows::Win32::Storage::FileSystem::FILE_FLAG_BACKUP_SEMANTICS;

    #[test]
    fn first_run_waits_for_setup_and_subsequent_launches_reuse_the_new_folder() {
        let home = tempfile::tempdir().unwrap();
        let old = home.path().join(PRODUCT);
        let new = home.path().join(DIRECTORY);
        assert!(early_log(home.path(), PRODUCT).is_none());
        assert_eq!(resolve(old.clone(), PRODUCT).unwrap(), new);
        assert!(!old.exists() && !new.exists());
        fs::create_dir(&new).unwrap();
        assert_eq!(early_log(home.path(), PRODUCT), Some(new.clone()));
        assert_eq!(resolve(old.clone(), PRODUCT).unwrap(), new);
        assert!(!old.exists());
    }

    #[test]
    fn migration_keeps_profile_databases_sidecars_webviews_notes_and_extensions_together() {
        let home = tempfile::tempdir().unwrap();
        let old = home.path().join(PRODUCT);
        let new = home.path().join(DIRECTORY);
        let paths = [
            "meta.sqlite",
            "profile-example.sqlite",
            "profile-example.sqlite-wal",
            "web-content/profiles/example/Default/Network/Cookies",
            "webext/profiles/example/extensions.json",
            "webext/packages/example/manifest.json",
            "notes/example.md",
            ".edenium-log.lock",
            "edenium.log",
        ];
        for file in paths {
            let path = old.join(file);
            fs::create_dir_all(path.parent().unwrap()).unwrap();
            fs::write(path, file).unwrap();
        }
        assert!(early_log(home.path(), PRODUCT).is_none());
        assert_eq!(resolve(old.clone(), PRODUCT).unwrap(), new);
        assert!(!old.exists());
        assert_eq!(early_log(home.path(), PRODUCT), Some(new.clone()));
        assert_eq!(resolve(old.clone(), PRODUCT).unwrap(), new);
        for file in paths {
            assert_eq!(fs::read_to_string(new.join(file)).unwrap(), file);
        }
        assert!(!old.exists());
    }

    #[test]
    fn conflicting_profiles_are_never_combined_or_replaced() {
        let home = tempfile::tempdir().unwrap();
        let old = home.path().join(PRODUCT);
        let new = home.path().join(DIRECTORY);
        for path in [&old, &new] {
            fs::create_dir(path).unwrap();
            fs::write(
                path.join("meta.sqlite"),
                path.file_name().unwrap().as_encoded_bytes(),
            )
            .unwrap();
        }
        assert!(early_log(home.path(), PRODUCT).is_none());
        assert_eq!(
            resolve(old.clone(), PRODUCT).unwrap_err().kind(),
            io::ErrorKind::AlreadyExists
        );
        assert!(move_without_replacing(&old, &new).is_err());
        assert_eq!(
            fs::read_to_string(old.join("meta.sqlite")).unwrap(),
            PRODUCT
        );
        assert_eq!(
            fs::read_to_string(new.join("meta.sqlite")).unwrap(),
            DIRECTORY
        );
    }

    #[test]
    fn locked_legacy_root_stays_intact_and_retries_after_close() {
        let home = tempfile::tempdir().unwrap();
        let old = home.path().join(PRODUCT);
        fs::create_dir(&old).unwrap();
        fs::write(old.join("meta.sqlite"), "existing").unwrap();
        let held = fs::OpenOptions::new()
            .read(true)
            .share_mode(1 | 2)
            .custom_flags(FILE_FLAG_BACKUP_SEMANTICS.0)
            .open(&old)
            .unwrap();
        assert!(resolve(old.clone(), PRODUCT).is_err());
        assert!(!home.path().join(DIRECTORY).exists());
        assert_eq!(
            fs::read_to_string(old.join("meta.sqlite")).unwrap(),
            "existing"
        );
        drop(held);
        let new = resolve(old, PRODUCT).unwrap();
        assert_eq!(
            fs::read_to_string(new.join("meta.sqlite")).unwrap(),
            "existing"
        );
    }

    #[test]
    fn unexpected_files_are_left_in_place() {
        for name in [PRODUCT, DIRECTORY] {
            let home = tempfile::tempdir().unwrap();
            let path = home.path().join(name);
            fs::write(&path, "unchanged").unwrap();
            assert!(early_log(home.path(), PRODUCT).is_none());
            assert!(resolve(home.path().join(PRODUCT), PRODUCT).is_err());
            assert_eq!(fs::read_to_string(path).unwrap(), "unchanged");
        }
    }

    #[test]
    fn development_and_test_sandboxes_never_select_the_browser_profile() {
        let home = tempfile::tempdir().unwrap();
        let old = home.path().join(PRODUCT);
        fs::create_dir(&old).unwrap();
        for id in [
            "app.edenium.dev",
            "app.edenium.webext-qa",
            "app.edenium.files-integration-qa",
        ] {
            let isolated = home.path().join(id);
            assert_eq!(resolve(isolated.clone(), id).unwrap(), isolated);
            assert_eq!(early_log(home.path(), id), Some(isolated.clone()));
            assert!(resolve(isolated, PRODUCT).is_err());
        }
        assert!(old.is_dir());
        assert!(!home.path().join(DIRECTORY).exists());
    }
}

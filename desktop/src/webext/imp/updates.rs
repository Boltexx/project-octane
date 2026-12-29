//! Keeping installed extensions current with the Chrome Web Store.

use std::io::Read as _;
use std::path::Path;
use std::time::Duration;

use zephium_app::Handle;
use zephium_core::ids::{ExtensionInstallId, ProfileId};
use zephium_webext::{archive, crx, manifest::Manifest, store, ExtensionId};

use super::install::{discard, download, publish, stage, store_client, Source};
use crate::webext::{Entry, WebExtensions};

mod policy;

/// The first check waits so launch stays free of network work.
const FIRST_UPDATE_CHECK: Duration = Duration::from_secs(5 * 60);
const UPDATE_CHECK_INTERVAL: Duration = Duration::from_secs(5 * 60 * 60);
const MAX_UPDATE_RESPONSE_BYTES: u64 = 1024 * 1024;

/// Keeps installed extensions current with the Chrome Web Store.
pub(in crate::webext) fn start_updates(root: &Path, shell: &Handle) {
    let extensions = WebExtensions {
        root: root.to_path_buf(),
        state: std::sync::Mutex::new(None),
    };
    let shell = shell.clone();
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST_UPDATE_CHECK).await;
        loop {
            if let Err(error) = check_updates(&extensions, &shell).await {
                eprintln!("extensions: update check failed: {error}");
            }
            tokio::time::sleep(UPDATE_CHECK_INTERVAL).await;
        }
    });
}

async fn check_updates(extensions: &WebExtensions, shell: &Handle) -> Result<(), String> {
    let mut installed: std::collections::BTreeMap<String, String> = Default::default();
    for profile in extensions.profiles() {
        for entry in extensions.registry(profile).extensions {
            if !entry.sideloaded {
                record_oldest(&mut installed, entry.id, entry.version);
            }
        }
    }
    let entries: Vec<(ExtensionId, String)> = installed
        .iter()
        .filter_map(|(id, version)| Some((ExtensionId::parse(id)?, version.clone())))
        .collect();
    if entries.is_empty() {
        return Ok(());
    }
    let url = store::update_check_url(&entries, store::CHROME_VERSION);
    let response = store_client()?
        .get(url)
        .send()
        .await
        .map_err(|_| "The Chrome Web Store could not be reached.")?;
    if !response.status().is_success() {
        return Err(format!(
            "The Chrome Web Store answered {}.",
            response.status()
        ));
    }
    let body = super::response::read_body(
        response,
        MAX_UPDATE_RESPONSE_BYTES,
        "The update check answered too much.",
        "The update check was interrupted.",
    )
    .await?;
    for info in store::parse_update_response(&String::from_utf8_lossy(&body)) {
        let newer = info.status == "ok"
            && info.version.as_deref().is_some_and(|version| {
                installed
                    .get(info.id.as_str())
                    .is_some_and(|current| store::compare_versions(version, current).is_gt())
            });
        if newer {
            if let Err(error) = update(extensions, shell, &info).await {
                eprintln!("extensions: could not update {}: {error}", info.id);
            }
        }
    }
    Ok(())
}

// The Store check must include the oldest installed version even if a
// different profile has already accepted the latest update.
fn record_oldest(
    installed: &mut std::collections::BTreeMap<String, String>,
    id: String,
    version: String,
) {
    let current = installed.entry(id).or_insert_with(|| version.clone());
    if store::compare_versions(&version, current).is_lt() {
        *current = version;
    }
}

/// Download once. Prepare against each profile's own grants, one at a time:
/// on Windows the selected sites change the package's actual manifest.
async fn update(
    extensions: &WebExtensions,
    shell: &Handle,
    info: &store::UpdateInfo,
) -> Result<(), String> {
    let bytes = download(&info.id).await?;
    if let Some(hash) = &info.hash_sha256 {
        if !store::matches_sha256(&bytes, hash) {
            return Err("the package doesn't match the published hash".into());
        }
    }
    let version = info.version.clone().ok_or("missing Store version")?;
    let id = info.id.clone();
    let shell = shell.clone();
    let root = extensions.root.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let local = WebExtensions {
            root,
            state: Default::default(),
        };
        let mut failure = None;
        for profile in local.profiles() {
            match update_profile(&local, profile, &id, &version, &bytes) {
                Ok(Some(mut updated)) => local.apply(&shell, profile, &mut updated),
                Ok(None) => {}
                Err(error) => failure = Some(error),
            }
        }
        failure.map_or(Ok(()), Err)
    })
    .await
    .map_err(|_| "staging failed")?
}

fn update_profile(
    extensions: &WebExtensions,
    profile: ProfileId,
    id: &ExtensionId,
    version: &str,
    bytes: &[u8],
) -> Result<Option<crate::webext::Registry>, String> {
    let Some(old) = extensions
        .registry(profile)
        .extensions
        .into_iter()
        .find(|entry| {
            entry.id == id.as_str()
                && !entry.sideloaded
                && store::compare_versions(version, &entry.version).is_gt()
        })
    else {
        return Ok(None);
    };
    let pending = stage(
        &extensions.root,
        Source::Store(id.clone(), bytes.to_vec()),
        profile,
        std::slice::from_ref(&old),
    )?
    .pending;
    let result = publish_update(extensions, profile, &old, &pending, version);
    // publish moves the prepared tree. Held, stale or failed updates must
    // also release the staged tree, including on an early return.
    discard(&pending);
    result
}

fn publish_update(
    extensions: &WebExtensions,
    profile: ProfileId,
    old: &Entry,
    pending: &crate::webext::Pending,
    version: &str,
) -> Result<Option<crate::webext::Registry>, String> {
    let fresh = &pending.entry;
    if fresh.version != version || !store::compare_versions(&fresh.version, &old.version).is_gt() {
        return Err("the signed package does not match the newer Store version".into());
    }
    let needs_review = requires_review(&extensions.root, profile, old, fresh);
    let _publication = super::PUBLICATION
        .lock()
        .map_err(|_| "update publication failed")?;
    let mut registry = extensions.registry(profile);
    // Staging is intentionally unlocked. A new review, a site restriction,
    // a change of optional permissions or a removal wins any race.
    let Some(entry) = registry
        .extensions
        .iter_mut()
        .find(|entry| entry.id == old.id)
    else {
        return Ok(None);
    };
    let decision = policy::decide(policy::Update {
        target_profile: u128::from_be_bytes(profile.bytes()),
        staged_profile: u128::from_be_bytes(pending.profile.bytes()),
        same_installation: fresh.id == old.id
            && fresh.install == old.install
            && entry.install == old.install
            && pending
                .previous
                .as_ref()
                .is_some_and(|(install, source)| install == &old.install && source == &old.source),
        snapshot_current: entry.source == old.source
            && entry.version == old.version
            && entry.package == old.package
            && entry.compat == old.compat
            && entry.prepared_digest == old.prepared_digest
            && entry.access == fresh.access
            && entry.access == old.access
            && entry.hosts == old.hosts
            && entry.reviewed_permissions == old.reviewed_permissions
            && entry.permissions == old.permissions
            && entry.publisher_verified == old.publisher_verified
            && entry.held_update == old.held_update,
        store_only: !old.sideloaded && !entry.sideloaded && !fresh.sideloaded,
        publisher_verified: fresh.publisher_verified
            && matches!(pending.original, crate::webext::Original::Crx(_)),
        review_required: needs_review,
        previous_publisher_verified: old.publisher_verified,
        previous_native_grant: old.native_messaging_granted,
        live_native_grant: entry.native_messaging_granted,
        staged_native_grant: fresh.native_messaging_granted,
    });
    let native_grant = match decision {
        policy::Decision::Discard => return Ok(None),
        policy::Decision::Review => {
            if entry.held_update.as_deref() != Some(version) {
                entry.held_update = Some(fresh.version.clone());
                extensions.save_holder(profile, &registry)?;
            }
            return Ok(None);
        }
        policy::Decision::Apply { native_grant } => native_grant,
    };
    publish(&extensions.packages(&fresh.id), pending)?;
    *entry = Entry {
        install: entry.install.clone(),
        enabled: entry.enabled,
        pinned: entry.pinned,
        native_messaging_granted: native_grant,
        ..fresh.clone()
    };
    Ok(extensions
        .save_holder(profile, &registry)?
        .then_some(registry))
}

fn requires_review(root: &Path, profile: ProfileId, old: &Entry, fresh: &Entry) -> bool {
    let baseline = permission_baseline(root, profile, old);
    policy::requires_review(
        baseline.as_deref(),
        &fresh.reviewed_permissions,
        &old.hosts,
        &fresh.hosts,
    )
}

fn permission_baseline(root: &Path, profile: ProfileId, old: &Entry) -> Option<Vec<String>> {
    if !old.reviewed_permissions.is_empty() {
        let native = zephium_webext::permissions::external_native_messaging_allowed(
            &old.reviewed_permissions,
            old.publisher_verified,
        );
        return Some(
            old.reviewed_permissions
                .iter()
                .filter(|name| name.as_str() != "nativeMessaging" || native)
                .cloned()
                .collect(),
        );
    }
    if old.sideloaded {
        return None;
    }
    let id = ExtensionId::parse(&old.id)?;
    let key = if old.source.is_empty() {
        if old.version.is_empty()
            || !old
                .version
                .bytes()
                .all(|byte| byte.is_ascii_digit() || byte == b'.')
        {
            return None;
        }
        &old.version
    } else {
        let digest = old.source.strip_prefix("crx-")?;
        if digest.len() != 64 || !digest.bytes().all(|byte| byte.is_ascii_hexdigit()) {
            return None;
        }
        &old.source
    };
    let path = root
        .join("packages")
        .join(id.as_str())
        .join(format!("{key}.crx"));
    let mut bytes = Vec::new();
    std::fs::File::open(path)
        .ok()?
        .take(super::MAX_PACKAGE_BYTES + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() as u64 > super::MAX_PACKAGE_BYTES
        || (!old.source.is_empty()
            && old.source != format!("crx-{}", zephium_webext::package::bytes_digest(&bytes)))
    {
        return None;
    }
    let verified = crx::verify(&bytes, Some(&id)).ok()?;
    let staged = root
        .join("staging")
        .join(profile.to_string())
        .join(ExtensionInstallId::generate().to_string());
    let baseline = (|| {
        archive::extract(verified.zip, &staged, &archive::Limits::default()).ok()?;
        let manifest = Manifest::load(&staged).ok()?;
        if manifest.version() != Some(old.version.as_str()) {
            return None;
        }
        // Old registries mix declared grants with injected transport. Only
        // declarations present in both sources retain their baseline, including
        // native-app access explicitly requested by the verified original.
        Some(
            manifest
                .permissions()
                .into_iter()
                .filter(|name| old.permissions.contains(name))
                .collect(),
        )
    })();
    let _ = std::fs::remove_dir_all(staged);
    baseline
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn oldest_holder_sets_the_check_version_in_either_order() {
        for versions in [["1.10", "1.9"], ["1.9", "1.10"]] {
            let mut installed = Default::default();
            for version in versions {
                record_oldest(&mut installed, "shared".into(), version.into());
            }
            assert_eq!(installed["shared"], "1.9");
        }
    }

    #[test]
    fn store_update_is_prepared_and_reviewed_per_profile() {
        use crate::webext::{Access, Registry};
        let root = tempfile::tempdir().unwrap();
        let extensions = WebExtensions {
            root: root.path().to_owned(),
            state: Default::default(),
        };
        let bytes = include_bytes!("../../../tests/fixtures/webext-native.crx");
        let id = crx::verify(bytes, None).unwrap().id;
        let profile = ProfileId::generate();
        let pending = stage(
            root.path(),
            Source::Store(id.clone(), bytes.to_vec()),
            profile,
            &[],
        )
        .unwrap()
        .pending;
        let mut old = pending.entry.clone();
        discard(&pending);
        let version = old.version.clone();
        old.version = "0".into();
        old.source = "old".into();
        old.enabled = false;
        old.pinned = true;
        let restricted = ProfileId::generate();
        let review = ProfileId::generate();
        let newer = ProfileId::generate();
        for owner in [profile, restricted, review, newer] {
            let mut entry = old.clone();
            if owner == restricted {
                entry.access = Access::Sites {
                    sites: vec!["example.org".into()],
                };
            } else if owner == review {
                entry.reviewed_permissions = vec!["activeTab".into()];
            } else if owner == newer {
                entry.version = "65535.1".into();
            }
            extensions
                .save(
                    owner,
                    &Registry {
                        extensions: vec![entry],
                    },
                )
                .unwrap();
        }
        assert!(update_profile(&extensions, profile, &id, "22.3", bytes).is_err());
        assert_eq!(extensions.registry(profile).extensions[0].version, "0");
        let apply = |owner| update_profile(&extensions, owner, &id, &version, bytes).unwrap();
        assert!(apply(review).is_none());
        let held = &extensions.registry(review).extensions[0];
        assert_eq!(held.held_update.as_ref(), Some(&version));
        assert_eq!(held.version, "0");
        assert!(apply(newer).is_none());
        assert_eq!(extensions.registry(newer).extensions[0].version, "65535.1");
        let all = &apply(profile).unwrap().extensions[0];
        let limited = &apply(restricted).unwrap().extensions[0];
        assert_eq!(all.access, Access::All);
        assert!(!limited.enabled && limited.pinned);
        assert_eq!(
            limited.access,
            Access::Sites {
                sites: vec!["example.org".into()]
            }
        );
        assert_eq!(
            limited.compat,
            super::super::compat_revision(&limited.access)
        );
        #[cfg(target_os = "windows")]
        assert_ne!(all.package, limited.package);
        assert!(apply(restricted).is_none());
        assert!(apply(profile).is_none());
    }

    #[test]
    fn stale_or_cross_profile_updates_cannot_publish_or_queue_a_review() {
        let root = tempfile::tempdir().unwrap();
        let extensions = WebExtensions {
            root: root.path().to_owned(),
            state: Default::default(),
        };
        let signed = include_bytes!("../../../tests/fixtures/webext-native.crx");
        let id = crx::verify(signed, None).unwrap().id;
        let profile = ProfileId::from(1);
        let other = ProfileId::from(1 | (1 << 127));
        let prepare = |installed: &[Entry]| {
            stage(
                root.path(),
                Source::Store(id.clone(), signed.to_vec()),
                profile,
                installed,
            )
            .unwrap()
            .pending
        };
        let first = prepare(&[]);
        let mut old = first.entry.clone();
        discard(&first);
        old.version = "0".into();
        old.source = "old".into();
        old.native_messaging_granted = true;
        let mut pending = prepare(std::slice::from_ref(&old));
        let version = pending.entry.version.clone();
        let save = |owner, entry: &Entry| {
            extensions
                .save(
                    owner,
                    &crate::webext::Registry {
                        extensions: vec![entry.clone()],
                    },
                )
                .unwrap();
        };
        // Even identical stored install IDs and grants cannot confer authority
        // to move a prepared package between profiles.
        save(profile, &old);
        save(other, &old);
        let denied = |owner, candidate: &crate::webext::Pending| {
            let read = |p| std::fs::read(extensions.registry_path(p)).unwrap();
            let before = [read(profile), read(other)];
            assert!(
                publish_update(&extensions, owner, &old, candidate, &version)
                    .unwrap()
                    .is_none()
            );
            assert_eq!(before, [read(profile), read(other)]);
            assert!(candidate.staged.is_dir());
            assert!(!extensions
                .packages(&old.id)
                .join(&candidate.entry.package)
                .exists());
        };
        denied(other, &pending);
        pending.entry.hosts.push("https://new.example/*".into());
        denied(other, &pending);
        pending.entry.hosts.pop();
        let previous = pending.previous.take();
        denied(profile, &pending);
        pending.previous = previous;
        pending.entry.publisher_verified = false;
        denied(profile, &pending);
        pending.entry.publisher_verified = true;
        for change in [
            (|entry: &mut Entry| entry.native_messaging_granted = false) as fn(&mut Entry),
            |entry| entry.held_update = Some("4.1".into()),
            |entry| entry.prepared_digest.clear(),
            |entry| entry.access = crate::webext::Access::Sites { sites: vec![] },
            |entry| entry.reviewed_permissions.push("activeTab".into()),
            |entry| entry.install = ExtensionInstallId::generate().to_string(),
        ] {
            let mut changed = old.clone();
            change(&mut changed);
            save(profile, &changed);
            denied(profile, &pending);
        }
        // A valid update can proceed after a fresh read of the live registry.
        // A legacy optional grant with no verified origin must stay inactive.
        let mut legacy = old.clone();
        legacy.publisher_verified = false;
        save(profile, &legacy);
        discard(&pending);
        let updated = update_profile(&extensions, profile, &id, &version, signed)
            .unwrap()
            .unwrap();
        assert!(updated.extensions[0].publisher_verified);
        assert!(!updated.extensions[0].native_messaging_granted);
        let updated = update_profile(&extensions, other, &id, &version, signed)
            .unwrap()
            .unwrap();
        assert!(updated.extensions[0].native_messaging_granted);
    }

    #[test]
    fn deleted_update_holder_does_not_abort_other_profiles() {
        let root = tempfile::tempdir().unwrap();
        let extensions = WebExtensions {
            root: root.path().to_owned(),
            state: Default::default(),
        };
        let deleted = ProfileId::generate();
        let survivor = ProfileId::generate();
        let signed = include_bytes!("../../../tests/fixtures/webext-native.crx");
        let verified = crx::verify(signed, None).unwrap();
        let staged = stage(
            root.path(),
            Source::Store(verified.id, signed.to_vec()),
            survivor,
            &[],
        )
        .unwrap();
        let mut registry = crate::webext::Registry {
            extensions: vec![staged.pending.entry],
        };
        extensions.save(deleted, &registry).unwrap();
        extensions.save(survivor, &registry).unwrap();
        registry.extensions[0].version = "2.0".into();
        registry.extensions[0].held_update = Some("3.0".into());
        // Both registries were read for this update; deletion overtakes publication.
        std::fs::remove_file(extensions.registry_path(deleted)).unwrap();
        assert!(!extensions.save_holder(deleted, &registry).unwrap());
        assert!(extensions.save_holder(survivor, &registry).unwrap());
        let surviving = extensions.registry(survivor);
        assert_eq!(surviving.extensions[0].version, "2.0");
        assert_eq!(surviving.extensions[0].held_update.as_deref(), Some("3.0"));
        assert!(!extensions.registry_path(deleted).exists());
    }

    #[test]
    fn legacy_updates_keep_proven_ordinary_grants_without_inheriting_native_transport() {
        let root = tempfile::tempdir().unwrap();
        let signed = include_bytes!("../../../tests/fixtures/webext-native.crx");
        let verified = crx::verify(signed, None).unwrap();
        let staged = stage(
            root.path(),
            Source::Store(verified.id, signed.to_vec()),
            ProfileId::from(1),
            &[],
        )
        .unwrap();
        let fresh = staged.pending.entry.clone();
        let packages = root.path().join("packages").join(&fresh.id);
        publish(&packages, &staged.pending).unwrap();
        let mut old = fresh.clone();
        old.reviewed_permissions.clear();
        old.publisher_verified = false;
        old.permissions = vec![
            "storage".into(),
            "nativeMessaging".into(),
            "activeTab".into(),
        ];
        old.source.clear();
        let original = packages.join(format!("{}.crx", old.version));
        std::fs::write(&original, signed).unwrap();

        assert!(
            !requires_review(root.path(), ProfileId::from(1), &old, &fresh),
            "the signed original and stored grant prove ordinary storage access"
        );
        assert!(old.reviewed_permissions.is_empty() && !old.publisher_verified);
        let mut increased = fresh.clone();
        increased
            .reviewed_permissions
            .push("nativeMessaging".into());
        assert!(
            requires_review(root.path(), ProfileId::from(1), &old, &increased),
            "injected native transport is never an original native-app grant"
        );
        increased.reviewed_permissions = vec!["storage".into(), "activeTab".into()];
        assert!(
            requires_review(root.path(), ProfileId::from(1), &old, &increased),
            "the old compatibility layer also injected activeTab"
        );
        increased = fresh.clone();
        increased.hosts.push("https://new.example/*".into());
        assert!(requires_review(
            root.path(),
            ProfileId::from(1),
            &old,
            &increased
        ));
        old.permissions.retain(|name| name != "storage");
        assert!(
            requires_review(root.path(), ProfileId::from(1), &old, &fresh),
            "an original declaration alone does not prove a stored grant"
        );
        old.permissions.push("storage".into());

        std::fs::remove_file(&original).unwrap();
        assert!(requires_review(
            root.path(),
            ProfileId::from(1),
            &old,
            &fresh
        ));
        let mut corrupted = signed.to_vec();
        *corrupted.last_mut().unwrap() ^= 1;
        std::fs::write(&original, corrupted).unwrap();
        assert!(requires_review(
            root.path(),
            ProfileId::from(1),
            &old,
            &fresh
        ));
        std::fs::write(&original, signed).unwrap();
        old.version = "9.9.9".into();
        std::fs::write(packages.join("9.9.9.crx"), signed).unwrap();
        assert!(
            requires_review(root.path(), ProfileId::from(1), &old, &fresh),
            "the signed original must match the installed version"
        );
        old.version = fresh.version.clone();
        old.source = fresh.source.clone();
        assert!(!requires_review(
            root.path(),
            ProfileId::from(1),
            &old,
            &fresh
        ));
        old.source = format!("crx-{}", "0".repeat(64));
        std::fs::write(packages.join(format!("{}.crx", old.source)), signed).unwrap();
        assert!(
            requires_review(root.path(), ProfileId::from(1), &old, &fresh),
            "an existing source identity must match the actual bytes"
        );
    }

    #[test]
    fn native_update_authority_requires_a_verified_original_review() {
        let root = tempfile::tempdir().unwrap();
        let signed = include_bytes!("../../../tests/fixtures/webext-native.crx");
        let verified = crx::verify(signed, None).unwrap();
        let staged = stage(
            root.path(),
            Source::Store(verified.id, signed.to_vec()),
            ProfileId::from(1),
            &[],
        )
        .unwrap();
        let mut old = staged.pending.entry.clone();
        old.reviewed_permissions.push("nativeMessaging".into());
        let fresh = old.clone();
        old.publisher_verified = false;
        assert!(requires_review(
            root.path(),
            ProfileId::from(1),
            &old,
            &fresh
        ));
        old.publisher_verified = true;
        assert!(!requires_review(
            root.path(),
            ProfileId::from(1),
            &old,
            &fresh
        ));
        discard(&staged.pending);
    }
}

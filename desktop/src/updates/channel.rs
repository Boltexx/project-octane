//! Windows updates use one fixed GitHub repository. The embedded key signs
//! the release identity and MSI separately. No URLs or installer arguments
//! are accepted from the webview, manifest or command line.
use super::{artifact, Artifact};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::Deserialize;
use std::io::Write;
use std::path::Path;
use std::time::Duration;

mod policy;

const KEY: &str = include_str!("../../windows/octane-update.pub");
const RELEASES: &str = "https://github.com/Boltexx/project-octane/releases";
const LIMIT: usize = 32768;

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    payload: String,
    signature: String,
}

#[derive(Deserialize, serde::Serialize)]
#[serde(deny_unknown_fields)]
struct Manifest {
    product: String,
    target: String,
    version: String,
    signature: String,
    notes: String,
}

pub(super) struct Release {
    pub(super) version: String,
    pub(super) signature: String,
    pub(super) body: Option<String>,
    pub(super) download_url: reqwest::Url,
    pub(super) raw_json: serde_json::Value,
}

fn version(text: &str) -> Result<policy::Version, String> {
    let bad = || "expected a stable Windows Installer version".to_owned();
    let mut parts = text.split('.');
    let major = parts
        .next()
        .ok_or_else(bad)?
        .parse::<u8>()
        .map_err(|_| bad())?;
    let minor = parts
        .next()
        .ok_or_else(bad)?
        .parse::<u8>()
        .map_err(|_| bad())?;
    let patch = parts
        .next()
        .ok_or_else(bad)?
        .parse::<u16>()
        .map_err(|_| bad())?;
    if format!("{major}.{minor}.{patch}") != text {
        return Err(bad());
    }
    Ok((major, minor, patch))
}

fn asset(v: &str) -> String {
    format!("Octane-Browser-{v}-x64.msi")
}

fn verified_manifest(bytes: &[u8], current: &str) -> Result<Option<Release>, String> {
    if bytes.is_empty() || bytes.len() > LIMIT {
        return Err("invalid signed envelope size".into());
    }
    let envelope: Envelope =
        serde_json::from_slice(bytes).map_err(|_| "invalid release envelope")?;
    let payload = STANDARD
        .decode(envelope.payload)
        .map_err(|_| "invalid release encoding")?;
    let key = minisign_verify::PublicKey::decode(&artifact::decode(KEY.trim())?)
        .map_err(|_| "invalid embedded release key")?;
    let sig = minisign_verify::Signature::decode(&artifact::decode(&envelope.signature)?)
        .map_err(|_| "invalid manifest signature")?;
    key.verify(&payload, &sig, true)
        .map_err(|_| "release verification failed")?;
    let manifest: Manifest =
        serde_json::from_slice(&payload).map_err(|_| "invalid release data")?;
    if manifest.product != "Octane Browser"
        || manifest.target != "windows-x86_64"
        || manifest.notes.len() > 8192
        || manifest.signature.is_empty()
        || manifest.signature.len() > 4096
    {
        return Err("release does not match this product".into());
    }
    let v = &manifest.version;
    if !policy::newer(version(current)?, version(v)?) {
        return Ok(None);
    }
    let download_url = reqwest::Url::parse(&format!("{RELEASES}/download/v{v}/{}", asset(v)))
        .map_err(|_| "invalid release asset")?;
    Ok(Some(Release {
        raw_json: serde_json::to_value(&manifest).map_err(|_| "invalid release metadata")?,
        version: manifest.version,
        body: Some(manifest.notes),
        signature: manifest.signature,
        download_url,
    }))
}

fn allowed_redirect(url: &reqwest::Url) -> bool {
    if url.scheme() != "https"
        || url.port().is_some()
        || !url.username().is_empty()
        || url.password().is_some()
    {
        return false;
    }
    match url.host_str() {
        Some("github.com") => url
            .path()
            .starts_with("/Boltexx/project-octane/releases/download/"),
        Some(
            "release-assets.githubusercontent.com"
            | "objects.githubusercontent.com"
            | "objects-origin.githubusercontent.com"
            | "github-releases.githubusercontent.com",
        ) => true,
        _ => false,
    }
}

pub(super) fn client() -> reqwest::ClientBuilder {
    reqwest::Client::builder()
        .user_agent(concat!("OctaneBrowser/", env!("CARGO_PKG_VERSION")))
        .https_only(true)
        .referer(false)
        .redirect(reqwest::redirect::Policy::custom(|attempt| {
            if attempt.previous().len() > 5 || !allowed_redirect(attempt.url()) {
                attempt.error("unexpected release redirect")
            } else {
                attempt.follow()
            }
        }))
}

pub(super) async fn check(current: &str) -> Result<Option<Release>, String> {
    let client = client()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|_| "release transport unavailable")?;
    let mut response = client
        .get(format!(
            "{RELEASES}/latest/download/octane-windows-x64.json"
        ))
        .send()
        .await
        .map_err(|_| "could not contact the release channel")?
        .error_for_status()
        .map_err(|_| "release channel unavailable")?;
    if response.status() != reqwest::StatusCode::OK
        || response
            .content_length()
            .is_some_and(|len| len > LIMIT as u64)
    {
        return Err("invalid release channel response".into());
    }
    let mut data = Vec::new();
    while let Some(bytes) = response
        .chunk()
        .await
        .map_err(|_| "incomplete release data")?
    {
        if bytes.len() > LIMIT - data.len() {
            return Err("release envelope too large".into());
        }
        data.extend_from_slice(&bytes);
    }
    verified_manifest(&data, current)
}

pub(super) fn key() -> String {
    KEY.trim().to_owned()
}

impl Release {
    pub(super) fn validate(&self, artifact: &Artifact) -> Result<(), String> {
        // Tauri signer --app-version binds the MSI to its platform filename
        // and advertised version, in addition to the signed manifest.
        if artifact.trusted_comment().ends_with(&format!(
            "\tfile:{}\tversion:{}",
            asset(&self.version),
            self.version
        )) {
            Ok(())
        } else {
            Err("installer does not match the advertised version".into())
        }
    }

    // Keep the final signature check and the bytes it authenticated together.
    // Callers cannot hand the launcher a different buffer after verification.
    fn installation_bytes(
        &self,
        artifact: &mut Artifact,
        current: &str,
        clean_shutdown: bool,
    ) -> Result<Vec<u8>, String> {
        if !clean_shutdown {
            return Err("installation cancelled after unclean shutdown".into());
        }
        let bytes = artifact.verified_bytes()?;
        let evidence = policy::Evidence {
            clean_shutdown,
            identity_matches: self.validate(artifact).is_ok(),
            msi_header: is_msi(&bytes),
        };
        if !policy::may_install(version(current)?, version(&self.version)?, evidence) {
            return Err("refusing an older, invalid or mismatched installer".into());
        }
        Ok(bytes)
    }

    pub(super) fn launch(
        &self,
        artifact: &mut Artifact,
        pending: &Path,
        clean_shutdown: bool,
    ) -> Result<(), String> {
        let bytes = self.installation_bytes(artifact, env!("CARGO_PKG_VERSION"), clean_shutdown)?;
        let dir = pending.parent().ok_or("missing update folder")?;
        let mut file = tempfile::Builder::new()
            .prefix("octane-")
            .suffix(".msi")
            .tempfile_in(dir)
            .map_err(|_| "could not create installer")?;
        file.write_all(&bytes)
            .and_then(|_| file.as_file().sync_all())
            .map_err(|_| "could not save installer")?;
        let dst = pending.with_file_name(asset(&self.version));
        let path = file.into_temp_path();
        // Atomic replacement in the same folder. A previous interrupted
        // attempt may have left this version behind.
        path.persist(&dst)
            .map_err(|_| "could not finalize installer")?;
        std::process::Command::new(installer_path()?)
            .arg("/i")
            .arg(&dst)
            .args(["/passive", "/norestart", "OCTANEUPDATE=1"])
            .spawn()
            .map_err(|_| "Windows Installer did not start")?;
        Ok(())
    }
}

fn installer_path() -> Result<std::path::PathBuf, String> {
    use std::os::windows::ffi::OsStringExt;
    // Resolve the native system directory independently of inherited environment variables.
    let mut buf = [0u16; 512];
    // SAFETY: the binding passes the full length of this writable slice to Windows.
    let len =
        unsafe { windows::Win32::System::SystemInformation::GetSystemDirectoryW(Some(&mut buf)) }
            as usize;
    if len == 0 || len >= buf.len() {
        return Err("Windows directory unavailable".into());
    }
    let dir = std::path::PathBuf::from(std::ffi::OsString::from_wide(&buf[..len]));
    Ok(dir.join("msiexec.exe"))
}

fn is_msi(bytes: &[u8]) -> bool {
    bytes.len() >= 512 && bytes.starts_with(&[0xD0, 0xCF, 0x11, 0xE0, 0xA1, 0xB1, 0x1A, 0xE1])
}

pub(super) fn cleanup_installer(pending: &Path, current: &str) {
    if version(current).is_ok() {
        let _ = std::fs::remove_file(pending.with_file_name(asset(current)));
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn installer_uses_the_native_system_directory() {
        let exe = installer_path().unwrap();
        assert!(exe.is_absolute() && exe.is_file());
        assert!(exe.ends_with("msiexec.exe"));
    }

    #[test]
    fn updates_redirect_only_to_octane_releases_or_github_asset_servers() {
        for url in [
            "https://github.com/Boltexx/project-octane/releases/download/v1.7.0/octane-windows-x64.json",
            "https://release-assets.githubusercontent.com/github-production-release-asset/x?sig=test",
            "https://objects.githubusercontent.com/release",
        ] {
            assert!(allowed_redirect(&url.parse().unwrap()), "{url}");
        }
        for url in [
            "https://github.com/other/project-octane/releases/download/v1.7.0/file",
            "https://github.com/Boltexx/project-octane/releases/download/../edit",
            "https://release-assets.githubusercontent.com.invalid/test",
            "http://objects.githubusercontent.com/test",
            "https://objects.githubusercontent.com:9443/test",
            "https://user@github-releases.githubusercontent.com/test",
            "https://127.0.0.1/test",
        ] {
            assert!(!allowed_redirect(&url.parse().unwrap()), "{url}");
        }
    }
    #[test]
    fn only_canonical_three_part_msi_versions_are_comparable() {
        for v in [
            "1.0",
            "1.0.0.0",
            "01.2.3",
            "1.0.0-beta",
            "1.0.65536",
            "1.256.1",
            "v2.0.1",
            "1.0.3/../abc",
        ] {
            assert!(version(v).is_err());
        }
        assert!(version("1.10.0").unwrap() > version("1.9.9").unwrap());
    }

    #[test]
    fn arbitrary_json_unsigned_or_truncated_payloads_are_rejected() {
        assert!(
            verified_manifest(br#"{"payload":"e30=","signature":"ZmFrZQ=="}"#, "1.0.0").is_err()
        );
        assert!(verified_manifest(&vec![0; LIMIT + 1], "1.0.0").is_err());
        assert!(!is_msi(b"MZ"));
        assert!(!is_msi(&[0; 512]));
        minisign_verify::PublicKey::decode(&artifact::decode(KEY.trim()).unwrap()).unwrap();
    }

    #[test]
    #[ignore = "read-only check of locally signed release directory"]
    fn verify_release_kit() {
        let dir = std::path::PathBuf::from(std::env::var_os("OCTANE_RELEASE_DIR").unwrap());
        let signed = std::fs::read(dir.join("octane-windows-x64.json")).unwrap();
        let release = verified_manifest(&signed, "0.0.0").unwrap().unwrap();
        let v = &release.version;
        assert_eq!(
            std::fs::read_to_string(dir.join(format!("{}.sig", asset(v))))
                .unwrap()
                .trim(),
            release.signature
        );
        assert!(verified_manifest(&signed, v).unwrap().is_none());
        assert!(verified_manifest(&signed, "255.255.65535")
            .unwrap()
            .is_none());
        assert_eq!(
            release.download_url.as_str(),
            format!("{RELEASES}/download/v{v}/{}", asset(v))
        );
        let mut bytes = std::fs::read(dir.join(asset(v))).unwrap();
        assert!(is_msi(&bytes));
        let mut artifact = Artifact::from_bytes(&bytes, KEY.trim(), &release.signature).unwrap();
        release.validate(&artifact).unwrap();
        assert!(release
            .installation_bytes(&mut artifact, "0.0.0", false)
            .is_err());
        assert!(release.installation_bytes(&mut artifact, v, true).is_err());
        assert!(release
            .installation_bytes(&mut artifact, "255.255.65535", true)
            .is_err());
        assert_eq!(
            release
                .installation_bytes(&mut artifact, "0.0.0", true)
                .unwrap(),
            bytes
        );
        bytes[512] ^= 1;
        assert!(Artifact::from_bytes(&bytes, KEY.trim(), &release.signature).is_err());
        let mut tampered: serde_json::Value = serde_json::from_slice(&signed).unwrap();
        tampered["payload"] = serde_json::Value::String(STANDARD.encode(b"{}"));
        assert!(verified_manifest(&serde_json::to_vec(&tampered).unwrap(), "0.0.0").is_err());
    }
}

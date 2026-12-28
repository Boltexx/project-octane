//! Windows updates use one fixed GitHub repository. The embedded key signs
//! the release identity and MSI separately. No URLs or installer arguments
//! are accepted from the webview, manifest or command line.
use super::{artifact, Artifact};
use base64::{engine::general_purpose::STANDARD, Engine as _};
use serde::Deserialize;
use std::io::Write;
use std::path::Path;
use std::time::Duration;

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

fn version(text: &str) -> Result<(u8, u8, u16), String> {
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
    if version(v)? <= version(current)? {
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

pub(super) async fn check(current: &str) -> Result<Option<Release>, String> {
    let client = reqwest::Client::builder()
        .user_agent(concat!("OctaneBrowser/", env!("CARGO_PKG_VERSION")))
        .https_only(true)
        .timeout(Duration::from_secs(30))
        .redirect(reqwest::redirect::Policy::limited(5))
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

    pub(super) fn launch(&self, bytes: &[u8], pending: &Path) -> Result<(), String> {
        if version(&self.version)? <= version(env!("CARGO_PKG_VERSION"))? || !is_msi(bytes) {
            return Err("refusing an invalid or older installer".into());
        }
        let dir = pending.parent().ok_or("missing update folder")?;
        let mut file = tempfile::Builder::new()
            .prefix("octane-")
            .suffix(".msi")
            .tempfile_in(dir)
            .map_err(|_| "could not create installer")?;
        file.write_all(bytes)
            .and_then(|_| file.as_file().sync_all())
            .map_err(|_| "could not save installer")?;
        let dst = pending.with_file_name(asset(&self.version));
        let path = file.into_temp_path();
        // Atomic replacement in the same folder. A previous interrupted
        // attempt may have left this version behind.
        path.persist(&dst)
            .map_err(|_| "could not finalize installer")?;
        let system = std::env::var_os("SystemRoot")
            .map(std::path::PathBuf::from)
            .filter(|root| root.is_absolute())
            .ok_or("Windows directory unavailable")?;
        std::process::Command::new(system.join(r"System32\msiexec.exe"))
            .arg("/i")
            .arg(&dst)
            .args(["/passive", "/norestart", "OCTANEUPDATE=1"])
            .spawn()
            .map_err(|_| "Windows Installer did not start")?;
        Ok(())
    }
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
        assert_eq!(artifact.verified_bytes().unwrap(), bytes);
        bytes[512] ^= 1;
        assert!(Artifact::from_bytes(&bytes, KEY.trim(), &release.signature).is_err());
        let mut tampered: serde_json::Value = serde_json::from_slice(&signed).unwrap();
        tampered["payload"] = serde_json::Value::String(STANDARD.encode(b"{}"));
        assert!(verified_manifest(&serde_json::to_vec(&tampered).unwrap(), "0.0.0").is_err());
    }
}

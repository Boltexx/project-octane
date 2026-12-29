//! Windows update decisions. Authentication, parsing, and file access stay in
//! channel.rs. This module is also run against the independent SPARK model.

pub(crate) type Version = (u8, u8, u16);

pub(crate) fn newer(current: Version, candidate: Version) -> bool {
    candidate > current
}

#[derive(Clone, Copy, Debug)]
pub(crate) struct Evidence {
    pub clean_shutdown: bool,
    pub identity_matches: bool,
    pub msi_header: bool,
}

pub(crate) fn may_install(current: Version, candidate: Version, evidence: Evidence) -> bool {
    evidence.clean_shutdown
        && evidence.identity_matches
        && evidence.msi_header
        && newer(current, candidate)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn no_partial_evidence_or_version_rollback() {
        let current = (1, 8, 0);
        for flags in 0..8 {
            let evidence = Evidence {
                clean_shutdown: flags & 1 != 0,
                identity_matches: flags & 2 != 0,
                msi_header: flags & 4 != 0,
            };
            for candidate in [(0, 255, 65535), (1, 7, 65535), current] {
                assert!(!may_install(current, candidate, evidence));
            }
            for candidate in [(1, 8, 1), (1, 9, 0), (2, 0, 0), (255, 255, 65535)] {
                assert_eq!(may_install(current, candidate, evidence), flags == 7);
            }
        }
    }
}

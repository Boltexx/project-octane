//! Automatic Store updates only. The caller verifies the package and version,
//! then compares the live registry with the snapshot under the publication lock.

#[derive(Clone, Copy, Debug)]
pub(crate) struct Update {
    pub target_profile: u128,
    pub staged_profile: u128,
    pub same_installation: bool,
    pub snapshot_current: bool,
    pub store_only: bool,
    pub publisher_verified: bool,
    pub review_required: bool,
    pub previous_publisher_verified: bool,
    pub previous_native_grant: bool,
    pub live_native_grant: bool,
    pub staged_native_grant: bool,
}

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(crate) enum Decision {
    Discard,
    Review,
    Apply { native_grant: bool },
}

pub(crate) fn decide(update: Update) -> Decision {
    if update.target_profile != update.staged_profile
        || !update.same_installation
        || !update.snapshot_current
        || !update.store_only
        || !update.publisher_verified
        || update.live_native_grant != update.previous_native_grant
    {
        return Decision::Discard;
    }
    if update.review_required {
        return Decision::Review;
    }
    // A verified update cannot revive an unauthenticated optional grant.
    Decision::Apply {
        native_grant: update.previous_publisher_verified
            && update.live_native_grant
            && update.staged_native_grant,
    }
}

/// A permission and an identically spelled host pattern are separate grants.
/// A missing baseline cannot establish consent, even for an empty request.
pub(crate) fn requires_review<T: PartialEq>(
    baseline: Option<&[T]>,
    requested: &[T],
    prior_hosts: &[T],
    requested_hosts: &[T],
) -> bool {
    let Some(reviewed) = baseline else {
        return true;
    };
    requested.iter().any(|name| !reviewed.contains(name))
        || requested_hosts
            .iter()
            .any(|host| !prior_hosts.contains(host))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_combination_of_guards_and_grants() {
        for flags in 0u16..1024 {
            let bit = |index: u8| flags & (1u16 << index) != 0;
            let decision = decide(Update {
                target_profile: 1,
                staged_profile: if bit(0) { 1 } else { 1 | (1 << 127) },
                same_installation: bit(1),
                snapshot_current: bit(2),
                store_only: bit(3),
                publisher_verified: bit(4),
                review_required: bit(5),
                previous_publisher_verified: bit(6),
                previous_native_grant: bit(7),
                live_native_grant: bit(8),
                staged_native_grant: bit(9),
            });
            let eligible = flags & 0b11111 == 0b11111 && bit(7) == bit(8);
            let expected = match (eligible, bit(5)) {
                (false, _) => Decision::Discard,
                (true, true) => Decision::Review,
                (true, false) => Decision::Apply {
                    native_grant: bit(6) && bit(7) && bit(8) && bit(9),
                },
            };
            assert_eq!(decision, expected, "flags={flags:#012b}");
        }
    }

    #[test]
    fn exact_subsets_in_each_domain() {
        let sets: [&[u8]; 8] = [&[], &[0], &[1], &[0, 1], &[2], &[0, 2], &[1, 2], &[0, 1, 2]];
        for flags in 0usize..4096 {
            let old = flags & 7;
            let new = (flags >> 3) & 7;
            let hosts = (flags >> 6) & 7;
            let next_hosts = (flags >> 9) & 7;
            assert_eq!(
                requires_review(Some(sets[old]), sets[new], sets[hosts], sets[next_hosts]),
                new & !old != 0 || next_hosts & !hosts != 0
            );
            assert!(requires_review(
                None,
                sets[new],
                sets[hosts],
                sets[next_hosts]
            ));
        }
        assert!(!requires_review(Some(&[1, 2]), &[2, 1, 2], &[], &[]));
    }
}

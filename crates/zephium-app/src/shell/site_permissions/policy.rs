//! Site settings policy shared by Octane's shell and the SPARK comparison runner.
//! Profile identity and canonical origin equality are supplied by the caller.

#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Rejection {
    NoFocusedWindow,
    InvalidScope,
}

#[derive(Clone, Copy, Debug)]
pub struct Eligibility {
    pub persistent: bool,
    pub quarantined: bool,
    pub supported: bool,
}

/// Run at admission and again before committing a delayed catalog change.
/// The request can constrain the focused profile, never select another one.
pub fn authorize<P: Eq>(
    expected: P,
    focused: Option<P>,
    scope: Eligibility,
) -> Result<P, Rejection> {
    let profile = focused.ok_or(Rejection::NoFocusedWindow)?;
    if profile != expected || !scope.persistent || scope.quarantined || !scope.supported {
        return Err(Rejection::InvalidScope);
    }
    Ok(profile)
}

#[derive(Debug, PartialEq, Eq)]
pub enum Edit<G, D> {
    Create(D),
    Update(G, D),
    Delete(G),
}

/// A key is the full (canonical origin, permission kind) pair. Preserve the
/// matching grant's identity and revision for the store's conditional write.
pub fn plan_edit<K: Eq, G, D: Eq>(
    key: K,
    decision: Option<D>,
    grants: impl IntoIterator<Item = (K, D, G)>,
) -> Option<Edit<G, D>> {
    for (candidate, existing, grant) in grants {
        if candidate == key {
            return match decision {
                None => Some(Edit::Delete(grant)),
                Some(next) if next == existing => None,
                Some(next) => Some(Edit::Update(grant, next)),
            };
        }
    }
    decision.map(Edit::Create)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_profile_scope_is_checked_at_the_time_of_the_write() {
        let expected = 1u128;
        for focused in [None, Some(expected), Some(expected | (1 << 127))] {
            for flags in 0..8 {
                let scope = Eligibility {
                    persistent: flags & 1 != 0,
                    quarantined: flags & 2 != 0,
                    supported: flags & 4 != 0,
                };
                let result = match (focused, flags) {
                    (None, _) => Err(Rejection::NoFocusedWindow),
                    (Some(id), 5) if id == expected => Ok(id),
                    _ => Err(Rejection::InvalidScope),
                };
                assert_eq!(authorize(expected, focused, scope), result);
            }
        }
    }

    #[test]
    fn a_reset_does_not_target_a_sibling_origin_or_permission() {
        let target = ("https://meet.example", "camera");
        let other = [
            (("https://meet.example:8443", "camera"), true, 1),
            (("https://meet.example", "microphone"), false, 2),
        ];
        assert_eq!(plan_edit(target, None, other), None);
        assert_eq!(
            plan_edit(target, Some(true), other),
            Some(Edit::Create(true))
        );
        let grants = [other[0], other[1], (target, true, 3)];
        assert_eq!(plan_edit(target, None, grants), Some(Edit::Delete(3)));
        assert_eq!(plan_edit(target, Some(true), grants), None);
        assert_eq!(
            plan_edit(target, Some(false), grants),
            Some(Edit::Update(3, false))
        );
    }
}

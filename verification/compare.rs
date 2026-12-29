//! Compare the Rust decisions shipped in Octane with the SPARK oracle.
//! Build directly with rustc --edition 2021 so this runs without Cargo or WebView2.

use std::io::Write;
use std::process::{Command, Stdio};

#[path = "../desktop/src/webext/imp/updates/policy.rs"]
mod extensions;
#[path = "../crates/zephium-app/src/shell/site_permissions/policy.rs"]
mod site;
#[path = "../desktop/src/updates/channel/policy.rs"]
mod updates;

const VERSIONS: [updates::Version; 16] = [
    (0, 0, 0),
    (0, 0, 1),
    (0, 255, 65535),
    (1, 0, 0),
    (1, 6, 0),
    (1, 7, 0),
    (1, 7, 65535),
    (1, 8, 0),
    (1, 8, 1),
    (1, 9, 0),
    (1, 255, 65535),
    (2, 0, 0),
    (254, 255, 65535),
    (255, 0, 0),
    (255, 255, 65534),
    (255, 255, 65535),
];

#[derive(Default)]
struct Cases {
    input: String,
    expected: Vec<u8>,
    counts: [usize; 5],
}

impl Cases {
    fn add(&mut self, class: usize, args: std::fmt::Arguments<'_>, result: u8) {
        use std::fmt::Write;
        writeln!(self.input, "{class} {args}").unwrap();
        self.expected.push(b'0' + result);
        self.counts[class - 1] += 1;
    }

    fn compare(&self, output: &[u8]) -> Result<(), String> {
        let output =
            std::str::from_utf8(output).map_err(|e| format!("Invalid oracle output: {e}"))?;
        let mut lines = output.lines();
        for (i, (input, &expected)) in self.input.lines().zip(&self.expected).enumerate() {
            let actual = lines
                .next()
                .ok_or_else(|| format!("Missing oracle result on line {} for {input:?}", i + 1))?;
            if actual.as_bytes() != [expected] {
                return Err(format!(
                    "Line {} for {input:?}: Rust returned {}, SPARK returned {actual:?}",
                    i + 1,
                    char::from(expected)
                ));
            }
        }
        if let Some(extra) = lines.next() {
            return Err(format!("Unexpected extra oracle result: {extra:?}"));
        }
        Ok(())
    }
}

fn installer_cases(cases: &mut Cases) {
    for (a, b, c) in VERSIONS {
        for (x, y, z) in VERSIONS {
            for flags in 0..8 {
                let evidence = updates::Evidence {
                    clean_shutdown: flags & 1 != 0,
                    identity_matches: flags & 2 != 0,
                    msi_header: flags & 4 != 0,
                };
                let allowed = updates::may_install((a, b, c), (x, y, z), evidence);
                cases.add(
                    1,
                    format_args!("{a} {b} {c} {x} {y} {z} {flags}"),
                    u8::from(allowed),
                );
            }
        }
    }
}

fn site_cases(cases: &mut Cases) {
    let target = 1u128;
    for (focus, id) in [None, Some(target), Some(target | (1 << 127))]
        .into_iter()
        .enumerate()
    {
        for flags in 0..8 {
            let scope = site::Eligibility {
                persistent: flags & 1 != 0,
                quarantined: flags & 2 != 0,
                supported: flags & 4 != 0,
            };
            let result = match site::authorize(target, id, scope) {
                Err(site::Rejection::NoFocusedWindow) => 0,
                Err(site::Rejection::InvalidScope) => 1,
                Ok(authorized) => {
                    assert_eq!(authorized, target);
                    assert_eq!(Some(authorized), id);
                    2
                }
            };
            cases.add(2, format_args!("{focus} {flags}"), result);
        }
    }

    let key = ("https://meet.example", "camera");
    let decoys = [
        (("https://meet.example:8443", "camera"), true, 1),
        (("https://meet.example", "microphone"), false, 2),
    ];
    let decisions = [None, Some(false), Some(true)];
    for (existing, old) in decisions.into_iter().enumerate() {
        for (requested, next) in decisions.into_iter().enumerate() {
            let grants = decoys.into_iter().chain(old.map(|value| (key, value, 3)));
            let result = match site::plan_edit(key, next, grants) {
                None => 0,
                Some(site::Edit::Create(value)) => {
                    assert_eq!(Some(value), next);
                    1
                }
                Some(site::Edit::Update(id, value)) => {
                    assert_eq!((id, Some(value)), (3, next));
                    2
                }
                Some(site::Edit::Delete(id)) => {
                    assert_eq!((id, next), (3, None));
                    3
                }
            };
            cases.add(3, format_args!("{existing} {requested}"), result);
        }
    }
}

fn extension_cases(cases: &mut Cases) {
    for flags in 0u16..1024 {
        let bit = |index: u8| flags & (1u16 << index) != 0;
        let decision = extensions::decide(extensions::Update {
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
        let result = match decision {
            extensions::Decision::Discard => 0,
            extensions::Decision::Review => 1,
            extensions::Decision::Apply { native_grant } => 2 + u8::from(native_grant),
        };
        cases.add(4, format_args!("{flags}"), result);
    }

    // Reuse identifiers across the two domains to catch accidental cross-grants.
    let sets: [&[u8]; 8] = [&[], &[0], &[1], &[0, 1], &[2], &[0, 2], &[1, 2], &[0, 1, 2]];
    for known in 0..=1 {
        for flags in 0usize..4096 {
            let reviewed = flags & 7;
            let requested = (flags >> 3) & 7;
            let hosts = (flags >> 6) & 7;
            let next_hosts = (flags >> 9) & 7;
            let review = extensions::requires_review(
                (known == 1).then_some(sets[reviewed]),
                sets[requested],
                sets[hosts],
                sets[next_hosts],
            );
            cases.add(
                5,
                format_args!("{known} {reviewed} {requested} {hosts} {next_hosts}"),
                u8::from(review),
            );
        }
    }
}

fn generate() -> Cases {
    let mut cases = Cases::default();
    installer_cases(&mut cases);
    site_cases(&mut cases);
    extension_cases(&mut cases);
    cases
}

fn main() -> Result<(), String> {
    let oracle = std::env::args_os()
        .nth(1)
        .ok_or("Usage: compare <oracle.exe>")?;
    let cases = generate();
    let mut child = Command::new(&oracle)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .map_err(|e| format!("Cannot start {oracle:?}: {e}"))?;
    let mut stdin = child.stdin.take().unwrap();
    let input = cases.input.as_bytes();
    // Write and drain output concurrently. Dropping the writer signals EOF to Ada.
    let (result, written) = std::thread::scope(|scope| {
        let writer = scope.spawn(move || stdin.write_all(input));
        (child.wait_with_output(), writer.join().unwrap())
    });
    let output = result.map_err(|e| format!("Cannot read oracle output: {e}"))?;
    if !output.status.success() {
        return Err(format!("Oracle failed with {}", output.status));
    }
    written.map_err(|e| format!("Cannot send oracle inputs: {e}"))?;
    cases.compare(&output.stdout)?;
    let [installer, authorization, edit, extension, review] = cases.counts;
    println!(
        "Rust/SPARK agreement: installer={installer}, authorization={authorization}, \
         edit={edit}, extension={extension}, review={review}, total={}",
        cases.expected.len()
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn protocol_coverage() {
        let cases = generate();
        assert_eq!(cases.counts, [2048, 24, 9, 1024, 8192]);
        assert_eq!(cases.expected.len(), 11297);
        assert_eq!(cases.input.lines().count(), cases.expected.len());
        assert_eq!(
            cases
                .input
                .lines()
                .collect::<std::collections::HashSet<_>>()
                .len(),
            cases.expected.len()
        );
    }

    #[test]
    fn compare_rejects_reordering_malformed_and_incomplete_output() {
        let mut cases = Cases::default();
        cases.add(3, format_args!("0 0"), 0);
        cases.add(3, format_args!("0 1"), 1);
        cases.compare(b"0\n1\n").unwrap();
        cases.compare(b"0\r\n1\r\n").unwrap();
        for bad in [
            "1\n0\n",
            "0\n",
            "0\n1\n2\n",
            "0\n1\n\n",
            "0\n 1\n",
            "0\n01\n",
        ] {
            assert!(cases.compare(bad.as_bytes()).is_err(), "{bad:?}");
        }
        assert!(cases.compare(b"0\n2\n").unwrap_err().contains("3 0 1"));
    }
}

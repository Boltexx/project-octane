//! One short-lived process per preview. Only script text, an explicit argument
//! and the tab count cross into the interpreter. All browser authority, URL
//! validation and user confirmation stay in the parent.

use octane_automation::{Plan, MAX_INPUT, MAX_SOURCE};
use serde::{Deserialize, Serialize};
use std::io::{self, Read, Write};
use std::process::{Child, Command, ExitCode, Stdio};
use std::thread;
use std::time::{Duration, Instant};

const FLAG: &str = "--octane-lua-worker";
const DEADLINE: Duration = Duration::from_secs(3);
const FAILED: &str = "The Lua preview process failed. Try again.";
const TIMEOUT: &str = "Lua preview timed out.";
// JSON can encode one input byte as six bytes. The response includes up to
// 12 x 2048 bytes of URLs and 32 x 512 bytes of log messages, plus JSON.
const REQUEST_LIMIT: usize = 6 * (MAX_SOURCE + MAX_INPUT) + 128;
const RESPONSE_LIMIT: usize = 256 * 1024;

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Request {
    source: String,
    input: String,
    tab_count: usize,
}

fn read_frame(reader: impl Read, limit: usize) -> io::Result<Vec<u8>> {
    let mut bytes = Vec::new();
    reader.take(limit as u64 + 1).read_to_end(&mut bytes)?;
    if bytes.len() > limit {
        return Err(io::ErrorKind::InvalidData.into());
    }
    Ok(bytes)
}

fn serve(reader: impl Read, mut writer: impl Write) -> io::Result<()> {
    let request: Request = serde_json::from_slice(&read_frame(reader, REQUEST_LIMIT)?)?;
    let result = octane_automation::evaluate(&request.source, &request.input, request.tab_count);
    let reply = serde_json::to_vec(&result)?;
    if reply.len() > RESPONSE_LIMIT {
        return Err(io::ErrorKind::InvalidData.into());
    }
    writer.write_all(&reply)?;
    writer.flush()
}

/// Called before Tauri, its single-instance forwarding and profile startup.
/// A malformed invocation in worker mode must never fall through to startup.
pub fn run_if_worker() -> Option<ExitCode> {
    let mut args = std::env::args_os().skip(1);
    if args.next()? != FLAG {
        return None;
    }
    Some(
        if args.next().is_none() && serve(io::stdin().lock(), io::stdout().lock()).is_ok() {
            ExitCode::SUCCESS
        } else {
            ExitCode::FAILURE
        },
    )
}

struct Running(Child);

impl Drop for Running {
    fn drop(&mut self) {
        if !matches!(self.0.try_wait(), Ok(Some(_))) {
            let _ = self.0.kill();
            let _ = self.0.wait();
        }
    }
}

fn exchange(mut command: Command, frame: &[u8], deadline: Duration) -> Result<Vec<u8>, String> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        use windows::Win32::System::Threading::CREATE_NO_WINDOW;
        command.creation_flags(CREATE_NO_WINDOW.0);
    }
    command
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null());
    // Both sides consume a whole request before the worker writes a response.
    // Keep supervision independent of *both* blocking pipe operations. The
    // guard lives inside the scope so a timeout closes the child ends of the
    // pipes before the scope waits for the I/O thread.
    thread::scope(|scope| {
        let start = Instant::now();
        let mut child = Running(command.spawn().map_err(|_| FAILED)?);
        let mut input = child.0.stdin.take().ok_or(FAILED)?;
        let output = child.0.stdout.take().ok_or(FAILED)?;
        let pipes = thread::Builder::new()
            .name("lua-preview-pipes".into())
            .spawn_scoped(scope, move || {
                input.write_all(frame)?;
                drop(input);
                read_frame(output, RESPONSE_LIMIT)
            })
            .map_err(|_| FAILED)?;
        loop {
            if start.elapsed() >= deadline {
                return Err(TIMEOUT.into());
            }
            if let Some(status) = child.0.try_wait().map_err(|_| FAILED)? {
                if !status.success() {
                    return Err(FAILED.into());
                }
                return pipes.join().map_err(|_| FAILED)?.map_err(|_| FAILED.into());
            }
            thread::sleep(Duration::from_millis(10));
        }
    })
}

pub(super) fn preview(source: &str, input: &str, tab_count: usize) -> Result<Plan, String> {
    if source.len() > MAX_SOURCE || input.len() > MAX_INPUT {
        return Err("Lua script or input exceeds the size limit.".into());
    }
    let request = Request {
        source: source.to_owned(),
        input: input.to_owned(),
        tab_count,
    };
    let frame = serde_json::to_vec(&request).map_err(|_| FAILED)?;
    let exe = std::env::current_exe().map_err(|_| FAILED)?;
    let mut command = Command::new(&exe);
    command
        .env_clear()
        .current_dir(exe.parent().ok_or(FAILED)?)
        .arg(FLAG);
    let reply = exchange(command, &frame, DEADLINE)?;
    serde_json::from_slice::<Result<Plan, String>>(&reply).map_err(|_| FAILED)?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn evaluate(source: &str) -> Result<Plan, String> {
        let data = serde_json::to_vec(&Request {
            source: source.into(),
            input: "quoted \"input\" ř".into(),
            tab_count: 7,
        })
        .unwrap();
        let mut reply = Vec::new();
        serve(&data[..], &mut reply).unwrap();
        serde_json::from_slice(&reply).unwrap()
    }

    #[test]
    fn worker_returns_a_plan_and_never_a_partial_result() {
        let plan = evaluate(
            r#"octane.log(octane.input())
               octane.open("https://example.org/" .. octane.tab_count())"#,
        )
        .unwrap();
        assert_eq!(plan.logs, ["quoted \"input\" ř"]);
        assert_eq!(plan.urls, ["https://example.org/7"]);
        assert!(evaluate(r#"octane.open("https://example.org/") error("stop")"#).is_err());
    }

    #[test]
    fn request_rejects_extra_authority_and_oversized_or_trailing_data() {
        let extra = br#"{"source":"","input":"","tab_count":1,"profile":"x"}"#;
        let trailing = br#"{"source":"","input":"","tab_count":1}{}"#;
        for bytes in [&extra[..], &trailing[..], &vec![b' '; REQUEST_LIMIT + 1]] {
            let mut reply = Vec::new();
            assert!(serve(bytes, &mut reply).is_err());
            assert!(reply.is_empty());
        }
        assert!(read_frame(&[0; 9][..], 8).is_err());
        assert_eq!(read_frame(&[0; 8][..], 8).unwrap().len(), 8);
    }

    #[test]
    fn timeout_also_covers_a_worker_that_never_reads_stdin() {
        const MARKER: &str = "OCTANE_TEST_UNRESPONSIVE_LUA_CHILD";
        if std::env::var_os(MARKER).is_some() {
            thread::sleep(Duration::from_secs(10));
            return;
        }
        let mut command = Command::new(std::env::current_exe().unwrap());
        command.env_clear().env(MARKER, "1").args([
            "--exact",
            "automation::worker::tests::timeout_also_covers_a_worker_that_never_reads_stdin",
        ]);
        let start = Instant::now();
        let result = exchange(
            command,
            &vec![b' '; REQUEST_LIMIT],
            Duration::from_millis(150),
        );
        assert_eq!(result.unwrap_err(), TIMEOUT);
        assert!(start.elapsed() < Duration::from_secs(8));
    }
}

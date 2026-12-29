//! A new Lua VM builds one inert tab plan in the short-lived worker process.
//! Only the browser's main process can validate and apply a plan.
use serde::{Deserialize, Serialize};

pub const MAX_SOURCE: usize = 32 * 1024;
pub const MAX_INPUT: usize = 1024;
pub const MAX_URLS: usize = 12;
pub const MAX_LOGS: usize = 32;
pub const MAX_LOG_BYTES: usize = 512;

#[derive(Debug, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(deny_unknown_fields)]
pub struct Plan {
    pub urls: Vec<String>,
    pub logs: Vec<String>,
}

extern "C" {
    fn octane_lua_run(
        source: *const u8,
        source_len: usize,
        input: *const u8,
        input_len: usize,
        tab_count: usize,
        output: *mut u8,
        capacity: usize,
    ) -> i32;
}

pub fn check_source(source: &str) -> Result<(), String> {
    if source.len() > MAX_SOURCE || source.contains('\0') || source.starts_with('\x1b') {
        return Err("Use a UTF-8 Lua text file up to 32 KiB without binary data.".into());
    }
    Ok(())
}

pub fn evaluate(source: &str, input: &str, tab_count: usize) -> Result<Plan, String> {
    check_source(source)?;
    if source.trim().is_empty() {
        return Err("Enter a Lua script to preview.".into());
    }
    if input.len() > MAX_INPUT || input.contains('\0') {
        return Err("Script input must be text of at most 1,024 bytes.".into());
    }
    let mut buffer = vec![0u8; 48 * 1024];
    // SAFETY: the C adapter borrows the two byte slices and the disjoint output
    // buffer only for this call. Lua callbacks and protected errors stay in C.
    let used = unsafe {
        octane_lua_run(
            source.as_ptr(),
            source.len(),
            input.as_ptr(),
            input.len(),
            tab_count,
            buffer.as_mut_ptr(),
            buffer.len(),
        )
    };
    if used < 0 {
        let end = buffer.iter().position(|&b| b == 0).unwrap_or(1024);
        let message = String::from_utf8_lossy(&buffer[..end.min(1024)]);
        return Err(if message.trim().is_empty() {
            "Lua script failed.".into()
        } else {
            message.into_owned()
        });
    }
    let data = buffer
        .get(..used as usize)
        .ok_or("Invalid Lua output length.")?;
    let text = std::str::from_utf8(data).map_err(|_| "Lua output must be UTF-8 text.")?;
    let mut plan = Plan::default();
    for record in text.split_terminator('\0') {
        if let Some(url) = record.strip_prefix('U') {
            plan.urls.push(url.to_owned());
        } else if let Some(message) = record.strip_prefix('L') {
            plan.logs.push(message.to_owned());
        } else {
            return Err("Invalid Lua output record.".into());
        }
    }
    Ok(plan)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn scripts_can_loop_over_sites_and_encode_an_explicit_query() {
        let script = r#"
            local sites = {"https://example.org/", "https://example.com/"}
            octane.log("Tabs: " .. octane.tab_count())
            for _, site in ipairs(sites) do
                octane.open(site .. "?q=" .. octane.encode(octane.input()))
            end
            octane.log(math.floor(4.5))
            octane.log(true)
            octane.log(table.concat({"L", "ua"}, ""))
            octane.log(utf8.len("žluť"))
        "#;
        let result = evaluate(script, "čaj & 1+2", 7).unwrap();
        assert_eq!(result.logs, ["Tabs: 7", "4", "true", "Lua", "4"]);
        assert_eq!(
            result.urls,
            [
                "https://example.org/?q=%C4%8Daj%20%26%201%2B2",
                "https://example.com/?q=%C4%8Daj%20%26%201%2B2",
            ]
        );
    }

    #[test]
    fn environment_is_fresh_and_has_no_host_or_dynamic_loading_api() {
        let script = r#"
            assert(_VERSION == "Lua 5.4" and secret == nil)
            assert(not io and not os and not debug and not package and not require)
            assert(not _G and not load and not loadfile and not dofile and not print)
            assert(not coroutine and not pcall and not xpcall and not collectgarbage)
            assert(not getmetatable and not setmetatable and not ("x").dump)
            assert(not string.dump and not math.random and not octane.cookies)
            secret = "local"
            string.len = nil
        "#;
        assert_eq!(evaluate(script, "", 0).unwrap(), Plan::default());
        evaluate(script, "", 0).unwrap();
        evaluate("assert(string.len('abc') == 3)", "", 0).unwrap();
    }

    #[test]
    fn invalid_source_and_failed_runs_never_return_partial_plans() {
        for text in [
            "  ",
            "\x1bLua",
            "log\0",
            "local x = ",
            "octane.open(42)",
            "octane.open('https://example.org') error('stop')",
            "octane.log(string.char(0))",
            "octane.log(string.char(255))",
        ] {
            assert!(evaluate(text, "", 0).is_err(), "{text:?}");
        }
        assert!(evaluate(&"x".repeat(MAX_SOURCE + 1), "", 0).is_err());
        assert!(evaluate("return", &"x".repeat(MAX_INPUT + 1), 0).is_err());
        assert!(evaluate("return", "", 0).unwrap().urls.is_empty());
        assert_eq!(
            evaluate("error('', 0)", "", 0).unwrap_err(),
            "Lua script failed."
        );
        assert!(evaluate("local x = 1\nerror('oops')", "", 0)
            .unwrap_err()
            .contains(":2:"));
    }

    #[test]
    fn work_memory_and_output_limits_fail_closed() {
        let error = evaluate("while true do end", "", 0).unwrap_err();
        assert!(error.contains("instruction limit"), "{error}");
        let error = evaluate("local x = string.rep('x', 5000000)", "", 0).unwrap_err();
        assert!(error.contains("memory"), "{error}");
        for text in [
            "for i=1,13 do octane.open('https://example.org') end",
            "for i=1,33 do octane.log('') end",
            "octane.log(string.rep('x', 513))",
            "octane.open(string.rep('x', 2049))",
        ] {
            assert!(evaluate(text, "", 0).is_err(), "{text:?}");
        }
        let full = evaluate(
            "for i=1,12 do octane.open(string.rep('x', 2048)) end
             for i=1,32 do octane.log(string.rep('x', 512)) end",
            "",
            0,
        )
        .unwrap();
        assert_eq!((full.urls.len(), full.logs.len()), (MAX_URLS, MAX_LOGS));
    }
}

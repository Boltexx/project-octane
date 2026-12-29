// Exercise the packaged Windows worker with anonymous pipes. Never start the
// browser UI and never send the proposed URLs to the browser's shell.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { examples } from "../../frame/src/features/settings/lib/automation.ts";

const root = new URL("../../", import.meta.url);
const read = (file) => readFileSync(new URL(file, root), "utf8");
const version = read("desktop/Cargo.toml").match(/^version = "(\d+\.\d+\.\d+)"$/m)?.[1];
assert.ok(version);
const exe = fileURLToPath(new URL(`target/octane-${version}/release/Octane Browser.exe`, root));
const mode = "--octane-lua-worker";
assert.ok(readFileSync(exe).includes(mode), "The binary has no Lua worker entry point");

function run(input, extra = []) {
  const result = spawnSync(exe, [mode, ...extra], {
    env: {},
    input,
    encoding: "utf8",
    timeout: 3000,
    windowsHide: true,
    maxBuffer: 256 * 1024,
  });
  if (result.error) throw result.error;
  return result;
}

function evaluate(source, input = "") {
  const result = run(JSON.stringify({ source, input, tab_count: 7 }));
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

assert.deepEqual(evaluate(examples.sites), {
  Ok: {
    urls: ["https://github.com/Boltexx/project-octane", "https://www.lua.org/"],
    logs: [],
  },
});
assert.deepEqual(evaluate(examples.search), {
  Ok: { urls: ["https://duckduckgo.com/?q=Lua"], logs: ["Lua"] },
});
assert.deepEqual(evaluate(examples.search, "rust & lua"), {
  Ok: { urls: ["https://duckduckgo.com/?q=rust%20%26%20lua"], logs: ["rust & lua"] },
});
assert.deepEqual(
  evaluate(read("examples/automation/project-search.lua"), "čaj & 1+2"),
  {
    Ok: {
      urls: [
        "https://github.com/Boltexx/project-octane/issues?q=%C4%8Daj%20%26%201%2B2",
        "https://learn.microsoft.com/en-us/search/?terms=%C4%8Daj%20%26%201%2B2",
      ],
      logs: ["Current tabs: 7"],
    },
  },
);
assert.deepEqual(evaluate("octane.log(octane.input())", "Příliš žluťoučký"), {
  Ok: { urls: [], logs: ["Příliš žluťoučký"] },
});
for (const script of [
  "octane.open('https://example.com') error('stop')",
  "while true do end",
  "return string.rep('x', 5000000)",
  "return require('os')",
  "for i=1,13 do octane.open('https://example.org') end",
]) {
  const reply = evaluate(script);
  assert.ok(reply.Err && !reply.Ok);
}
assert.equal(run("bad request").status, 1);
assert.equal(run("{}", ["extra"]).status, 1);
console.log(`Octane Browser ${version} passed the packaged Lua worker checks.`);

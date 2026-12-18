import { spawn, execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { sessionFixture } from "./session-fixture.mjs";

const deadlineMs = 30_000;
const key = randomUUID();
const exe = resolve(process.argv[2] ?? "target/debug/OctaneBrowserFilesQA.exe");
if (
  process.platform !== "win32" ||
  basename(exe) !== "OctaneBrowserFilesQA.exe"
) {
  throw new Error(
    "Run on Windows with the isolated OctaneBrowserFilesQA.exe build.",
  );
}
const image = await readFile(exe);
if (!image.includes(Buffer.from("--files-qa-session="))) {
  throw new Error("This executable does not support isolated test sessions.");
}
const scratch = resolve("target", "edenium-qa");
await mkdir(scratch, { recursive: true });
const sessionRoot = await mkdtemp(join(scratch, "sessions-"));
const reportPath = join(sessionRoot, "results.json");
const startedAt = new Date().toISOString();
const executableSha256 = createHash("sha256").update(image).digest("hex");

const profiles = { main: key, other: randomUUID() };
const { server, reports, basePath } = sessionFixture(key);
const outcomes = [];
const diagnostics = [];
const cleanup = [];
let current;
let currentStage;
let runError;
const spawnErrors = new WeakMap();

function launch(args) {
  const child = spawn(exe, args, {
    env: { ...process.env, EDENIUM_FILES_QA_ROOT: sessionRoot },
    stdio: ["ignore", "ignore", "pipe"],
    windowsHide: true,
  });
  child.diagnostic = "";
  child.diagnosticClosed = new Promise((resolve) => {
    child.stderr.once("close", resolve);
    child.stderr.once("error", resolve);
  });
  child.stderr.setEncoding("utf8").on("data", (chunk) => {
    child.diagnostic = (child.diagnostic + chunk).slice(-65_536);
  });
  child.on("error", (error) => spawnErrors.set(child, error));
  return child;
}

async function saveDiagnostics(child, stage) {
  // The process exit event may precede the last stderr chunk; a native child
  // can also inherit the pipe, so never wait indefinitely for it to close.
  await Promise.race([child.diagnosticClosed, delay(2_000)]);
  const file = join(sessionRoot, `stderr-${stage}.log`);
  await writeFile(file, child.diagnostic, "utf8");
  diagnostics.push({ stage, file });
  return file;
}

async function until(check, label) {
  const deadline = Date.now() + deadlineMs;
  while (Date.now() < deadline) {
    const result = await check();
    if (result !== undefined) return result;
    await delay(200);
  }
  throw new Error(`Timed out waiting for ${label}.`);
}

async function close(child) {
  if (!child?.pid || child.exitCode !== null) return child?.exitCode;
  const command = `$p = Get-Process -Id ${child.pid} -ErrorAction SilentlyContinue; if ($p) { [void]$p.CloseMainWindow() }`;
  execFileSync(
    "powershell.exe",
    ["-NoProfile", "-NonInteractive", "-Command", command],
    {
      timeout: 5000,
      windowsHide: true,
    },
  );
  return until(() => child.exitCode ?? undefined, "normal browser shutdown");
}

async function run(profile, stage, expected) {
  const label = profiles[profile];
  const flag = `--files-qa-session=${label}`;
  const log = join(
    sessionRoot,
    "qa-sessions",
    `session-${label}`,
    "edenium.log",
  );
  const destination = stage === "seed" ? "login" : stage;
  const url = `http://127.0.0.1:${server.address().port}${basePath}/${destination}`;
  current = launch([flag, url]);
  currentStage = stage;
  const result = await until(async () => {
    if (spawnErrors.has(current)) throw spawnErrors.get(current);
    if (current.diagnostic.includes("startup: failed to initialize")) {
      throw new Error("The browser stopped during startup.");
    }
    if (current.exitCode !== null)
      throw new Error(`Browser exited with ${current.exitCode}.`);
    return reports.get(stage);
  }, stage).catch(async (error) => {
    const diagnostic = await readFile(log, "utf8").catch(
      () => current.diagnostic,
    );
    const lastStartup = diagnostic
      .split(/\r?\n/u)
      .filter((line) => line.includes("startup:"))
      .at(-1);
    throw new Error(
      lastStartup ? `${error.message} ${lastStartup}` : error.message,
    );
  });
  const exitCode = await close(current);
  const diagnosticFile = await saveDiagnostics(current, stage);
  if (exitCode !== 0) {
    console.error(
      `Browser shutdown diagnostics for ${stage}: ${diagnosticFile}`,
    );
  }
  current = undefined;
  currentStage = undefined;
  const passed =
    exitCode === 0 &&
    result.arrivalMatches &&
    result.loginMatches &&
    result.persistent === expected &&
    result.local === expected &&
    result.indexed === expected &&
    (stage !== "seed" || result.sessionOnly) &&
    ((stage !== "cleared" && stage !== "isolate" && stage !== "logout") ||
      !result.sessionOnly);
  outcomes.push({ stage, exitCode, ...result, passed });
}

try {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  await run("main", "seed", true);
  await run("main", "verify1", true);
  await run("main", "verify2", true);
  await run("other", "isolate", false);
  await run("main", "verify3", true);
  await run("main", "logout", false);
  await run("main", "cleared", false);
  for (const [profile, label] of Object.entries(profiles)) {
    const root = join(
      sessionRoot,
      "qa-sessions",
      `session-${label}`,
      "privileged-runtime",
    );
    const entries = await readdir(root, { withFileTypes: true });
    const remaining = entries.filter((entry) => entry.isDirectory()).length;
    cleanup.push({ profile, remaining, passed: remaining === 0 });
  }
  if (outcomes.some((row) => !row.passed) || cleanup.some((row) => !row.passed))
    process.exitCode = 1;
} catch (error) {
  runError = error instanceof Error ? error.message : String(error);
  console.error(error.message);
  process.exitCode = 1;
} finally {
  if (outcomes.length > 0) console.table(outcomes);
  if (cleanup.length > 0) {
    console.log("Privileged runtime cleanup:");
    console.table(cleanup);
  }
  if (current) {
    await close(current).catch(() => {
      // Only a child created by this run, with a disposable profile.
      current.kill();
    });
    await saveDiagnostics(current, currentStage ?? "unknown").catch((error) => {
      console.error(`Could not save browser diagnostics: ${error.message}`);
    });
  }
  server.closeAllConnections();
  server.close();
  const report = {
    version: 2,
    startedAt,
    finishedAt: new Date().toISOString(),
    executable: exe,
    executableSha256,
    status: runError
      ? "error"
      : outcomes.every((row) => row.passed) &&
          cleanup.every((row) => row.passed)
        ? "pass"
        : "fail",
    error: runError ?? null,
    outcomes,
    cleanup,
    diagnostics,
  };
  try {
    await writeFile(reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
    console.log(`Session test results saved to ${reportPath}`);
  } catch (error) {
    console.error(`Could not save session test results: ${error.message}`);
    process.exitCode = 1;
  }
}

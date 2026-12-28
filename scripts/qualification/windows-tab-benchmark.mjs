// Compare identical loopback pages in isolated browser profiles. Only the
// integration executable accepts Octane sessions. Never launch the user build.
import { spawn, execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { once } from "node:events";
import { createServer } from "node:http";
import { randomUUID } from "node:crypto";
import { access, mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { join, resolve, basename } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { performance } from "node:perf_hooks";

if (process.platform !== "win32") throw Error("Run on Windows");
const seconds = Number(process.env.OCTANE_SAMPLE_SECONDS ?? 15);
if (!Number.isInteger(seconds) || seconds < 5 || seconds > 3600)
  throw Error("Invalid sample duration");
const powershell = process.env.OCTANE_PWSH || "powershell.exe";
const folder = resolve("target", "performance");
await mkdir(folder, { recursive: true });
const out = await mkdtemp(join(folder, "run-"));
const cases = [1, 10, 30, 100];
const browsers = {
  octane:
    process.env.OCTANE_QA_EXE ||
    resolve("target/debug/OctaneBrowserFilesQA.exe"),
  chrome:
    process.env.OCTANE_CHROME_EXE ||
    "C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
  edge:
    process.env.OCTANE_EDGE_EXE ||
    "C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
};
const selected = process.argv.slice(2);
if (selected.length === 1 && selected[0] === "control") {
  browsers.control =
    process.env.EDENIUM_TEST_CHROMIUM ||
    createRequire(new URL("../../frame/package.json", import.meta.url))(
      "playwright",
    ).chromium.executablePath();
}
if (selected.some((key) => !Object.hasOwn(browsers, key)))
  throw Error("Use octane, chrome or edge");
// Explicit harness verification only. Headless results cannot stand in for
// any of the desktop browsers and are never part of a default comparison.

const report = {
  started: new Date().toISOString(),
  seconds,
  headlessControl: selected[0] === "control",
  rows: [],
};
const fixture =
  '<!doctype html><meta charset="utf-8"><title>Octane test</title><style>body{display:grid;grid-template-columns:repeat(4,1fr);font:15px system-ui}article{padding:10px;border:1px solid #999}</style>' +
  Array.from(
    { length: 100 },
    (_, i) =>
      "<article><b>Article " +
      i +
      "</b><p>Local browser benchmark, no remote pages.</p></article>",
  ).join("") +
  '<script>addEventListener("load",()=>fetch(location.pathname+"/ready",{method:"POST"}))</script>';

async function launch(name, exe) {
  const token = randomUUID();
  const scratch = join(out, name);
  await mkdir(scratch);
  const loaded = new Set();
  const server = createServer((req, res) => {
    const parts = req.url.split("/");
    const id = Number(parts[2]);
    if (parts[1] !== token || !Number.isInteger(id) || id < 0 || id >= 100) {
      res.writeHead(404).end();
      return;
    }
    res.setHeader("Cache-Control", "no-store");
    if (parts[3] === "ready" && req.method === "POST") {
      loaded.add(id);
      res.writeHead(204).end();
      return;
    }
    res
      .writeHead(200, { "Content-Type": "text/html; charset=utf-8" })
      .end(fixture);
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  let root,
    control,
    browser,
    context,
    diagnostic = "";
  const url = (i) =>
    "http://127.0.0.1:" + server.address().port + "/" + token + "/" + i;
  const args =
    name === "octane"
      ? ["--files-qa-session=" + token]
      : [
          "--user-data-dir=" + join(scratch, "data"),
          "--no-first-run",
          "--no-default-browser-check",
          "--disable-background-networking",
          "--disable-sync",
          "--disable-extensions",
          "--window-size=1280,800",
        ];
  const launchBatch = (start, count) => {
    const child = spawn(
      exe,
      [...args, ...Array.from({ length: count }, (_, i) => url(i + start))],
      {
        env: { ...process.env, EDENIUM_FILES_QA_ROOT: scratch },
        windowsHide: true,
        stdio: ["ignore", "ignore", "pipe"],
      },
    );
    child.stderr.setEncoding("utf8").on("data", (chunk) => {
      diagnostic = (diagnostic + chunk).slice(-20000);
    });
    child.on("error", (error) => {
      diagnostic += error.message;
    });
    return child;
  };
  const waitFor = async (count, timeout) => {
    const stop = performance.now() + timeout;
    while (loaded.size < count) {
      if (/startup: failed to initialize/.test(diagnostic)) {
        throw Error(
          /boot registry key/.test(diagnostic)
            ? "WebView2 boot registry unavailable"
            : "Octane startup failed",
        );
      }
      if (!root.pid || root.exitCode !== null || root.signalCode !== null)
        throw Error(
          /crash server failed/.test(diagnostic)
            ? "Browser crash reporter failed at startup"
            : "Isolated browser exited during test (code " +
                root.exitCode +
                ")",
        );
      if (performance.now() > stop)
        throw Error("Page readiness timed out at " + loaded.size + "/" + count);
      await sleep(20);
    }
  };
  try {
    let count = 0;
    for (const target of cases) {
      const start = performance.now();
      while (count < target) {
        // The native external link intake admits at most 16 targets at once.
        const n = Math.min(10, target - count);
        if (name === "control") {
          if (!control) {
            const { chromium } = createRequire(
              new URL("../../frame/package.json", import.meta.url),
            )("playwright");
            control = await chromium.launchServer({
              executablePath: exe,
              headless: true,
              host: "127.0.0.1",
            });
            root = control.process();
            browser = await chromium.connect(control.wsEndpoint());
            context = await browser.newContext({
              viewport: { width: 1280, height: 800 },
            });
            await context.route("**/*", (route) =>
              route.request().url().startsWith(url(""))
                ? route.continue()
                : route.abort(),
            );
          }
          await Promise.all(
            Array.from({ length: n }, async (_, i) => {
              const page = await context.newPage();
              await page.goto(url(count + i));
            }),
          );
          if (context.pages().length !== count + n)
            throw Error("Unexpected page count in control");
        } else if (!root) root = launchBatch(count, n);
        else {
          const helper = launchBatch(count, n);
          const ended = once(helper, "exit");
          try {
            const code = await Promise.race([
              ended.then(([c]) => c),
              sleep(15000, null, { ref: false }),
            ]);
            if (code !== 0)
              throw Error("Could not hand off new tabs to the test instance");
          } finally {
            if (helper.exitCode === null && helper.signalCode === null)
              helper.kill();
          }
        }
        count += n;
        await waitFor(count, 35000);
      }
      const loadMs = Math.round(performance.now() - start);
      await sleep(3000);
      const output = join(scratch, "tabs-" + target);
      execFileSync(
        powershell,
        [
          "-NoProfile",
          "-NonInteractive",
          "-File",
          resolve("scripts/qualification/windows-browser-resources.ps1"),
          "-RootProcessId",
          String(root.pid),
          "-Seconds",
          String(seconds),
          "-OutputDirectory",
          output,
        ],
        {
          windowsHide: true,
          timeout: (seconds + 45) * 1000,
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      const stats = JSON.parse(
        (await readFile(join(output, "summary.json"), "utf8")).replace(
          /^\uFEFF/,
          "",
        ),
      );
      const row = {
        browser: name,
        tabs: target,
        loaded: loaded.size,
        batchLoadMs: loadMs,
        ...stats,
      };
      report.rows.push(row);
      console.log(
        name,
        target,
        loadMs + "ms",
        stats.medianPrivateMiB.toFixed(1) + "MiB",
        stats.cpuPercent.toFixed(2) + "%",
        stats.partialSamples + " partial samples",
      );
    }
  } finally {
    if (control) {
      await browser?.close().catch(() => {});
      await control.close().catch(() => control.kill());
    } else if (
      root?.pid &&
      root.exitCode === null &&
      root.signalCode === null
    ) {
      try {
        execFileSync(
          powershell,
          [
            "-NoProfile",
            "-NonInteractive",
            "-Command",
            "$p=Get-Process -Id " +
              root.pid +
              " -ErrorAction Stop; [void]$p.CloseMainWindow()",
          ],
          { windowsHide: true, timeout: 5000, stdio: "ignore" },
        );
      } catch {}
      for (
        let i = 0;
        i < 50 && root.exitCode === null && root.signalCode === null;
        i++
      )
        await sleep(100);
      if (root.exitCode === null && root.signalCode === null) {
        // Only the child created above, with its own disposable profile.
        root.kill();
        report.rows.push({
          browser: name,
          warning: "Test instance did not close normally",
        });
      }
    }
    server.closeAllConnections();
    server.close();
    if (name === "octane") {
      const logged = await readFile(
        join(scratch, "qa-sessions", "session-" + token, "edenium.log"),
        "utf8",
      ).catch(() => "");
      report.octaneMilestones = [
        ...(logged + "\n" + diagnostic).matchAll(
          /startup_timing pid=\d+ stage=\w+ elapsed_ms=\d+ clock=\w+/g,
        ),
      ].map((match) => match[0]);
    }
  }
}

console.log("Results", out);
for (const [name, exe] of Object.entries(browsers)) {
  if (selected.length && !selected.includes(name)) continue;
  try {
    await access(exe);
    if (
      name === "octane" &&
      (basename(exe) !== "OctaneBrowserFilesQA.exe" ||
        !(await readFile(exe)).includes("--files-qa-session="))
    )
      throw Error("Expected the isolated file-workflows-qa build");
    await launch(name, exe);
  } catch (error) {
    const reason =
      error.code === "ENOENT"
        ? "Browser executable not found"
        : error.message.split(/\r?\n/)[0];
    report.rows.push({ browser: name, error: reason });
    console.error(name, reason);
    process.exitCode = 1;
  }
  await writeFile(join(out, "report.json"), JSON.stringify(report, null, 2));
}

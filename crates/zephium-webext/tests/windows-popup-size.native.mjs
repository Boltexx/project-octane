// Build webext-lab-windows with --features lab, then run this file with node --test.
// Set OCTANE_SURFSHARK_FIXTURE or OCTANE_BITWARDEN_FIXTURE to a disposable, unpacked
// extension directory staged under target. Never point it at a live install.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../../", import.meta.url));
const target = join(root, "target");
const lab = join(target, "debug/webext-lab-windows.exe");
const surfshark = process.env.OCTANE_SURFSHARK_FIXTURE;
const bitwarden = process.env.OCTANE_BITWARDEN_FIXTURE;
const windows = process.platform === "win32";
const measure = `
  const controls = [...document.querySelectorAll('button,a')].map(e => e.getBoundingClientRect());
  return {
    viewport: innerWidth, height: innerHeight, scale: devicePixelRatio,
    body: document.body.getBoundingClientRect().width,
    scroll: document.documentElement.scrollWidth,
    rightEdge: Math.max(0, ...controls.map(r => r.right))
  };
`;

function stagedPackage(folder) {
  const staged = realpathSync(folder);
  assert.equal(
    dirname(staged),
    realpathSync(target),
    "Use a staged folder directly under target",
  );
  return staged;
}

function layout(t, folder, logicalWidth) {
  const dir = mkdtempSync(join(target, "popup-size-"));
  const path = join(dir, "scenario.json");
  const steps = [
    { load: folder, label: "extension" },
    { view: "panel", popup_viewport: true, logical_width: logicalWidth },
    { in: "panel", popup: true },
    { sleep: 1600 },
    { in: "panel", eval: measure, label: "layout" },
  ];
  writeFileSync(path, JSON.stringify(steps));
  const result = spawnSync(lab, [path, join(dir, "lab")], {
    cwd: root,
    encoding: "utf8",
    windowsHide: true,
    timeout: 90000,
  });
  assert.equal(result.status, 0, "WebView2 lab failed");
  // Keep only numeric layout observations. Discard raw lab output.
  const events = result.stdout
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
  const completed = events.filter((e) => e.kind === "step").map((e) => e.value);
  assert.equal(completed.length, steps.length);
  assert.ok(completed.every((step) => step.ok));
  const extension = completed.find((step) => step.label === "extension").result;
  const dimensions = completed.find((step) => step.label === "layout").result
    .result.value;
  const widths = events
    .filter((e) => e.kind === "ipc" && e.value.payload?.kind === "popup-size")
    .map((e) => e.value.payload.width);
  assert.ok(widths.length && widths.every(Number.isFinite));
  assert.ok(Object.values(dimensions).every(Number.isFinite));
  t.diagnostic(JSON.stringify({ ...dimensions, widths }));
  return { id: extension.id, ...dimensions, widths };
}

test(
  "A narrow popup still measures its own width in the standard viewport",
  { skip: !windows },
  (t) => {
    const panel = layout(t, "crates/zephium-webext-windows/fixtures/popup");
    assert.equal(panel.viewport, 400);
    assert.equal(panel.body, 280);
    assert.ok(panel.widths.includes(280));
  },
);

test(
  "Surfshark initializes its wide layout on the first popup navigation",
  { skip: !windows || !surfshark },
  (t) => {
    const staged = stagedPackage(surfshark);
    const before = layout(t, staged, 400);
    const current = layout(t, staged);
    assert.equal(before.id, "ailoabdmgclmfmhdagmlohpjlbpffblp");
    assert.equal(current.id, before.id);
    assert.equal(before.viewport, 400);
    assert.ok(before.body <= 400 && before.widths[0] <= 400);
    assert.equal(current.viewport, 800);
    assert.equal(current.height, 600);
    assert.equal(current.widths[0], 800);
    assert.equal(current.body, 800);
    assert.ok(current.scroll <= current.viewport);
    assert.ok(current.rightEdge > 400 && current.rightEdge <= current.viewport);
  },
);

test(
  "Bitwarden keeps its original popup viewport",
  { skip: !windows || !bitwarden },
  (t) => {
    const staged = stagedPackage(bitwarden);
    const before = layout(t, staged, 400);
    const current = layout(t, staged);
    assert.equal(current.id, "nngceckbapebfimnlniiiahkandclblb");
    assert.equal(current.viewport, 400);
    assert.equal(current.height, 600);
    assert.equal(current.body, before.body);
    assert.equal(current.widths.at(-1), before.widths.at(-1));
  },
);

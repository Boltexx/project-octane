// Release workstation companion. Git performs its own authentication. GitHub CLI
// owns API authentication. No credentials or private keys are read here.
import { execFileSync, spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../..");
process.chdir(root);
const repo = "Boltexx/project-octane";
const remote = "https://github.com/" + repo + ".git";
const [mode, version, tip, archiveHash, msiHash, jsonHash, sigHash] =
  process.argv.slice(2);
if (
  !["--verify", "--push", "--publish"].includes(mode) ||
  !/^\d+\.\d+\.\d+$/.test(version) ||
  !/^[0-9a-f]{40}$/.test(tip)
)
  throw Error("Use the versioned release launcher.");
const tag = "v" + version;
const archive = resolve("target", "Octane-" + version + ".bundle");
const dir = resolve("target", "release-" + version);
const name = "Octane-Browser-" + version + "-x64.msi";
const artifacts = [name, "octane-windows-x64.json", name + ".sig"];
const paths = artifacts.map((file) => resolve(dir, file));
const hashes = [msiHash, jsonHash, sigHash];
const git = (...args) =>
  execFileSync("git", args, {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "inherit"],
  }).trim();
const gh = (...args) => execFileSync("gh", args, { stdio: "inherit" });
function requireMatch(condition, reason) {
  if (!condition) throw Error(reason);
}
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
function checkFile(path, hash) {
  requireMatch(
    hash && digest(readFileSync(path)) === hash.toLowerCase(),
    "Changed release input: " + path,
  );
}
function checkLocal() {
  checkFile(archive, archiveHash);
  paths.forEach((file, i) => checkFile(file, hashes[i]));
  git("bundle", "verify", archive);
  requireMatch(
    git("bundle", "list-heads", archive, "refs/heads/main") ===
      tip + " refs/heads/main",
    "Source commit mismatch",
  );
  requireMatch(
    git("remote", "get-url", "--push", "--all", "origin") === remote,
    "Unexpected origin",
  );
  const envelope = JSON.parse(readFileSync(paths[1], "utf8"));
  const manifest = JSON.parse(Buffer.from(envelope.payload, "base64"));
  requireMatch(
    manifest.version === version &&
      manifest.product === "Octane Browser" &&
      manifest.target === "windows-x86_64" &&
      manifest.signature === readFileSync(paths[2], "utf8").trim(),
    "Mismatched release metadata",
  );
  return manifest.notes;
}
async function checkPublic() {
  const request = await fetch("https://api.github.com/repos/" + repo, {
    redirect: "error",
    signal: AbortSignal.timeout(15000),
  });
  requireMatch(request.ok, "Cannot verify public repository.");
  const result = await request.json();
  requireMatch(
    result.full_name === repo &&
      result.visibility === "public" &&
      result.private === false &&
      result.default_branch === "main",
    "Repository is not public or has changed.",
  );
}
async function publish(notes) {
  await checkPublic();
  const refs = () =>
    git("ls-remote", remote, "refs/heads/main", "refs/tags/" + tag).split(
      /\r?\n/,
    );
  const old = refs();
  const head = old.find((x) => x.endsWith("\trefs/heads/main"))?.split("\t")[0];
  const existing = old.find((x) => x.endsWith("\trefs/tags/" + tag));
  requireMatch(
    !existing || existing.startsWith(tip + "\t"),
    "Tag already points at another commit.",
  );
  git("bundle", "unbundle", archive);
  requireMatch(head, "No main branch.");
  git("merge-base", "--is-ancestor", head, tip);
  // No force, no working tree change, no partial branch/tag update.
  git(
    "push",
    "--atomic",
    "--no-follow-tags",
    remote,
    tip + ":refs/heads/main",
    tip + ":refs/tags/" + tag,
  );
  const actual = refs();
  for (const ref of ["refs/heads/main", "refs/tags/" + tag])
    requireMatch(
      actual.includes(tip + "\t" + ref),
      "Remote ref mismatch: " + ref,
    );
  console.log("Verified main and " + tag + " at " + tip);
  // Compare the published tree against working files through an isolated
  // index. Leave staged changes and in-progress Git operations alone.
  if (
    git("branch", "--show-current") === "main" &&
    git("rev-parse", "HEAD") === head &&
    head !== tip &&
    !git("diff", "--cached", "--name-only", "HEAD") &&
    !process.env.GIT_INDEX_FILE
  ) {
    const { existsSync, mkdtempSync, unlinkSync, rmdirSync } =
      await import("node:fs");
    const operations = [
      "MERGE_HEAD",
      "CHERRY_PICK_HEAD",
      "REVERT_HEAD",
      "rebase-apply",
      "rebase-merge",
    ];
    if (
      !operations.some((op) => existsSync(git("rev-parse", "--git-path", op)))
    ) {
      const tmp = mkdtempSync(resolve(root, "target", "publish-index-"));
      const index = resolve(tmp, "index");
      const isolated = (...args) =>
        execFileSync("git", args, {
          env: { ...process.env, GIT_INDEX_FILE: index },
          encoding: "utf8",
        }).trim();
      try {
        isolated("read-tree", tip);
        if (
          !isolated("diff", "--name-only", "--") &&
          git("rev-parse", "HEAD") === head &&
          !git("diff", "--cached", "--name-only", "HEAD")
        ) {
          git("reset", "--mixed", "--quiet", tip);
          git("fetch", "--no-tags", "origin", "main");
        }
      } finally {
        if (existsSync(index)) unlinkSync(index);
        rmdirSync(tmp);
      }
    }
  }
  if (mode === "--push") {
    console.log(
      "Source and tag verified. No GitHub Release has been created by this command.\n" +
        "Open https://github.com/" +
        repo +
        "/releases/new and select " +
        tag +
        ". Upload all three files from " +
        dir,
    );
    return;
  }
  if (
    spawnSync("gh", ["auth", "status", "--hostname", "github.com"], {
      stdio: "ignore",
    }).status !== 0
  ) {
    console.log(
      "GitHub CLI is not signed in. Source and tag are ready. Publish the three files from " +
        dir +
        " for " +
        tag +
        " on https://github.com/" +
        repo +
        "/releases/new",
    );
    process.exitCode = 2;
    return;
  }
  await checkPublic();
  checkLocal();
  const query = [
    "release",
    "view",
    tag,
    "--repo",
    "github.com/" + repo,
    "--json",
    "isDraft,assets",
  ];
  const oldRelease = spawnSync("gh", query, { encoding: "utf8" });
  if (oldRelease.status !== 0) {
    gh(
      "release",
      "create",
      tag,
      ...paths,
      "--draft",
      "--verify-tag",
      "--repo",
      "github.com/" + repo,
      "--title",
      "Octane Browser " + version,
      "--notes",
      notes,
    );
  }
  const state = JSON.parse(execFileSync("gh", query, { encoding: "utf8" }));
  requireMatch(
    state.assets.length === 3,
    "Unexpected asset count. Check draft.",
  );
  for (let i = 0; i < paths.length; i++) {
    const asset = state.assets.find((a) => a.name === artifacts[i]);
    requireMatch(
      asset &&
        asset.state === "uploaded" &&
        asset.size === readFileSync(paths[i]).length &&
        (!asset.digest || asset.digest === "sha256:" + hashes[i].toLowerCase()),
      "Incomplete release asset: " + artifacts[i],
    );
  }
  if (state.isDraft) {
    await checkPublic();
    gh(
      "release",
      "edit",
      tag,
      "--repo",
      "github.com/" + repo,
      "--draft=false",
      "--latest",
    );
  }
  for (let i = 0; i < paths.length; i++) {
    const link =
      "https://github.com/" +
      repo +
      "/releases/" +
      (i === 1 ? "latest/download/" : "download/" + tag + "/") +
      artifacts[i];
    const response = await fetch(link, { signal: AbortSignal.timeout(90000) });
    requireMatch(
      response.ok &&
        digest(Buffer.from(await response.arrayBuffer())) ===
          hashes[i].toLowerCase(),
      "Public download did not verify: " + artifacts[i],
    );
  }
  console.log(
    "Public release verified https://github.com/" +
      repo +
      "/releases/tag/" +
      tag,
  );
}

try {
  const notes = checkLocal();
  console.log(
    "Local source and signed release assets match the release launcher.",
  );
  if (mode !== "--verify") await publish(notes);
} catch (error) {
  console.error(error.cause?.code || error.message);
  process.exitCode = 1;
}

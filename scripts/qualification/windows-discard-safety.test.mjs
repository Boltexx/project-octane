import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";

const { chromium } = createRequire(
  new URL("../../frame/package.json", import.meta.url),
)("playwright");
const source = await readFile(
  new URL("../../crates/zephium-engine/src/host/scripts.rs", import.meta.url),
  "utf8",
);
const bootstrap = source
  .split('const DISCARD_SAFETY_BOOTSTRAP_JS: &str = r#"')[1]
  .split('"#;')[0];
function query(name) {
  const match = source.match(new RegExp(`const ${name}: &str =\\s*"([^"]+)";`));
  assert.ok(match, name);
  return match[1];
}
const discard = query("DISCARD_TOP_QUERY_JS");
const discardBootstrap = query("DISCARD_BOOTSTRAP_TOP_QUERY_JS");
const suspend = query("SUSPEND_ACTIVITY_QUERY_JS");

test("Windows discard probes preserve trusted edits past the grace period while allowing lossless sleep", async () => {
  const browser = await chromium.launch({
    executablePath: process.env.EDENIUM_TEST_CHROMIUM || undefined,
  });
  try {
    const page = await browser.newPage();
    await page.route("**/*", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: `<!doctype html><form>
          <input id="controlled" oninput="this.defaultValue=this.value">
          <textarea id="cleared" oninput="window.draft=this.value;this.form.reset()"></textarea>
          <input id="custom" onbeforeinput="window.draft=event.data;event.preventDefault()">
        </form>`,
      }),
    );
    await page.addInitScript({ content: bootstrap });
    // Virtual time advances the native performance clock captured at startup.
    // Replace the initial document so the history gate admits a clean page.
    const cdp = await page.context().newCDPSession(page);
    async function advance(budget) {
      const elapsed = once(cdp, "Emulation.virtualTimeBudgetExpired");
      await cdp.send("Emulation.setVirtualTimePolicy", {
        policy: "advance",
        budget,
      });
      await elapsed;
    }
    await Promise.all([
      page.waitForURL("https://fixture.invalid/"),
      page.evaluate(() => location.replace("https://fixture.invalid/")),
    ]);
    for (const id of ["controlled", "cleared", "custom"]) {
      await advance(2000);
      assert.equal(await page.evaluate(discard), 1);
      const field = page.locator("#" + id);
      await field.dispatchEvent("input");
      await advance(601000);
      assert.equal(await page.evaluate(discard), 1, "synthetic input");
      await field.pressSequentially("a");
      assert.equal(await field.inputValue(), id === "controlled" ? "a" : "");
      if (id !== "controlled") {
        assert.equal(await page.evaluate(() => window.draft), "a");
      }
      await advance(601000);
      assert.equal(await page.evaluate(discard), 256, id);
      assert.equal(await page.evaluate(discardBootstrap), 256, id);
      assert.equal(await page.evaluate(suspend), 1, id);
      await cdp.send("Emulation.setVirtualTimePolicy", { policy: "advance" });
      await page.reload();
    }
    await advance(2000);
    assert.equal(await page.evaluate(discard), 1, "new document");
  } finally {
    await browser.close();
  }
});

test("a running audio context still vetoes suspension on a protected page", async () => {
  const browser = await chromium.launch({
    executablePath: process.env.EDENIUM_TEST_CHROMIUM || undefined,
  });
  try {
    const page = await browser.newPage();
    await page.setContent(
      '<input><button onclick="window.audio = new AudioContext()">Start</button>',
    );
    await page.addScriptTag({ content: bootstrap });
    await page.locator("input").pressSequentially("a");
    await page.getByRole("button").click();
    await page.evaluate(() => window.audio.resume());
    assert.equal((await page.evaluate(suspend)) & 32, 32);
    assert.equal(await page.evaluate(discard), 256);
    await page.evaluate(() => window.audio.close());
    assert.equal(await page.evaluate(suspend), 1);
    assert.equal(await page.evaluate(discard), 256);
  } finally {
    await browser.close();
  }
});

test("live synthetic camera and microphone tracks veto sleep and discard without a media element", async () => {
  const browser = await chromium.launch({
    executablePath: process.env.EDENIUM_TEST_CHROMIUM || undefined,
    args: [
      "--use-fake-device-for-media-stream",
      "--use-fake-ui-for-media-stream",
    ],
  });
  try {
    const page = await browser.newPage();
    await page.route("**/*", (route) =>
      route.fulfill({
        contentType: "text/html",
        body: "<!doctype html><body>Call</body>",
      }),
    );
    await page.addInitScript({ content: bootstrap });
    await Promise.all([
      page.waitForURL("https://fixture.invalid/"),
      page.evaluate(() => location.replace("https://fixture.invalid/")),
    ]);
    await page.evaluate(async () => {
      window.stream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: true,
      });
    });
    const tracks = () =>
      page.evaluate(() =>
        window.stream
          .getTracks()
          .map((track) => track.readyState)
          .sort(),
      );
    assert.deepEqual(await tracks(), ["live", "live"]);
    assert.equal((await page.evaluate(suspend)) & 64, 64);
    assert.equal((await page.evaluate(discard)) & 64, 64);
    await page.evaluate(() => window.stream.getVideoTracks()[0].stop());
    assert.equal((await page.evaluate(suspend)) & 64, 64);
    assert.equal((await page.evaluate(discard)) & 64, 64);
    assert.deepEqual(await tracks(), ["ended", "live"]);
    await page.evaluate(() => {
      window.clonedStream = window.stream.clone();
      window.stream.getAudioTracks()[0].stop();
    });
    await page.waitForFunction(() => performance.now() > 1500);
    assert.deepEqual(await tracks(), ["ended", "ended"]);
    assert.equal((await page.evaluate(suspend)) & 64, 64, "stream clone");
    assert.equal((await page.evaluate(discard)) & 64, 64, "stream clone");
    await page.evaluate(() => {
      const source = window.clonedStream.getAudioTracks()[0];
      window.clonedTrack = source.clone();
      source.stop();
    });
    assert.equal((await page.evaluate(suspend)) & 64, 64, "track clone");
    assert.equal((await page.evaluate(discard)) & 64, 64, "track clone");
    await page.evaluate(() => window.clonedTrack.stop());
    assert.equal(await page.evaluate(suspend), 1);
    assert.equal(await page.evaluate(discard), 1);
  } finally {
    await browser.close();
  }
});

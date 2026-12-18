import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { createRequire } from "node:module";
import test from "node:test";

const { chromium } = createRequire(
  new URL("../../frame/package.json", import.meta.url),
)("playwright");
const input = await readFile(
  new URL(
    "../../crates/zephium-engine/src/host/popup_input.js",
    import.meta.url,
  ),
  "utf8",
);

test("the WebView2 input bridge reports actual clicks and keyboard input only", async () => {
  const browser = await chromium.launch({
    executablePath: process.env.EDENIUM_TEST_CHROMIUM || undefined,
  });
  try {
    const page = await browser.newPage();
    await page.setContent("<button>Sign in</button>");
    await page.evaluate(() => {
      globalThis.reports = [];
      window.chrome ??= {};
      window.chrome.webview = { postMessage: (value) => reports.push(value) };
    });
    await page.addScriptTag({
      content: input.replace("__TOKEN__", '"fixture"'),
    });
    const button = page.getByRole("button");
    await button.dispatchEvent("pointerdown");
    await button.dispatchEvent("keydown");
    assert.deepEqual(await page.evaluate(() => reports), []);
    await button.click();
    assert.deepEqual(await page.evaluate(() => reports), ["fixture"]);
    await button.press("Enter");
    assert.deepEqual(await page.evaluate(() => reports), [
      "fixture",
      "fixture",
    ]);
  } finally {
    await browser.close();
  }
});

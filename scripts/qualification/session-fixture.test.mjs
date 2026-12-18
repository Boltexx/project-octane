import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { sessionFixture } from "./session-fixture.mjs";

const { chromium } = createRequire(
  new URL("../../frame/package.json", import.meta.url),
)("playwright");

// Check the fixture independently. This is not a native Octane qualification.
test("Chromium reference: rotation, separate storage, no replay and durable logout", async () => {
  const root = await mkdtemp(join(tmpdir(), "octane-reference-"));
  const { server, reports, basePath } = sessionFixture(randomUUID());
  try {
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const url = `http://127.0.0.1:${server.address().port}${basePath}`;
    for (const stage of [
      "seed",
      "verify1",
      "verify2",
      "isolate",
      "verify3",
      "logout",
      "cleared",
    ]) {
      const expected = ["seed", "verify1", "verify2", "verify3"].includes(
        stage,
      );
      const profile = join(root, stage === "isolate" ? "other" : "main");
      const context = await chromium.launchPersistentContext(profile, {
        executablePath: process.env.EDENIUM_TEST_CHROMIUM || undefined,
      });
      try {
        const page = await context.newPage();
        await page.goto(url + "/" + (stage === "seed" ? "login" : stage));
        await page.getByText("Recorded", { exact: true }).waitFor();
        const row = reports.get(stage);
        assert.ok(row.arrivalMatches && row.loginMatches, stage);
        assert.equal(row.persistent, expected, stage);
        assert.equal(row.local, expected, stage);
        assert.equal(row.indexed, expected, stage);
        if (!expected) assert.equal(row.sessionOnly, false, stage);
        if (stage === "logout") {
          for (const action of ["seed", "verify2", "logout"]) {
            const response = await page.goto(url + "/" + action);
            assert.equal(response.status(), 410);
          }
        }
      } finally {
        await context.close();
      }
    }
  } finally {
    server.closeAllConnections();
    server.close();
    await rm(root, { recursive: true, force: true, maxRetries: 3 });
  }
});

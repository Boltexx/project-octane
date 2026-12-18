import assert from "node:assert/strict";
import test from "node:test";
import { loginMatches, loginStages, transition } from "./session-cookies.mjs";

const original = "edenium_fixture_login=synthetic";
const rotated = "edenium_fixture_login=rotated";

test("the first request and the report must both carry the right login", () => {
  for (const [stage, before, after] of [
    ["seed", undefined, original],
    ["verify1", original, original],
    ["verify2", original, rotated],
    ["isolate", undefined, undefined],
    ["verify3", rotated, rotated],
    ["logout", rotated, undefined],
    ["cleared", undefined, undefined],
  ]) {
    const expected = loginStages.get(stage);
    assert.ok(loginMatches(before, expected.before), stage);
    assert.ok(loginMatches(after, expected.after), stage);
    const changes = transition(stage, before, "/fixture");
    if (before === after) {
      assert.deepEqual(changes, []);
    } else {
      assert.equal(changes[0].split(";")[0], after ?? "edenium_fixture_login=");
      assert.match(changes[0], /Path=\/fixture; HttpOnly; SameSite=Lax/u);
      assert.ok(changes[0].endsWith(after ? "Max-Age=86400" : "Max-Age=0"));
    }
  }
});

test("rotation cannot repair a lost login or accept ambiguous values", () => {
  for (const header of [
    undefined,
    rotated,
    `${original}; ${rotated}`,
    "other=1",
  ]) {
    assert.deepEqual(transition("verify2", header, "/fixture"), []);
    assert.equal(loginMatches(header, "synthetic"), false);
  }
  assert.ok(loginMatches(`other=1; ${original}`, "synthetic"));
  assert.equal(loginMatches(original, loginStages.get("verify3").after), false);
});

test("isolation and logout reject stale, empty or unknown login values", () => {
  for (const stage of ["isolate", "logout", "cleared"]) {
    for (const cookie of [
      original,
      rotated,
      "edenium_fixture_login=",
      "edenium_fixture_login=bad",
    ]) {
      assert.equal(loginMatches(cookie, loginStages.get(stage).after), false);
    }
  }
  const deletions = transition("logout", rotated, "/fixture");
  assert.equal(deletions.length, 2);
  assert.ok(deletions.every((cookie) => cookie.endsWith("Max-Age=0")));
});

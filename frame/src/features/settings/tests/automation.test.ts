import { expect, test } from "vitest";
import { examples, withinLimits } from "../lib/automation";

test("the Lua editor applies native limits in UTF-8 bytes", () => {
  const source = "λ".repeat(16 * 1024);
  const input = "🌊".repeat(256);
  expect(withinLimits(source, input)).toBe(true);
  expect(withinLimits(source + "a", "")).toBe(false);
  expect(withinLimits(examples.search, input + "a")).toBe(false);
  for (const example of Object.values(examples)) expect(withinLimits(example, "")).toBe(true);
});

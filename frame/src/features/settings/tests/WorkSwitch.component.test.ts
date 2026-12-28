import "$styles/global.css";
import { afterEach, expect, test, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { page } from "vitest/browser";
import { preferences } from "$domain/preferences";
import * as settings from "../lib/settings-state.svelte";
import SettingsLookStage from "./SettingsLookStage.svelte";

const native = vi.hoisted(() => ({
  settings: {} as Record<string, string>,
  writes: [] as [string, string][],
  snapshots: 0,
}));
vi.mock("$domain/tabs", () => ({
  tabs: { profile: () => ({ id: "00000000000000000000000001", kind: "regular" }) },
}));
vi.mock("$shared/ipc/bindings", async () => {
  const { mockBindings } = await import("$shared/testing/bindings");
  return mockBindings({
    settingsSnapshot: async () => {
      native.snapshots++;
      return { ...native.settings };
    },
    settingGet: async (key: string) => native.settings[key] ?? null,
    settingSet: async (key: string, value: string) => {
      native.writes.push([key, value]);
      native.settings[key] = value;
      return { accepted: true, operation_id: null };
    },
    keymapEntries: async () => [],
  });
});

afterEach(() => {
  preferences.dispose();
  settings.select("general");
  native.settings = {};
  native.writes = [];
  native.snapshots = 0;
});

test("legacy Work and AI flags stay disabled while Notes persists across restarts", async () => {
  await page.viewport(1280, 860);
  native.settings = { "ai.enabled": "true", "work.enabled": "true", "notes.enabled": "false" };
  await preferences.init();
  expect(native.snapshots).toBe(1);
  expect(preferences.aiEnabled()).toBe(false);
  expect(preferences.enabled("work")).toBe(false);
  settings.select("features");
  const screen = await render(SettingsLookStage);
  const nav = screen.getByRole("navigation", { name: "Settings" });
  const notes = screen.getByRole("switch", { name: "Notes", exact: true });
  await expect.element(notes).toHaveAttribute("aria-checked", "false");
  await expect.element(nav).toBeVisible();
  for (const name of ["AI", "Work", "Let Work look at pages"])
    await expect.element(screen.getByRole("switch", { name, exact: true })).not.toBeInTheDocument();
  for (const name of ["AI", "Work", "Models", "Skills", "Memory", "Site access", "Connections"])
    await expect.element(nav.getByRole("button", { name, exact: true })).not.toBeInTheDocument();
  expect(native.writes).toEqual([]);

  await notes.click();
  await expect.element(notes).toHaveAttribute("aria-checked", "true");
  await notes.click();
  await expect.poll(() => preferences.value("notes.enabled")).toBe("false");
  await expect.element(notes).toHaveAttribute("aria-checked", "false");
  expect(native.writes).toEqual([
    ["notes.enabled", "true"],
    ["notes.enabled", "false"],
  ]);

  preferences.dispose();
  await preferences.init();
  expect(native.snapshots).toBe(2);
  expect(preferences.enabled("notes")).toBe(false);
  await expect.element(notes).toHaveAttribute("aria-checked", "false");
});

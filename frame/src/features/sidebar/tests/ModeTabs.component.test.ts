import { afterEach, expect, test, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { SvelteSet } from "svelte/reactivity";
import { surface } from "$domain/surface";
import { preferences } from "$domain/preferences";
import { events } from "$shared/ipc/native-events";
import { emitNativeEvent } from "$shared/testing/native-events";
import ModeTabs from "../components/ModeTabs.svelte";

const native = vi.hoisted(() => ({
  run: vi.fn(async () => ({ accepted: true, operation_id: null })),
  settings: {} as Record<string, string>,
}));

vi.mock("$shared/ipc/bindings", async () => {
  const { mockBindings } = await import("$shared/testing/bindings");
  return mockBindings({
    runCommand: native.run,
    settingsSnapshot: async () => ({ ...native.settings }),
  });
});

vi.mock("$domain/preferences", async (original) => {
  const actual = await original<typeof import("$domain/preferences")>();
  return {
    ...actual,
    preferences: { ...actual.preferences, enabled: vi.fn(actual.preferences.enabled) },
  };
});

// Keep the legacy control's interaction tests independent of Octane's feature list.
let stop: (() => void) | undefined;
async function legacyWork(initial = true) {
  const enabled = new SvelteSet(initial ? ["work"] : []);
  vi.mocked(preferences.enabled).mockImplementation((feature) => enabled.has(feature));
  stop = await events.uiCommand.listen(({ payload }) => {
    if (payload === "preference.work.enabled=true") enabled.add("work");
    if (payload === "preference.work.enabled=false") enabled.delete("work");
  });
  await surface.init();
}

afterEach(() => {
  stop?.();
  stop = undefined;
  vi.mocked(preferences.enabled).mockReset();
  surface.dispose();
  preferences.dispose();
  native.run.mockClear();
  native.settings = {};
});

test("Octane keeps the Work switch hidden at both widths even after a legacy update", async () => {
  await preferences.init();
  await surface.init();
  const wide = await render(ModeTabs);
  const rail = await render(ModeTabs, { compact: true, standalone: true });
  expect(wide.container.textContent?.trim()).toBe("");
  expect(rail.container.textContent?.trim()).toBe("");
  emitNativeEvent("uiCommand", "preference.work.enabled=true");
  await expect.element(wide.getByRole("radio", { name: "Work" })).not.toBeInTheDocument();
  await expect.element(rail.getByRole("button", { name: "Work" })).not.toBeInTheDocument();
  expect(native.run).not.toHaveBeenCalled();
});

test("the lit half follows native confirmation rather than command admission", async () => {
  await legacyWork();
  const screen = await render(ModeTabs);
  const browse = screen.getByRole("radio", { name: "Browse", exact: true });
  const work = screen.getByRole("radio", { name: "Work", exact: true });

  await expect.element(browse).toHaveAttribute("aria-checked", "true");

  await work.click();
  expect(native.run).toHaveBeenCalledWith("browser.work");
  // Admission is not arrival: the thumb stays on Browse until native says so.
  await expect.element(work).toHaveAttribute("aria-checked", "false");
  emitNativeEvent("uiCommand", "browser.work");
  await expect.element(work).toHaveAttribute("aria-checked", "true");
  await expect.element(browse).toHaveAttribute("aria-checked", "false");

  await browse.click();
  expect(native.run).toHaveBeenCalledWith("browser.return");
  emitNativeEvent("uiCommand", "browser.return");
  await expect.element(browse).toHaveAttribute("aria-checked", "true");
});

test("re-selecting the side already showing asks native for nothing", async () => {
  await legacyWork();
  const screen = await render(ModeTabs);
  native.run.mockClear();

  await screen.getByRole("radio", { name: "Browse", exact: true }).click();
  expect(native.run).not.toHaveBeenCalled();
});

test("the rail's switch marks where you are and goes to the other in one click", async () => {
  await legacyWork();
  const screen = await render(ModeTabs, { compact: true });
  const browse = screen.getByRole("button", { name: "Browse", exact: true });
  const work = screen.getByRole("button", { name: "Work", exact: true });
  await expect.element(browse).toHaveAttribute("aria-pressed", "true");
  await work.click();
  expect(native.run).toHaveBeenCalledWith("browser.work");
  // The thumb moves only once native has moved there.
  await expect.element(work).toHaveAttribute("aria-pressed", "false");
  emitNativeEvent("uiCommand", "browser.work");
  await expect.element(work).toHaveAttribute("aria-pressed", "true");
});

test("with Work off the column has no switch at either width, and it comes back on", async () => {
  await legacyWork(false);
  const wide = await render(ModeTabs);
  const rail = await render(ModeTabs, { compact: true, standalone: true });
  await expect.element(wide.getByRole("radio", { name: "Work" })).not.toBeInTheDocument();
  await expect.element(rail.getByRole("button", { name: "Work" })).not.toBeInTheDocument();
  expect(wide.container.textContent?.trim()).toBe("");

  emitNativeEvent("uiCommand", "preference.work.enabled=true");
  await expect.element(wide.getByRole("radio", { name: "Work", exact: true })).toBeVisible();
  await expect.element(rail.getByRole("button", { name: "Work", exact: true })).toBeVisible();
});

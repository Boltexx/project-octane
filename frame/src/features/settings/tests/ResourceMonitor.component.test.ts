import { afterEach, expect, test, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import type { BrowserResources } from "$shared/ipc/bindings";
import ResourceMonitor from "../components/ResourceMonitor.svelte";
import * as settings from "../lib/settings-state.svelte";

const read = vi.hoisted(() => vi.fn<(profile: string) => Promise<BrowserResources | null>>());
vi.mock("$shared/ipc/bindings", async () => {
  const { mockBindings } = await import("$shared/testing/bindings");
  return mockBindings({ browserResources: read });
});

const sample = (profile: string): BrowserResources => ({
  profile,
  resident: 2,
  sleeping: 7,
  unloaded: 16,
  protected: 1,
  partial: false,
  processes: [
    { pid: 13, host: true, memory_mib: 92, cpu_percent: 2 },
    { pid: 18, host: false, memory_mib: 118, cpu_percent: 7 },
  ],
});
afterEach(() => {
  read.mockReset();
  settings.select("general");
  vi.useRealTimers();
});

test("the native Task Manager destination opens Performance and clears stale search", () => {
  settings.setQuery("history");
  settings.handleNativeSection("settings.section.performance");
  expect(settings.section()).toBe("performance");
  expect(settings.query()).toBe("");
});

test("summarizes processes and sorts the details independently of tab counts", async () => {
  read.mockResolvedValue(sample("home"));
  const screen = await render(ResourceMonitor, { profile: "home" });
  await expect.element(screen.getByText("210 MiB")).toBeVisible();
  expect(screen.container.textContent).toContain("9%");
  await screen.getByText("Process details").click();
  expect(screen.container.querySelector("tbody td")?.textContent).toBe("WebView2");
  await screen.getByRole("button", { name: "PID" }).click();
  expect(screen.container.querySelector("tbody td")?.textContent).toBe("Octane Browser");
  await screen.getByRole("button", { name: "Pause updates" }).click();
  await expect.element(screen.getByText("Updates paused")).toBeVisible();
  await screen.getByRole("button", { name: "Resume updates" }).click();
  await expect.poll(() => read.mock.calls.length).toBe(2);
});

test("ignores an old profile's response and offers a retry on failure", async () => {
  let finish!: (value: BrowserResources) => void;
  read
    .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)))
    .mockResolvedValueOnce(null)
    .mockResolvedValue({
      ...sample("travel"),
      partial: true,
      processes: [{ pid: 23, host: true, memory_mib: 33, cpu_percent: null }],
    });
  const screen = await render(ResourceMonitor, { profile: "home" });
  await screen.rerender({ profile: "travel" });
  finish(sample("home"));
  await expect.element(screen.getByRole("alert")).toBeVisible();
  expect(screen.container.textContent).not.toContain("210 MiB");
  await screen.getByRole("button", { name: "Try again" }).click();
  await expect.poll(() => screen.container.querySelector(".totals dd")?.textContent).toBe("33 MiB");
  expect(screen.container.textContent).toContain("—");
  expect(screen.container.textContent).toContain("Some processes");
  expect(read).toHaveBeenLastCalledWith("travel");
});

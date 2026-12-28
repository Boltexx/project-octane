import "$styles/global.css";
import { afterEach, expect, test, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import { page, userEvent } from "vitest/browser";
import type { BrowserResources, BrowserProcessUsage, BrowserTabUsage } from "$shared/ipc/bindings";
import ResourceMonitor from "../components/ResourceMonitor.svelte";
import PerformancePage from "../components/sections/PerformancePage.svelte";
import * as settings from "../lib/settings-state.svelte";

const read = vi.hoisted(() => vi.fn<(profile: string) => Promise<BrowserResources | null>>());
const action = vi.hoisted(() => vi.fn<() => Promise<boolean>>());
vi.mock("$shared/platform", async (original) => ({
  ...(await original<typeof import("$shared/platform")>()),
  IS_WINDOWS: true,
}));
vi.mock("$domain/tabs", () => ({
  tabs: { profile: () => ({ id: "home", kind: "incognito" }) },
}));
vi.mock("$domain/webext", () => ({
  webext: {
    named: (id: string) =>
      id === "known"
        ? { profile_id: "home", name: "Reader" }
        : { profile_id: "other", name: "Other profile extension" },
  },
}));
vi.mock("$shared/ipc/bindings", async () => {
  const { mockBindings } = await import("$shared/testing/bindings");
  return mockBindings({ browserResources: read, browserTabAction: action });
});

const processRow = (fields: Partial<BrowserProcessUsage>): BrowserProcessUsage => ({
  pid: 18,
  host: false,
  memory_mib: 118,
  cpu_percent: 7,
  role: null,
  tab_id: null,
  extension_id: null,
  ...fields,
});
const tab = (fields: Partial<BrowserTabUsage> = {}): BrowserTabUsage => ({
  id: "a",
  title: "Gallery",
  revision: "001",
  state: "resident",
  active: false,
  protected: false,
  can_sleep: true,
  can_unload: true,
  can_close: false,
  unresponsive: false,
  ...fields,
});
const sample = (profile: string): BrowserResources => ({
  profile,
  tabs: [tab()],
  startup_ms: 425,
  memory_pressure: "normal",
  resident: 2,
  sleeping: 7,
  unloaded: 16,
  protected: 1,
  partial: false,
  processes: [processRow({ pid: 13, host: true, memory_mib: 92, cpu_percent: 2 }), processRow({})],
});
afterEach(() => {
  read.mockReset();
  action.mockReset();
  vi.restoreAllMocks();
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
  await expect.poll(() => screen.container.querySelector("tbody td")?.textContent).toBe("WebView2");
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
      processes: [processRow({ pid: 23, host: true, memory_mib: 33, cpu_percent: null })],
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

test("a private profile never opens or polls the process monitor", async () => {
  const screen = await render(PerformancePage);
  expect(read).not.toHaveBeenCalled();
  expect(screen.container.querySelector("[data-setting='performance.monitor']")).toBeNull();
});

test("only exact renderer links contribute to tab usage, and extension names stay scoped", async () => {
  read.mockResolvedValue({
    ...sample("home"),
    memory_pressure: "warning",
    tabs: [tab(), tab({ id: "b", title: "Budget" })],
    processes: [
      processRow({ pid: 1, role: "renderer", tab_id: "a" }),
      processRow({ pid: 2, role: "renderer", tab_id: "a", memory_mib: 12, cpu_percent: 5 }),
      processRow({ pid: 3, role: "shared", tab_id: "a" }),
      processRow({ pid: 4, role: "renderer", tab_id: "b", memory_mib: null, cpu_percent: null }),
      processRow({ pid: 5, role: "renderer", tab_id: "another-profile" }),
      processRow({ pid: 6, role: "extension", extension_id: "known" }),
      processRow({ pid: 7, role: "extension", extension_id: "abcdefghijklmnop" }),
      processRow({ pid: 8, role: "gpu" }),
    ],
  });
  const screen = await render(ResourceMonitor, { profile: "home" });
  await expect.element(screen.getByText("425 ms")).toBeVisible();
  await expect.element(screen.getByText("High", { exact: true })).toBeVisible();
  const list = screen.getByRole("list", { name: "Web tabs in this profile" });
  await expect.element(list.getByText("CPU 12% · 130 MiB")).toBeVisible();
  expect(list.getByText("Budget").element().closest("li")?.textContent).not.toMatch(/CPU|MiB/u);
  expect(screen.container.querySelector("tbody")).toBeNull();
  await screen.getByText("Process details").click();
  await expect.element(screen.getByText("Shared renderer")).toBeVisible();
  await expect.element(screen.getByText("Reader")).toBeVisible();
  await expect
    .element(screen.getByText("abcdef…mnop"))
    .toHaveAttribute("title", "abcdefghijklmnop");
  expect(screen.container.textContent).not.toContain("Other profile extension");
  expect(screen.container.textContent).not.toContain("another-profile");
});

test.each([
  ["sleep", "Sleep"],
  ["unload", "Unload"],
  ["close", "Close tab"],
] as const)(
  "%s waits for explicit confirmation and a fresh native update",
  async (intent, button) => {
    const hung = intent === "close";
    const before = {
      ...sample("home"),
      tabs: [tab({ unresponsive: hung, can_close: hung, can_sleep: !hung, can_unload: !hung })],
    };
    const after =
      intent === "close"
        ? []
        : [tab({ revision: "002", state: intent === "sleep" ? "sleeping" : "unloaded" })];
    read.mockResolvedValueOnce(before).mockResolvedValue({ ...before, tabs: after });
    action.mockResolvedValueOnce(true);
    const screen = await render(ResourceMonitor, { profile: "home" });
    const start = screen.getByRole("button", { name: button + " Gallery", exact: true });
    await start.click();
    const question = screen.getByRole("dialog");
    await expect.element(question.getByText("Gallery")).toBeVisible();
    expect(action).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    await expect.element(question).not.toBeInTheDocument();
    expect(action).not.toHaveBeenCalled();
    await start.click();
    await question.getByRole("button", { name: button, exact: true }).click();
    expect(action).toHaveBeenCalledExactlyOnceWith("home", "a", "001", intent);
    await expect.poll(() => read.mock.calls.length).toBe(2);
    if (intent === "close") {
      await expect.element(screen.getByText("No web tabs in this profile.")).toBeVisible();
    } else {
      await expect
        .element(
          screen.getByRole("list").getByText(intent === "sleep" ? "Sleep requested" : "Unloaded"),
        )
        .toBeVisible();
    }
  },
);

test("protects active, protected and unloaded tabs, and never offers to close a responsive page", async () => {
  read.mockResolvedValue({
    ...sample("home"),
    tabs: [
      tab({ active: true, unresponsive: true, can_close: true }),
      tab({ id: "p", title: "Meeting", protected: true, unresponsive: true, can_close: true }),
      tab({ id: "d", title: "Archive", state: "unloaded" }),
      tab({ id: "h", title: "News", can_close: true }),
    ],
  });
  const screen = await render(ResourceMonitor, { profile: "home" });
  await expect.element(screen.getByRole("button", { name: "Sleep News" })).toBeVisible();
  expect(screen.getByRole("list").element().querySelectorAll("button")).toHaveLength(2);
  await screen.getByRole("button", { name: "Pause updates" }).click();
  await expect.element(screen.getByRole("button", { name: "Sleep News" })).toBeDisabled();
  expect(action).not.toHaveBeenCalled();
});

test("revokes confirmation if the tab navigates during polling", async () => {
  read.mockResolvedValueOnce(sample("home")).mockResolvedValue({
    ...sample("home"),
    tabs: [tab({ revision: "002", title: "Inbox" })],
  });
  const screen = await render(ResourceMonitor, { profile: "home" });
  await screen.getByRole("button", { name: "Unload Gallery" }).click();
  await expect.element(screen.getByRole("dialog")).toBeVisible();
  await expect.element(screen.getByText("Inbox")).toBeVisible();
  await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
  await expect.element(screen.getByText(/The tab has changed/u)).toBeVisible();
  expect(action).not.toHaveBeenCalled();
});

test("hiding the window revokes a pending question and returning requires a new sample", async () => {
  const hidden = vi.spyOn(document, "hidden", "get").mockReturnValue(false);
  let finish!: (sample: BrowserResources) => void;
  read
    .mockResolvedValueOnce(sample("home"))
    .mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  const screen = await render(ResourceMonitor, { profile: "home" });
  const button = screen.getByRole("button", { name: "Unload Gallery" });
  await button.click();
  await expect.element(screen.getByRole("dialog")).toBeVisible();
  hidden.mockReturnValue(true);
  document.dispatchEvent(new Event("visibilitychange"));
  await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
  await expect.element(button).toBeDisabled();
  expect(read).toHaveBeenCalledTimes(1);
  hidden.mockReturnValue(false);
  document.dispatchEvent(new Event("visibilitychange"));
  await expect.poll(() => read.mock.calls.length).toBe(2);
  await expect.element(button).toBeDisabled();
  finish(sample("home"));
  await expect.element(button).toBeEnabled();
  expect(action).not.toHaveBeenCalled();
});

test("a rejected action keeps its page and refreshes the native state", async () => {
  read.mockResolvedValue(sample("home"));
  action.mockResolvedValue(false);
  const screen = await render(ResourceMonitor, { profile: "home" });
  await screen.getByRole("button", { name: "Sleep Gallery" }).click();
  await screen.getByRole("dialog").getByRole("button", { name: "Sleep" }).click();
  await expect.element(screen.getByText(/could not apply/u)).toBeVisible();
  await expect.element(screen.getByRole("list").getByText("Awake")).toBeVisible();
  expect(read).toHaveBeenCalledTimes(2);
});

test("switching profiles disposes the pending confirmation and stops stale refreshes", async () => {
  let finish!: (accepted: boolean) => void;
  action.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  read.mockResolvedValueOnce(sample("home")).mockResolvedValue({
    ...sample("travel"),
    tabs: [tab({ title: "Trip" })],
  });
  const screen = await render(ResourceMonitor, { profile: "home" });
  await screen.getByRole("button", { name: "Unload Gallery" }).click();
  await screen.getByRole("dialog").getByRole("button", { name: "Unload" }).click();
  await expect.element(screen.getByRole("button", { name: "Unload Gallery" })).toBeDisabled();
  await screen.rerender({ profile: "travel" });
  finish(true);
  await expect.element(screen.getByText("Trip")).toBeVisible();
  expect(screen.container.textContent).not.toMatch(/Request sent|Gallery/u);
  expect(read).toHaveBeenCalledTimes(2);
});

test.each([340, 1120])("100 tabs stay bounded and searchable at %i px", async (width) => {
  await page.viewport(width, 720);
  const rows = Array.from({ length: 100 }, (_, i) =>
    tab({
      id: String(i),
      title: "Document " + i + " " + "x".repeat(170),
      can_sleep: i !== 99,
      can_unload: i !== 99,
      can_close: i === 99,
      unresponsive: i === 99,
    }),
  );
  read.mockResolvedValue({
    ...sample("home"),
    tabs: rows,
    resident: 100,
    sleeping: 0,
    unloaded: 0,
    protected: 0,
  });
  const screen = await render(ResourceMonitor, { profile: "home" });
  await expect.element(screen.getByRole("searchbox")).toBeVisible();
  const list = screen.getByRole("list").element();
  expect(list.firstElementChild?.textContent).toContain("Document 99");
  expect(list.scrollWidth).toBeLessThanOrEqual(list.clientWidth);
  expect(list.scrollHeight).toBeGreaterThan(list.clientHeight);
  expect(document.documentElement.scrollWidth).toBeLessThanOrEqual(width);
  await page.screenshot({ path: `../../../../../target/p42-monitor-${width}.png` });
  await screen.getByRole("searchbox").fill("document 71");
  await expect.poll(() => list.childElementCount).toBe(1);
  expect(list.textContent).toContain("Document 71");
  await screen.getByRole("searchbox").fill("no matches");
  await expect.element(screen.getByText("No matching tabs.")).toBeVisible();
});

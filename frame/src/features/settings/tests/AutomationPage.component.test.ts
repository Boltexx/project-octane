import "$styles/global.css";
import { beforeEach, expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import type { commands } from "$shared/ipc/bindings";
import Settings from "../components/Settings.svelte";
import AutomationPage from "../components/sections/AutomationPage.svelte";
import { examples } from "../lib/automation";
import * as settings from "../lib/settings-state.svelte";

type TestProfile = { id: string; kind: string } | null;
const native = vi.hoisted(() => ({
  switchTo: (_next: TestProfile) => {},
  preview: vi.fn<typeof commands.automationPreview>(),
  apply: vi.fn<typeof commands.automationApply>(),
  load: vi.fn<typeof commands.automationLoad>(),
  save: vi.fn<typeof commands.automationSave>(),
}));
vi.mock("$domain/tabs", async () => {
  const { SvelteMap } = await import("svelte/reactivity");
  const state = new SvelteMap<string, TestProfile>();
  native.switchTo = (next) => state.set("profile", next);
  return { tabs: { profile: () => state.get("profile") } };
});
vi.mock("$shared/ipc/bindings", async () => {
  const { mockBindings } = await import("$shared/testing/bindings");
  const { accountFixture } = await import("$shared/testing/account");
  return mockBindings({
    accountGet: async () => ({ account: accountFixture(), fault: null, retry_after: null }),
    automationPreview: native.preview,
    automationApply: native.apply,
    automationLoad: native.load,
    automationSave: native.save,
  });
});

const result = {
  status: "ok" as const,
  data: {
    urls: ["https://example.org/a?q=ice%20cream", "https://example.org/b"],
    logs: ["<script>literal text</script>"],
    ticket: "native-ticket",
  },
};

beforeEach(() => {
  native.switchTo({ id: "home", kind: "default" });
  native.preview.mockReset().mockResolvedValue(result);
  native.apply.mockReset().mockResolvedValue({ status: "ok", data: 2 });
  native.load.mockReset().mockResolvedValue({ status: "ok", data: "octane.log('hello')" });
  native.save.mockReset().mockResolvedValue({ status: "ok", data: true });
});

test("preview renders plain text and applying sends only the reviewed ticket", async () => {
  const screen = await render(AutomationPage);
  await screen.getByRole("button", { name: "Web search" }).click();
  await screen.getByLabelText("Script input (optional)").fill("ice cream");
  expect(native.preview).not.toHaveBeenCalled();
  await screen.getByRole("button", { name: "Preview" }).click();
  expect(native.preview).toHaveBeenCalledWith("home", examples.search, "ice cream");
  for (const url of result.data.urls) await expect.element(screen.getByText(url)).toBeVisible();
  await expect.element(screen.getByText(result.data.logs[0]!)).toBeVisible();
  expect(screen.container.querySelector("script,a")).toBeNull();
  expect(native.apply).not.toHaveBeenCalled();
  const open = screen.getByRole("button", { name: "Open tabs (2)" });
  await open.click();
  expect(native.apply).toHaveBeenCalledWith("home", "native-ticket");
  await expect.element(open).not.toBeInTheDocument();
});

test("discard both an in-flight reply and a displayed preview after edits", async () => {
  let finish!: (value: typeof result) => void;
  native.preview.mockImplementationOnce(() => new Promise((resolve) => (finish = resolve)));
  const screen = await render(AutomationPage);
  const preview = screen.getByRole("button", { name: "Preview" });
  const open = screen.getByRole("button", { name: "Open tabs (2)" });
  await preview.click();
  await screen.getByLabelText("Lua script").fill(examples.search);
  finish(result);
  await expect.element(preview).toBeEnabled();
  await expect.element(open).not.toBeInTheDocument();
  await preview.click();
  await expect.element(open).toBeVisible();
  await screen.getByLabelText("Script input (optional)").fill("a different query");
  await expect.element(open).not.toBeInTheDocument();
  expect(native.apply).not.toHaveBeenCalled();
});

test("private windows have no editor and a profile switch drops drafts and tickets", async () => {
  native.switchTo(null);
  const screen = await render(AutomationPage);
  const source = screen.getByLabelText("Lua script");
  await expect.element(source).not.toBeInTheDocument();
  native.switchTo({ id: "private", kind: "incognito" });
  await expect.element(source).not.toBeInTheDocument();
  native.switchTo({ id: "work", kind: "named" });
  await source.fill(examples.search);
  await screen.getByRole("button", { name: "Preview" }).click();
  const open = screen.getByRole("button", { name: "Open tabs (2)" });
  await expect.element(open).toBeVisible();
  native.switchTo({ id: "home", kind: "default" });
  await expect.element(source).toHaveValue(examples.sites);
  await expect.element(open).not.toBeInTheDocument();
  expect(native.apply).not.toHaveBeenCalled();
});

test("saving uses only the source and loading asks before replacing unsaved edits", async () => {
  const screen = await render(AutomationPage);
  const source = screen.getByLabelText("Lua script");
  await source.fill("octane.log('draft')");
  await screen.getByRole("button", { name: "Load .lua" }).click();
  expect(native.load).not.toHaveBeenCalled();
  await screen.getByRole("button", { name: "Replace", exact: true }).click();
  await expect.element(source).toHaveValue("octane.log('hello')");
  await screen.getByLabelText("Script input (optional)").fill("private query");
  await screen.getByRole("button", { name: "Save .lua" }).click();
  expect(native.load).toHaveBeenCalledWith("home");
  expect(native.save).toHaveBeenCalledWith("home", "octane.log('hello')");
  expect(native.preview).not.toHaveBeenCalled();
});

test("syntax failures and output-only scripts never offer tab actions", async () => {
  native.preview
    .mockResolvedValueOnce({ status: "error", error: "Lua syntax error" })
    .mockResolvedValueOnce({ status: "ok", data: { urls: [], logs: ["hello"], ticket: null } });
  const screen = await render(AutomationPage);
  const preview = screen.getByRole("button", { name: "Preview" });
  await preview.click();
  await expect.element(screen.getByRole("alert")).toHaveTextContent("Lua syntax error");
  await preview.click();
  await expect.element(screen.getByText("hello")).toBeVisible();
  await expect.element(screen.getByRole("alert")).not.toBeInTheDocument();
  expect(screen.container.textContent).not.toContain("Open tabs");
  expect(native.apply).not.toHaveBeenCalled();
});

test("Lua search opens the editor and long destinations fit the minimum window width", async () => {
  await page.viewport(680, 560);
  settings.setQuery("Lua");
  const screen = await render(Settings, { topbar: true });
  const content = screen.container.querySelector<HTMLElement>(".settings-content")!;
  const hit = content.querySelector<HTMLButtonElement>(".settings-results > button")!;
  expect(hit.textContent).toContain("Automation");
  hit.click();
  await expect.element(screen.getByLabelText("Lua script")).toHaveValue(examples.sites);
  expect(native.preview).not.toHaveBeenCalled();
  const url = "https://example.org/" + "a".repeat(2000);
  native.preview.mockResolvedValueOnce({ ...result, data: { ...result.data, urls: [url] } });
  await screen.getByRole("button", { name: "Preview" }).click();
  await expect.element(screen.getByText(url)).toBeVisible();
  expect(content.scrollWidth).toBeLessThanOrEqual(content.clientWidth);
  await screen.unmount();
  settings.select("general");
});

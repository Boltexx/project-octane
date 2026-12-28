import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import type { UpdateStatus } from "$shared/ipc/bindings";
import { emitNativeEvent } from "$shared/testing/native-events";
import { IS_MAC, IS_WINDOWS } from "$shared/platform";
import { preferences } from "$domain/preferences";
import { runtime } from "$domain/runtime";
import { updates } from "$domain/updates";
import * as notices from "$session/notice.svelte";
import { searchSettings } from "../lib/settings-model";
import AboutPage from "../components/sections/AboutPage.svelte";

const REPORT = vi.hoisted(() => "Zephium diagnostics\nApp: Zephium 1.0.1\nLog: 2 lines");

const native = vi.hoisted(() => ({
  private: false,
  status: { state: "upToDate" } as UpdateStatus,
  check: vi.fn(async (): Promise<UpdateStatus> => ({ state: "ready", version: "1.0.2" })),
  relaunch: vi.fn(async () => true),
  openUrl: vi.fn(async () => ({ accepted: true, operation_id: null })),
  softwareUpdate: vi.fn(async () => true),
  report: vi.fn(async (): Promise<string | null> => REPORT),
  logs: vi.fn(async () => true),
}));

vi.mock("$domain/tabs", () => ({
  tabs: { profile: () => ({ kind: native.private ? "incognito" : "default" }) },
}));

vi.mock("$shared/ipc/bindings", async () => {
  const { mockBindings } = await import("$shared/testing/bindings");
  return mockBindings({
    aboutInfo: async () => ({ version: "1.0.1", os: "macOS 26.1.0", arch: "aarch64" }),
    updateStatus: async () => native.status,
    updateCheck: native.check,
    updateRelaunch: native.relaunch,
    browserOpenUrl: native.openUrl,
    openSoftwareUpdate: native.softwareUpdate,
    diagnosticsReport: native.report,
    diagnosticsShowLogs: native.logs,
  });
});

vi.mock("$domain/preferences", () => ({
  preferences: {
    value: (key: string) => ({ "updates.auto-check": "true" })[key],
    aiEnabled: () => true,
    enabled: () => true,
    saving: () => false,
    saveFailed: () => false,
    set: vi.fn().mockResolvedValue(undefined),
  },
}));

beforeEach(async () => {
  vi.clearAllMocks();
  native.private = false;
  await runtime.init();
});
afterEach(() => {
  updates.dispose();
  runtime.dispose();
});

test("updates are checked, downloaded and relaunched from About", async () => {
  native.status = { state: "upToDate" };
  const screen = await render(AboutPage);
  await expect.element(screen.getByText("Octane Browser is up to date")).toBeVisible();
  await expect.element(screen.getByText("Version 1.0.1")).toBeVisible();

  await screen.getByRole("button", { name: "Check now" }).click();
  expect(native.check).toHaveBeenCalledOnce();
  await expect
    .element(
      screen.getByText(
        IS_WINDOWS ? "Version 1.0.2 is downloaded and verified." : "Version 1.0.2 is ready",
      ),
    )
    .toBeVisible();
  expect(native.relaunch).not.toHaveBeenCalled();
  if (IS_WINDOWS) {
    const install = screen.getByRole("button", { name: "Install update" });
    await install.click();
    const dialog = screen.getByRole("dialog", { name: "Install Octane Browser 1.0.2?" });
    await dialog.getByRole("button", { name: "Cancel" }).click();
    expect(native.relaunch).not.toHaveBeenCalled();
    await install.click();
    native.status = { state: "installing" };
    await dialog.getByRole("button", { name: "Install and close Octane" }).click();
  } else {
    native.status = { state: "installing" };
    await screen.getByRole("button", { name: "Relaunch to update" }).click();
  }
  expect(native.relaunch).toHaveBeenCalledOnce();
  await expect.element(screen.getByText("Updating…")).toBeVisible();

  await screen.getByRole("switch", { name: "Check for updates automatically" }).click();
  expect(preferences.set).toHaveBeenCalledWith("updates.auto-check", "false");

  expect(screen.getByRole("button", { name: "Release Notes" }).query()).toBeNull();
});

test.runIf(IS_WINDOWS)("a newer installer requires its own confirmation", async () => {
  native.status = { state: "ready", version: "1.6.1" };
  const screen = await render(AboutPage);
  await screen.getByRole("button", { name: "Install update" }).click();
  await expect.element(screen.getByRole("dialog")).toBeVisible();
  native.status = { state: "ready", version: "1.6.2" };
  await updates.refresh();
  await expect.element(screen.getByRole("dialog")).not.toBeInTheDocument();
  expect(native.relaunch).not.toHaveBeenCalled();
});

test("a failed check says so and can be tried again", async () => {
  native.status = { state: "idle" };
  native.check.mockResolvedValueOnce({ state: "failed" });
  const screen = await render(AboutPage);
  await screen.getByRole("button", { name: "Check now" }).click();
  await expect
    .element(screen.getByText(IS_WINDOWS ? /Could not check or verify/u : /complete the update/u))
    .toBeVisible();
  await expect
    .element(screen.getByRole("switch", { name: "Check for updates automatically" }))
    .toBeEnabled();
  await expect.element(screen.getByRole("button", { name: "Check now" })).toBeEnabled();
});

test("a development build only says that updates are off", async () => {
  native.status = { state: "unavailable" };
  const screen = await render(AboutPage);
  await expect
    .element(
      screen.getByText(
        IS_WINDOWS ? /This build cannot update/u : "Automatic updates are unavailable",
      ),
    )
    .toBeVisible();
  expect(screen.getByRole("button", { name: "Check now" }).query()).toBeNull();
  expect(
    screen.getByRole("switch", { name: "Check for updates automatically" }).query(),
  ).toBeNull();
  expect(screen.getByRole("button", { name: "Release Notes" }).query()).toBeNull();
});

test("a system behind on security updates is explained where the rail sends people", async () => {
  native.status = { state: "upToDate" };
  emitNativeEvent("runtimeStatusChanged", {
    restart_required: false,
    session_set_aside: false,
    user_content_degraded_scope_count: 0,
    security_advisories: [
      { kind: "review_overdue", update_target: "zephium" },
      { kind: "update_recommended", update_target: "operating_system" },
    ],
  });
  const screen = await render(AboutPage);
  await expect.element(screen.getByText("Install them to keep browsing safely.")).toBeVisible();
  expect(screen.container.textContent).not.toContain("review");
  if (IS_MAC) {
    await screen.getByRole("button", { name: "Open Software Update" }).click();
    expect(native.softwareUpdate).toHaveBeenCalledOnce();
  }
});

test("settings search finds the update controls", () => {
  expect(searchSettings("updates automatically").map((result) => result.target)).toContain(
    "updates.auto-check",
  );
  expect(searchSettings("new version").map((result) => result.target)).toContain("about.updates");
});

test("manual installation does not link to an upstream download", async () => {
  native.status = { state: "manualInstall", version: "1.0.2" };
  const screen = await render(AboutPage);
  expect(screen.getByRole("button", { name: "Download and install manually" }).query()).toBeNull();
  expect(native.openUrl).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: "Relaunch to update" }).query()).toBeNull();
});

test("a postponed update remains ready with its failure explained", async () => {
  native.status = {
    state: "ready",
    version: "1.0.2",
    retry_reason:
      "The previous update did not finish. Your downloaded update is still ready to install.",
  };
  const screen = await render(AboutPage);
  await expect.element(screen.getByText(native.status.retry_reason!)).toBeVisible();
  await expect
    .element(
      screen.getByRole("button", { name: IS_WINDOWS ? "Install update" : "Relaunch to update" }),
    )
    .toBeEnabled();
});

test("Octane's GitHub project opens in a tab", async () => {
  native.status = { state: "upToDate" };
  const screen = await render(AboutPage);
  const links = screen.getByRole("navigation", { name: "Octane Browser on GitHub" });
  await links.getByRole("link", { name: "GitHub" }).click();
  expect(native.openUrl).toHaveBeenLastCalledWith(
    "https://github.com/Boltexx/project-octane",
    true,
  );
  expect(links.getByRole("link", { name: "Discord" }).query()).toBeNull();
});

test("a private window exposes no update controls", async () => {
  native.private = true;
  native.status = { state: "ready", version: "2.0.0" };
  const screen = await render(AboutPage);
  await expect.element(screen.getByText(/Return to a regular window/u)).toBeVisible();
  expect(screen.getByRole("button", { name: "Install update" }).query()).toBeNull();
  expect(
    screen.getByRole("switch", { name: "Check for updates automatically" }).query(),
  ).toBeNull();
  expect(native.relaunch).not.toHaveBeenCalled();
});

test("offline mode keeps the manual check disabled until connectivity returns", async () => {
  native.status = { state: "idle" };
  const screen = await render(AboutPage);
  window.dispatchEvent(new Event("offline"));
  const check = screen.getByRole("button", { name: "Check now" });
  await expect.element(check).toBeDisabled();
  window.dispatchEvent(new Event("online"));
  await expect.element(check).toBeEnabled();
  expect(native.check).not.toHaveBeenCalled();
});

/** What the clipboard does: the item's text is awaited, and a failure there rejects the write. */
async function acceptingWrite(items: ClipboardItems) {
  await items[0]?.getType("text/plain");
}

test("one click copies the diagnostics, and the preview shows the same text", async () => {
  native.status = { state: "upToDate" };
  notices.dismiss(notices.notice()?.id ?? 0);
  const write = vi.spyOn(navigator.clipboard, "write").mockImplementation(acceptingWrite);
  const screen = await render(AboutPage);

  await screen.getByRole("button", { name: "Show What Is Copied" }).click();
  await expect
    .element(screen.getByRole("textbox", { name: "Diagnostic information" }))
    .toHaveValue(REPORT);

  await screen.getByRole("button", { name: "Copy Diagnostics" }).click();
  await vi.waitFor(() => expect(write).toHaveBeenCalledOnce());
  const item = write.mock.calls[0]?.[0][0];
  expect(await (await item?.getType("text/plain"))?.text()).toBe(REPORT);
  await vi.waitFor(() =>
    expect(notices.notice()?.text).toBe("Copied. Paste it into your GitHub issue."),
  );
  expect(native.report).toHaveBeenCalledTimes(2);

  await screen.getByRole("button", { name: "Hide" }).click();
  expect(screen.getByRole("textbox", { name: "Diagnostic information" }).query()).toBeNull();
});

test("a clipboard that refuses the rich write is tried again as text", async () => {
  native.status = { state: "upToDate" };
  notices.dismiss(notices.notice()?.id ?? 0);
  vi.spyOn(navigator.clipboard, "write").mockRejectedValue(
    new DOMException("no", "NotAllowedError"),
  );
  const writeText = vi.spyOn(navigator.clipboard, "writeText").mockResolvedValue();
  const screen = await render(AboutPage);
  await screen.getByRole("button", { name: "Copy Diagnostics" }).click();
  await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(REPORT));
  await vi.waitFor(() => expect(notices.notice()?.text).toContain("Copied."));
});

test("a clipboard that refuses everything leaves the text to copy by hand", async () => {
  native.status = { state: "upToDate" };
  notices.dismiss(notices.notice()?.id ?? 0);
  vi.spyOn(navigator.clipboard, "write").mockRejectedValue(
    new DOMException("no", "NotAllowedError"),
  );
  vi.spyOn(navigator.clipboard, "writeText").mockRejectedValue(
    new DOMException("no", "NotAllowedError"),
  );
  const screen = await render(AboutPage);
  await screen.getByRole("button", { name: "Copy Diagnostics" }).click();
  await expect
    .element(screen.getByText("Couldn’t copy. Select the text below and copy it yourself."))
    .toBeVisible();
  await expect
    .element(screen.getByRole("textbox", { name: "Diagnostic information" }))
    .toHaveValue(REPORT);
  expect(notices.notice()).toBeNull();
});

test("diagnostics that cannot be read say so and can be tried again", async () => {
  native.status = { state: "upToDate" };
  notices.dismiss(notices.notice()?.id ?? 0);
  native.report.mockResolvedValueOnce(null);
  vi.spyOn(navigator.clipboard, "write").mockImplementation(acceptingWrite);
  const screen = await render(AboutPage);
  await screen.getByRole("button", { name: "Copy Diagnostics" }).click();
  await expect.element(screen.getByText("Couldn’t read the diagnostics. Try again.")).toBeVisible();
  expect(notices.notice()).toBeNull();
  await screen.getByRole("button", { name: "Copy Diagnostics" }).click();
  await vi.waitFor(() => expect(notices.notice()?.text).toContain("Copied."));
  expect(screen.getByText("Couldn’t read the diagnostics. Try again.").query()).toBeNull();
});

test("the log folder opens from About, and settings search finds both actions", async () => {
  native.status = { state: "upToDate" };
  const screen = await render(AboutPage);
  await screen.getByRole("button", { name: "Show Log Folder" }).click();
  expect(native.logs).toHaveBeenCalledOnce();
  expect(searchSettings("bug report").map((result) => result.target)).toContain(
    "about.diagnostics",
  );
});

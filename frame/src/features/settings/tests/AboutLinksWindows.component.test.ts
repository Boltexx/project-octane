import { expect, test, vi } from "vitest";
import { render } from "vitest-browser-svelte";
import "$styles/global.css";
import AboutLinks from "../components/about/AboutLinks.svelte";
import GeneralPage from "../components/sections/GeneralPage.svelte";

const native = vi.hoisted(() => ({
  open: vi.fn(async () => true),
  current: false,
  request: vi.fn(async () => ({ is_default: false, can_request: true })),
}));

vi.mock("$shared/platform", () => ({ IS_MAC: false, IS_WINDOWS: true }));
vi.mock("$shared/ipc/bindings", async () => {
  const { mockBindings } = await import("$shared/testing/bindings");
  return mockBindings({
    browserOpenUrl: native.open as never,
    loginItemStatus: async () => ({ supported: false, enabled: false, needs_approval: false }),
    defaultBrowserStatus: async () => ({ is_default: native.current, can_request: true }),
    defaultBrowserRequest: native.request,
  });
});

test("Default apps asks Windows and reads the new choice on return", async () => {
  const screen = await render(GeneralPage);
  const request = screen.getByRole("button", { name: "Open Default apps" });
  await request.click();
  expect(native.request).toHaveBeenCalledOnce();
  await expect.element(request).toBeEnabled();
  native.current = true;
  window.dispatchEvent(new Event("focus"));
  await expect.element(screen.getByText("Octane Browser is your default browser")).toBeVisible();
  expect(request.query()).toBeNull();
});

test("About opens Octane's project and latest release without visiting an upstream release", async () => {
  const screen = await render(AboutLinks);
  await screen.getByRole("link", { name: "GitHub", exact: true }).click();
  expect(native.open).toHaveBeenLastCalledWith("https://github.com/Boltexx/project-octane", true);
  await screen.getByRole("link", { name: "Latest release" }).click();
  expect(native.open).toHaveBeenLastCalledWith(
    "https://github.com/Boltexx/project-octane/releases/latest",
    true,
  );
  expect(screen.getByRole("link", { name: "Help" }).query()).toBeNull();
});

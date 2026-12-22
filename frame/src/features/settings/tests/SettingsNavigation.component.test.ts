import { expect, test, vi } from "vitest";
import { page } from "vitest/browser";
import { render } from "vitest-browser-svelte";
import { flushSync } from "svelte";
import * as settings from "../lib/settings-state.svelte";
import "$styles/global.css";
import Settings from "../components/Settings.svelte";
import SettingsNavigation from "../components/SettingsNavigation.svelte";

const native = vi.hoisted(() => ({
  available: true,
  runCommand: vi.fn(async () => ({ accepted: true, operation_id: null })),
}));
vi.mock("$shared/ipc/bindings", async () => {
  const { mockBindings } = await import("$shared/testing/bindings");
  const { accountFixture } = await import("$shared/testing/account");
  return mockBindings({
    runCommand: native.runCommand,
    profilesGet: async () => ({
      status: "ok",
      data: { current: null, private: false, profiles: [] },
    }),
    accountGet: async () => ({
      account: accountFixture({ available: native.available }),
      fault: null,
      retry_after: null,
    }),
  });
});

test("horizontal tabs expose navigation, search and return at minimum window width", async () => {
  await page.viewport(680, 560);
  settings.select("profiles");
  const screen = await render(Settings, { topbar: true });
  const menu = screen.getByRole("navigation", { name: "Settings" });
  await expect.element(menu).toBeVisible();
  await expect.element(screen.getByRole("button", { name: /^New Profile/u })).toBeVisible();
  const content = screen.container.querySelector<HTMLElement>(".settings-content")!;
  expect(menu.element().getBoundingClientRect().right).toBeLessThanOrEqual(
    content.getBoundingClientRect().left,
  );
  expect(content.scrollWidth).toBeLessThanOrEqual(content.clientWidth);
  await screen.getByRole("searchbox", { name: "Search settings" }).fill("Profiles");
  await expect.element(screen.getByRole("heading", { name: "Search results" })).toBeVisible();
  const result = screen.container.querySelector<HTMLButtonElement>(".settings-results > button")!;
  expect(result.textContent).toContain("Profiles");
  result.click();
  await expect.element(screen.getByRole("heading", { name: "Profiles" })).toBeVisible();
  await screen.getByRole("button", { name: "Back to browsing" }).click();
  expect(native.runCommand).toHaveBeenCalledExactlyOnceWith("browser.return");
  await screen.unmount();
  settings.select("general");
});

test("the current page's plate travels to the page chosen next", async () => {
  await page.viewport(400, 900);
  const screen = await render(SettingsNavigation);
  const items = [...screen.container.querySelectorAll<HTMLElement>(".settings-nav-item")];
  const current = items.find((item) => item.getAttribute("aria-current") === "page")!;
  const next = items.at(-1)!;
  expect(next).not.toBe(current);

  next.click();
  flushSync();
  const glides = screen.container.querySelectorAll<HTMLElement>(".selection-glide");
  expect(glides).toHaveLength(1);
  expect(next.getAttribute("aria-current")).toBe("page");
  expect(next.hasAttribute("data-gliding")).toBe(true);
  await expect.poll(() => glides[0]!.isConnected, { timeout: 2000 }).toBe(false);
  expect(next.hasAttribute("data-gliding")).toBe(false);
});

test("Octane shows Browser and App only, even when an upstream account is available", async () => {
  await page.viewport(400, 900);
  settings.select("general");
  const screen = await render(SettingsNavigation);
  const profiles = screen.getByRole("button", { name: "Profiles" });
  await expect.element(profiles).toBeVisible();
  const groups = [...screen.container.querySelectorAll(".settings-nav-group h2")].map(
    (heading) => heading.textContent,
  );
  expect(groups).toEqual(["Browser", "App"]);
  expect(screen.container.querySelector(".identity-slot")).toBeNull();
  expect(screen.container.textContent).not.toContain("Sign in");
  expect(screen.container.textContent).not.toContain("Plugins");
  expect(screen.container.textContent).not.toContain("Work");

  await profiles.click();
  expect(settings.section()).toBe("profiles");
  expect(profiles.element().getAttribute("aria-current")).toBe("page");
  expect(screen.container.querySelectorAll('[aria-current="page"]')).toHaveLength(1);
  const search = screen.getByRole("searchbox", { name: "Search settings" });
  await search.fill("cookies");
  expect(screen.container.querySelector('[aria-current="page"]')).toBeNull();
  await profiles.click();
  await expect.element(search).toHaveValue("");
  expect(profiles.element().getAttribute("aria-current")).toBe("page");
  await screen.unmount();
  settings.select("general");
});

test("the identity card is gone where accounts are unavailable", async () => {
  native.available = false;
  const screen = await render(SettingsNavigation);
  await expect.poll(() => screen.container.querySelector(".identity-slot")).toBeNull();
  native.available = true;
  await screen.unmount();
});
